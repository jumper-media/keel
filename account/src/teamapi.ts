// The team routes: the admin's pages (create, connect GitHub, choose repositories, invite,
// remove), the two a member's computer calls (join with a code, record a push), and GitHub's
// webhook, which posts the "Oya Factory" check on every pull request of a team's repository.
import type { Account } from "./accounts";
import * as accounts from "./accounts";
import * as app from "./githubapp";
import * as teams from "./teams";
import type { Env } from "./env";
import { seal, unseal } from "./session";
import { BAD_GATEWAY, BAD_REQUEST, CONFLICT, FORBIDDEN, TOO_MANY, UNAUTHORIZED, form, json, page, redirect, said } from "./http";
import { failed, invitedPage, waitingPage, type TeamView } from "./pages";

/** How long the admin has between leaving for GitHub and coming back. */
const INSTALL_MS = 30 * 60_000;
/** How many times the return page looks again for GitHub's webhook before giving up. */
const INSTALL_LOOKS = 5;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
const PR_MAX = 1e9;
/** Pull request events that move its head, or bring it back. */
const MOVED = new Set(["opened", "synchronize", "reopened"]);

type Who = (request: Request, env: Env, who: Account) => Promise<Response>;

/** What the account page shows of teams: the admin's own team in full, or the teams this account is on. */
export async function view(env: Env, who: Account): Promise<TeamView> {
  const team = await teams.byAdmin(env, who.id);
  if (!team) return { kind: "member", on: await teams.teamsOf(env, who.id), ready: app.configured(env) };
  const chosen = await teams.repos(env, team.id);
  const available = team.installation_id ? await app.repositories(env, team.installation_id).catch(() => undefined) : undefined;
  return { kind: "admin", team, chosen, available, members: await teams.members(env, team.id), pending: await teams.pending(env, team.id) };
}

export const create: Who = async (request, env, who) => {
  const name = ((await form(request)).get("name") ?? "").trim();
  if (!name || name.length > teams.NAME_MAX) return page(failed(`A team needs a name of 1 to ${teams.NAME_MAX} characters.`), BAD_REQUEST);
  await teams.create(env, who.id, name);
  return redirect("/account#team");
};

/** Off to GitHub to install the App, carrying a state only this admin's return can spend. */
export const connect: Who = async (_request, env, who) => {
  if (!app.configured(env)) return page(failed("Connecting GitHub isn’t open yet."), CONFLICT);
  const state = await seal(env, { p: "install", a: who.id, e: Date.now() + INSTALL_MS });
  return redirect(`https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new?state=${encodeURIComponent(state)}`);
};

/** GitHub's return from installing. The installation is the team's only if this admin made it:
 *  their own account's, or one GitHub's webhook says they installed on an org. */
export const installed: Who = async (request, env, who) => {
  const url = new URL(request.url);
  const id = Number(url.searchParams.get("installation_id"));
  const state = await unseal<{ p?: string; a: string; e: number }>(env, url.searchParams.get("state") ?? "");
  const team = await teams.byAdmin(env, who.id);
  if (!team || state?.p !== "install" || state.a !== who.id || !Number.isSafeInteger(id) || id <= 0) return page(failed("This link didn’t come from your team page. Open your account and choose Connect GitHub again."), BAD_REQUEST);
  const found = await app.installation(env, id).catch(() => undefined);
  if (!found) return page(failed("GitHub didn’t answer. Try Connect GitHub again in a minute."), BAD_GATEWAY);
  const sender = await teams.installer(env, id);
  const own = found.account.type === "User" && found.account.id === who.github_id;
  if (own || sender === who.github_id) {
    await teams.setInstallation(env, team.id, id);
    // The repositories picked on GitHub join the team now; unticking one is the exception. If
    // GitHub doesn't answer they are still listed on the page, unticked, to save by hand.
    const reached = await app.repositories(env, id).catch(() => []);
    if (reached.length) await teams.addRepos(env, team.id, reached.map((r) => ({ repo_id: r.id, full_name: r.full_name })));
    return redirect("/account#team");
  }
  const looks = Number(url.searchParams.get("look")) || 0;
  if (sender === undefined && looks < INSTALL_LOOKS) {
    url.searchParams.set("look", String(looks + 1));
    return page(waitingPage(`${url.pathname}${url.search}`));
  }
  return page(failed(`This installation on @${found.account.login} was made by someone else. Install Oya Factory yourself, or ask whoever did to make the team.`), FORBIDDEN);
};

