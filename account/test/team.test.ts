// Teams through their own routes: an admin connects GitHub and invites someone, the invitation
// works for that GitHub user alone, a member's computer records what it pushed, and GitHub's
// webhook passes a pull request only when Oya Factory pushed its head. One test per rule.
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { hmac } from "../src/crypto";
import { setInstallation } from "../src/teams";

const ORIGIN = "https://oyafactory.test";
const STATE = "ab".repeat(32);
const CALLBACK = "http://127.0.0.1:51234/oya-desktop/callback";
const HEAD = "c".repeat(40);
const CODE = /[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}/;

const go = (path: string, init: RequestInit = {}) => SELF.fetch(`${ORIGIN}${path}`, { redirect: "manual", ...init });
const cookieOf = (response: Response, name: string) =>
  response.headers.getAll?.("set-cookie").map((c) => c.split(";")[0]).find((c) => c.startsWith(`${name}=`)) ??
  response.headers.get("set-cookie")?.split(/,(?=\s*__Host)/).map((c) => c.split(";")[0].trim()).find((c) => c.startsWith(`${name}=`));

/** Sign in as the GitHub user `u<id>`, as a browser would. */
async function signIn(id: number): Promise<string> {
  const start = await go("/auth/github?return=/account");
  const challenge = new URL(start.headers.get("location")!).searchParams.get("code_challenge")!;
  const back = await go(`/auth/github/callback?code=good-${id}-u${id}-${challenge}`, { headers: { cookie: cookieOf(start, "__Host-oyf-state")! } });
  return cookieOf(back, "__Host-oyf")!;
}