export const chooseRepos: Who = async (request, env, who) => {
  const team = await teams.byAdmin(env, who.id);
  if (!team?.installation_id) return redirect("/account#team");
  const wanted = new Set((await form(request)).getAll("repo").map(Number));
  const offered = await app.repositories(env, team.installation_id).catch(() => undefined);
  if (!offered) return page(failed("GitHub didn’t answer. Nothing was changed. Try again in a minute."), BAD_GATEWAY);
  await teams.setRepos(env, team.id, offered.filter((r) => wanted.has(r.id)).map((r) => ({ repo_id: r.id, full_name: r.full_name })));
  return redirect("/account#team");
};

export const invite: Who = async (request, env, who) => {
  const login = ((await form(request)).get("login") ?? "").trim().replace(/^@/, "");
  const team = await teams.byAdmin(env, who.id);
  if (!team?.installation_id) return redirect("/account#team");
  if (!LOGIN.test(login)) return page(failed("That isn’t a GitHub username."), BAD_REQUEST);
  const user = await app.user(env, team.installation_id, login).catch(() => "unanswered" as const);
  if (user === "unanswered") return page(failed("GitHub didn’t answer. Nothing was sent. Try again in a minute."), BAD_GATEWAY);
  if (!user) return page(failed(`GitHub has no user @${login}.`), BAD_REQUEST);
  return page(invitedPage(user.login, team.name, await teams.invite(env, team.id, user)));
};

export const removeMember: Who = async (request, env, who) => {
  const team = await teams.byAdmin(env, who.id);
  if (team) await teams.removeMember(env, team, (await form(request)).get("account") ?? "");
  return redirect("/account#team");
};

/** `POST /api/team/join {code}`, from a member's computer. */
export async function join(env: Env, who: Account, request: Request): Promise<Response> {
  const { code } = (await request.json().catch(() => ({}))) as { code?: unknown };
  if (typeof code !== "string" || teams.normal(code).length > 32) return said("Not a code.", BAD_REQUEST);
  const joined = await teams.join(env, who, code);
  if (joined === "unknown") return said("This code was used, has expired, or was never made.", UNAUTHORIZED);
  if (joined === "someone-else") return said(`This invitation is for another GitHub account. You're signed in as @${who.login}.`, FORBIDDEN);
  return json(joined);
}

/** `POST /api/team/attest {repo, sha, pr}`, from a member's computer right after it pushed.
 *  The pull request is read from GitHub, never taken from the caller: it must be on a team's
 *  repository and opened by this account's GitHub user, who must be on that team. Someone not on
 *  the team hears `none`, as for any repository no team has. */
export async function attest(env: Env, who: Account, request: Request): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as { repo?: unknown; sha?: unknown; pr?: unknown };
  const { repo, sha, pr } = body;
  if (typeof repo !== "string" || !REPO.test(repo) || typeof sha !== "string" || !SHA.test(sha) || typeof pr !== "number" || !Number.isInteger(pr) || pr < 1 || pr > PR_MAX) return said("Not a push.", BAD_REQUEST);
  // Membership first, so nobody off the team spends the installation's GitHub requests or learns
  // which repositories a team has: to them every repository answers `none`.
  for (const team of await teams.byName(env, repo)) {
    if (!team.installation_id || !(await teams.isMember(env, team.id, who.id))) continue;
    const found = await app.pull(env, team.installation_id, repo, pr).catch(() => undefined);
    if (!found) return said("GitHub didn't answer.", BAD_GATEWAY);
    if (found.base.repo.id !== team.repo_id) continue;
    if (found.user.id !== who.github_id) return said(`This pull request was opened by someone else, not @${who.login}.`, FORBIDDEN);
    await teams.attest(env, team.repo_id, sha, who.id);
    // GitHub may not have moved the head yet; the webhook for that move finds this record.
    if (found.head.sha === sha) await postCheck(env, team.installation_id, repo, sha, true);
    return json({ result: "recorded" });
  }
  return json({ result: "none" });
}

interface Hook {
  action?: string;
  installation?: { id?: number };
  sender?: { id?: number };
  repositories_removed?: { id: number }[];
  repositories_added?: { id: number; full_name: string }[];
  repository?: { id: number; full_name: string };
  pull_request?: { user: { id: number }; head: { sha: string } };
}

/** `POST /api/github/webhook`: GitHub's events for the App, signed with its webhook secret. */
export async function webhook(request: Request, env: Env): Promise<Response> {
  const raw = await request.text();
  if (!(await app.signed(env, raw, request.headers.get("x-hub-signature-256") ?? ""))) return said("Not signed by GitHub.", UNAUTHORIZED);
  const event = request.headers.get("x-github-event") ?? "";
  const hook = JSON.parse(raw) as Hook;
  const installation = hook.installation?.id;
  if (!installation) return json({ result: "ignored" });
  if (event === "installation") {
    if (hook.action === "created" && hook.sender?.id) await teams.noteInstallation(env, installation, hook.sender.id);
    if (hook.action === "deleted") await teams.dropInstallation(env, installation);
    return json({ result: "noted" });
  }
  if (event === "installation_repositories" && hook.action === "removed") {
    await teams.dropRepos(env, installation, (hook.repositories_removed ?? []).map((r) => r.id));
    return json({ result: "noted" });
  }
  // A repository added to the installation on GitHub joins the team that has it, as at install.
  if (event === "installation_repositories" && hook.action === "added") {
    const team = await teams.byInstallation(env, installation);
    if (team) await teams.addRepos(env, team.id, (hook.repositories_added ?? []).map((r) => ({ repo_id: r.id, full_name: r.full_name })));
    return json({ result: "noted" });
  }
  if (event !== "pull_request" || !MOVED.has(hook.action ?? "") || !hook.repository || !hook.pull_request) return json({ result: "ignored" });
  const team = await teams.teamForRepo(env, hook.repository.id);
  if (!team || team.installation_id !== installation) return json({ result: "ignored" });
  // A renamed repository: the computer names it by its new name.
  await env.DB.prepare("UPDATE team_repos SET full_name = ? WHERE repo_id = ?").bind(hook.repository.full_name, hook.repository.id).run();
  const { sha } = hook.pull_request.head;
  const repo = hook.repository.full_name;
  const passes = () => teams.attested(env, team.id, hook.repository!.id, sha, hook.pull_request!.user.id);
  const passed = await passes();
  await postCheck(env, installation, repo, sha, passed);
  // The computer's record can land while that failure was on its way, and the latest check of a
  // name is the one GitHub shows: read again, and say so last if it now passes.
  if (!passed && (await passes())) await postCheck(env, installation, repo, sha, true);
  return json({ result: passed ? "passed" : "failed" });
}

/** Post the check, once more if GitHub fails the first time: GitHub does not send a webhook again
 *  by itself, and a required check that is never posted holds the pull request forever. */
async function postCheck(env: Env, installation: number, repo: string, sha: string, passed: boolean): Promise<void> {
  await app.check(env, installation, repo, sha, passed).catch(() => app.check(env, installation, repo, sha, passed));
}

/** A route a member's computer calls with its `oyf_` token, limited per account. */
export function bearing(handler: (env: Env, who: Account, request: Request) => Promise<Response>) {
  return async (request: Request, env: Env): Promise<Response> => {
    const who = await accounts.byToken(env, (request.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
    if (!who) return said("Not a computer's key, or it was removed.", UNAUTHORIZED);
    if (env.ACTIONS && !(await env.ACTIONS.limit({ key: `team:${who.id}` })).success) return said("Too many tries.", TOO_MANY);
    return handler(env, who, request);
  };
}

export const mine = async (env: Env, who: Account) => json({ teams: await teams.teamsOf(env, who.id) });