const post = (path: string, session: string, fields: Record<string, string> = {}) =>
  go(path, { method: "POST", headers: { cookie: session, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

/** A computer connected for the signed-in account: its `oyf_` token. */
async function computer(session: string): Promise<string> {
  const sent = await post("/api/connect", session, { callback: CALLBACK, state: STATE });
  const code = new URL(sent.headers.get("location")!).searchParams.get("code")!;
  const claimed = await go("/api/connect/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  return ((await claimed.json()) as { token: string }).token;
}

const call = (path: string, token: string, body: unknown) =>
  go(path, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });

/** Back from GitHub with installation `id`, carrying the state the Connect link made. */
async function installed(session: string, id: number, look = 0): Promise<Response> {
  const state = new URL((await go("/account/team/connect", { headers: { cookie: session } })).headers.get("location")!).searchParams.get("state")!;
  return go(`/account/team/installed?installation_id=${id}&setup_action=install&state=${encodeURIComponent(state)}${look ? `&look=${look}` : ""}`, { headers: { cookie: session } });
}

async function hook(event: string, body: object, secret = "whsec_github") {
  const raw = JSON.stringify(body);
  return go("/api/github/webhook", { method: "POST", headers: { "x-github-event": event, "x-hub-signature-256": `sha256=${await hmac(secret, raw)}` }, body: raw });
}

/** The admin `u7001` with a team on installation 1, working on `acme/app`. */
async function team(): Promise<string> {
  const admin = await signIn(7001);
  await post("/api/team/create", admin, { name: "Platform" });
  expect((await installed(admin, 1)).headers.get("location")).toBe("/account#team");
  await post("/api/team/repos", admin, { repo: "900" });
  return admin;
}

async function invite(admin: string, id: number): Promise<string> {
  const page = await (await post("/api/team/invite", admin, { login: `u${id}` })).text();
  return CODE.exec(page)![0];
}

/** `u<id>` on the team, with a computer: its token. */
async function member(admin: string, id: number): Promise<string> {
  const code = await invite(admin, id);
  const token = await computer(await signIn(id));
  expect((await call("/api/team/join", token, { code })).status).toBe(200);
  return token;
}

const pullEvent = (sha: string, author: number, installation = 1) => ({
  action: "synchronize",
  installation: { id: installation },
  repository: { id: 900, full_name: "acme/app" },
  pull_request: { user: { id: author }, head: { sha } },
});

describe("setting up a team", () => {
  it("connects the admin's own installation and lists the chosen repositories", async () => {
    const admin = await team();
    const page = await (await go("/account", { headers: { cookie: admin } })).text();
    expect(page).toContain("Team · Platform");
    expect(page).toMatch(/value="900" checked/);
    expect(page).not.toMatch(/value="901" checked/);
  });

  it("adds the repositories picked on GitHub without a second save", async () => {
    const admin = await signIn(7104);
    await post("/api/team/create", admin, { name: "Auto" });
    await hook("installation", { action: "created", installation: { id: 4 }, sender: { id: 7104 } });
    await installed(admin, 4);
    const id = (await env.DB.prepare("SELECT teams.id FROM teams JOIN accounts ON accounts.id = teams.admin_account WHERE accounts.github_id = 7104").first<{ id: string }>())!.id;
    const saved = async () => (await env.DB.prepare("SELECT repo_id FROM team_repos WHERE team_id = ? ORDER BY repo_id").bind(id).all<{ repo_id: number }>()).results.map((r) => r.repo_id);
    // Storage is shared across this file and a repository belongs to one team: acme/app (900) is
    // already another team's, so it stays there, and acme/site (901) joins this one.
    expect(await saved()).toEqual([901]);
    // One added on GitHub later joins as well.
    await hook("installation_repositories", { action: "added", installation: { id: 4 }, repositories_added: [{ id: 902, full_name: "acme/docs" }] });
    expect(await saved()).toEqual([901, 902]);
    await env.DB.prepare("DELETE FROM team_repos WHERE team_id = ?").bind(id).run();
  });

  it("refuses an installation on someone else's account", async () => {
    const admin = await signIn(7101);
    await post("/api/team/create", admin, { name: "Other" });
    // GitHub's webhook hasn't said who installed it: the page waits, then gives up.
    expect(await (await installed(admin, 3)).text()).toContain("Waiting for GitHub");
    expect((await installed(admin, 3, 5)).status).toBe(403);
  });

  it("takes an org installation once GitHub says this admin installed it", async () => {
    const admin = await signIn(7102);
    await post("/api/team/create", admin, { name: "Acme" });
    await hook("installation", { action: "created", installation: { id: 2 }, sender: { id: 7102 } });
    expect((await installed(admin, 2)).headers.get("location")).toBe("/account#team");
  });

  it("drops the repositories chosen under an installation another one replaces", async () => {
    const admin = await team();
    const id = (await env.DB.prepare("SELECT teams.id FROM teams JOIN accounts ON accounts.id = teams.admin_account WHERE accounts.github_id = 7001").first<{ id: string }>())!.id;
    // Directly, since the return from GitHub then adds what the new installation reaches.
    await setInstallation(env, id, 2);
    expect(await env.DB.prepare("SELECT 1 FROM team_repos WHERE team_id = ?").bind(id).first()).toBeNull();
  });

  it("refuses a return that didn't start from this admin's Connect link", async () => {
    const admin = await signIn(7103);
    await post("/api/team/create", admin, { name: "X" });
    expect((await go("/account/team/installed?installation_id=1&state=forged", { headers: { cookie: admin } })).status).toBe(400);
  });
});

describe("invitations", () => {
  it("lets the invited GitHub user join, and their computer sees the repositories", async () => {
    const admin = await team();
    const code = await invite(admin, 7002);
    const token = await computer(await signIn(7002));
    const joined = await call("/api/team/join", token, { code: code.toLowerCase().replaceAll("-", " ") });
    expect(await joined.json()).toEqual({ team: "Platform", repos: ["acme/app"] });
    const mine = await go("/api/team", { headers: { authorization: `Bearer ${token}` } });
    expect(await mine.json()).toEqual({ teams: [{ name: "Platform", admin: false, repos: ["acme/app"] }] });
  });

  it("refuses a code for another GitHub user, and leaves it for the right one", async () => {
    const admin = await team();
    const code = await invite(admin, 7002);
    expect((await call("/api/team/join", await computer(await signIn(7003)), { code })).status).toBe(403);
    expect((await call("/api/team/join", await computer(await signIn(7002)), { code })).status).toBe(200);
  });

  it("takes a code once", async () => {
    const admin = await team();
    const code = await invite(admin, 7002);
    const token = await computer(await signIn(7002));
    await call("/api/team/join", token, { code });
    expect((await call("/api/team/join", token, { code })).status).toBe(401);
  });

  it("refuses an expired code", async () => {
    const admin = await team();
    const code = await invite(admin, 7002);
    await env.DB.prepare("UPDATE invites SET expires = 1").run();
    expect((await call("/api/team/join", await computer(await signIn(7002)), { code })).status).toBe(401);
  });

  it("refuses an invitation for a user GitHub doesn't have", async () => {
    const admin = await team();
    expect((await post("/api/team/invite", admin, { login: "nobody-here" })).status).toBe(400);
  });

  it("never lets the admin be removed", async () => {
    const admin = await team();
    const id = (await env.DB.prepare("SELECT id FROM accounts WHERE github_id = 7001").first<{ id: string }>())!.id;
    await post("/api/team/members/remove", admin, { account: id });
    expect(await env.DB.prepare("SELECT 1 FROM members WHERE account_id = ?").bind(id).first()).not.toBeNull();
  });
});

describe("recording a push", () => {
  it("records a member's push on their own pull request", async () => {
    const token = await member(await team(), 7002);
    expect(await (await call("/api/team/attest", token, { repo: "acme/app", sha: HEAD, pr: 7002 })).json()).toEqual({ result: "recorded" });
  });

  it("tells someone off the team nothing, not even that the repository is a team's", async () => {
    await team();
    const stranger = await computer(await signIn(7003));
    expect(await (await call("/api/team/attest", stranger, { repo: "acme/app", sha: HEAD, pr: 7003 })).json()).toEqual({ result: "none" });
    expect(await env.DB.prepare("SELECT 1 FROM attests JOIN accounts ON accounts.id = attests.account_id WHERE accounts.github_id = 7003").first()).toBeNull();
  });

  it("refuses a member recording someone else's pull request", async () => {
    const token = await member(await team(), 7002);
    expect((await call("/api/team/attest", token, { repo: "acme/app", sha: HEAD, pr: 7004 })).status).toBe(403);
  });

  it("says nothing for a repository no team has", async () => {
    const token = await member(await team(), 7002);
    expect(await (await call("/api/team/attest", token, { repo: "acme/site", sha: HEAD, pr: 7002 })).json()).toEqual({ result: "none" });
  });

  it("refuses a key that isn't a computer's", async () => {
    expect((await call("/api/team/attest", "oyf_nope", { repo: "acme/app", sha: HEAD, pr: 1 })).status).toBe(401);
  });
});

describe("the Oya Factory check", () => {
  it("refuses a webhook GitHub didn't sign", async () => {
    expect((await hook("pull_request", pullEvent(HEAD, 7002), "wrong")).status).toBe(401);
  });

  it("fails a head Oya Factory didn't push, and passes it once a member's computer records it", async () => {
    const token = await member(await team(), 7002);
    const sha = "d".repeat(40);
    expect(await (await hook("pull_request", pullEvent(sha, 7002))).json()).toEqual({ result: "failed" });
    await call("/api/team/attest", token, { repo: "acme/app", sha, pr: 7002 });
    expect(await (await hook("pull_request", pullEvent(sha, 7002))).json()).toEqual({ result: "passed" });
  });

  it("fails a recorded commit on a pull request someone else opened", async () => {
    const token = await member(await team(), 7002);
    await call("/api/team/attest", token, { repo: "acme/app", sha: HEAD, pr: 7002 });
    expect(await (await hook("pull_request", pullEvent(HEAD, 7005))).json()).toEqual({ result: "failed" });
  });

  it("fails a member's commits once they are removed from the team", async () => {
    const admin = await team();
    const token = await member(admin, 7002);
    await call("/api/team/attest", token, { repo: "acme/app", sha: HEAD, pr: 7002 });
    const id = (await env.DB.prepare("SELECT id FROM accounts WHERE github_id = 7002").first<{ id: string }>())!.id;
    await post("/api/team/members/remove", admin, { account: id });
    expect(await (await hook("pull_request", pullEvent(HEAD, 7002))).json()).toEqual({ result: "failed" });
  });

  it("keeps a member's record when a teammate records the same commit", async () => {
    const admin = await team();
    const mine = await member(admin, 7002);
    const theirs = await member(admin, 7006);
    await call("/api/team/attest", mine, { repo: "acme/app", sha: HEAD, pr: 7002 });
    await call("/api/team/attest", theirs, { repo: "acme/app", sha: HEAD, pr: 7006 });
    expect(await (await hook("pull_request", pullEvent(HEAD, 7002))).json()).toEqual({ result: "passed" });
  });

  it("ignores a repository no team has", async () => {
    expect(await (await hook("pull_request", { ...pullEvent(HEAD, 7002), repository: { id: 999, full_name: "x/y" } })).json()).toEqual({ result: "ignored" });
  });

  it("forgets a team's repositories when the installation is removed", async () => {
    await team();
    await hook("installation", { action: "deleted", installation: { id: 1 }, sender: { id: 7001 } });
    expect(await (await hook("pull_request", pullEvent(HEAD, 7002))).json()).toEqual({ result: "ignored" });
  });
});
