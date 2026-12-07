// The account pages, drawn on the server in the site's own frame: a card per thing, a status
// pill that says where the plan stands at a glance, the sentence that says it in full, and one
// thing to do about it. No script.
import type { Account, Computer, Entitlement } from "./accounts";
import type { Invite, Member, Team, TeamRepo } from "./teams";
import type { Repo } from "./githubapp";
import { CHECK } from "./githubapp";
import { standing } from "./entitled";
import { esc } from "./http";

const SUPPORT = '<a href="mailto:support@oyafactory.com">support@oyafactory.com</a>';
/** How many times "Turning 4G on…" looks again before it says it is taking a while. */
const PAID_LOOKS = 4;
const PAID_EVERY_S = 3;

const GITHUB_MARK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>';
const LAPTOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/></svg>';

function shell(title: string, body: string, refresh = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  ${refresh}
  <title>${esc(title)} · Oya Factory</title>
  <meta name="theme-color" content="#1a1a1a">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/account.css">
</head>
<body>
  <header class="nav wrap">
    <a class="brand" href="/" aria-label="Oya Factory home"><img src="/assets/logo.svg" alt="" width="28" height="28"><span>Oya Factory</span></a>
    <nav aria-label="Primary"><a href="/support/">Support</a><a class="nav-cta" href="/#install">Download</a></nav>
  </header>
${body}
  <footer class="foot wrap"><a class="brand" href="/"><img src="/assets/logo.svg" alt="" width="22" height="22"><span>Oya Factory</span></a><nav aria-label="More"><a href="/">Home</a><a href="/support/">Support</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a></nav></footer>
</body>
</html>`;
}

/** A button that posts to this service: every change is a form, so nothing happens without the person's click. */
const post = (action: string, label: string, kind: "primary" | "plain" | "quiet" = "plain", fields: Record<string, string> = {}) => {
  const hidden = Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
  const cls = kind === "quiet" ? "quiet" : `btn${kind === "primary" ? " primary" : ""}`;
  return `<form method="post" action="${action}" class="inline">${hidden}<button class="${cls}" type="submit">${esc(label)}</button></form>`;
};

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Two live subscriptions, said as where each was bought. */
const both = (live: Entitlement[]) => {
  const web = live.filter((row) => row.source === "stripe").length;
  return web === live.length ? "both on the web" : web === 0 ? "both in the iPhone app" : "one from the web and one from the iPhone app";
};

/** A web subscription whose card failed and that Stripe has not given up on. */
export const failing = (rows: Entitlement[]) => rows.some((row) => row.source === "stripe" && row.status === "past_due");

interface Plan {
  pill: string;
  tone: "on" | "warn" | "bad" | "";
  line: string;
  action: string;
  /** Show the price and what the plan does: nothing is paid for yet. */
  pitch?: boolean;
  refresh?: string;
}

/** Where the plan stands: a word for the pill, a sentence, and what can be done about it. */
function plan(rows: Entitlement[], paid: number | undefined, now = Date.now()): Plan {
  const live = rows.filter((row) => row.paid_until > now);
  const best = standing(rows, now);
  if (live.length > 1) return { pill: "Active", tone: "on", line: `You have two 4G subscriptions, ${both(live)}. One is enough: cancel the other.`, action: live.some((row) => row.source === "stripe") ? post("/api/portal", "Manage web billing") : "" };
  // A card that failed past its grace: Stripe is still retrying it, so the plan is paused and
  // not gone, and a second subscription would be charged beside the first when a retry works.
  if (!best && failing(rows)) return { pill: "Paused", tone: "bad", line: "4G is paused: the last payment failed. Update your card to turn it back on.", action: post("/api/portal", "Update card", "primary") };
  if (!best) {
    if (paid && paid <= PAID_LOOKS) return { pill: "Starting", tone: "warn", line: "Payment received. Turning 4G on…", action: "", refresh: `<meta http-equiv="refresh" content="${PAID_EVERY_S};url=/account?paid=${paid + 1}">` };
    if (paid) return { pill: "Starting", tone: "warn", line: "Payment received. This is taking longer than usual. Reload in a minute.", action: '<a class="btn" href="/account">Reload</a>' };
    return { pill: "Not subscribed", tone: "", line: "No 4G plan.", action: post("/api/checkout", "Subscribe", "primary"), pitch: true };
  }
  if (best.source === "grant") return { pill: "Active", tone: "on", line: "4G plan, complimentary from Oya.", action: "" };
  if (best.source === "apple") {
    const ends = best.status === "canceling" ? `It ends ${day(best.paid_until)}.` : `Renews ${day(best.paid_until)}.`;
    return { pill: best.status === "canceling" ? `Ends ${day(best.paid_until)}` : "Active", tone: best.status === "canceling" ? "warn" : "on", line: `4G plan, bought in the iPhone app. ${ends}`, action: '<p class="note">Manage it in iPhone Settings › your name › Subscriptions.</p>' };
  }
  if (best.status === "past_due") return { pill: "Payment failed", tone: "bad", line: `Error: the last payment failed. 4G pauses on ${day(best.paid_until)} unless it goes through.`, action: post("/api/portal", "Update card", "primary") };
  if (best.status === "canceling") return { pill: `Ends ${day(best.paid_until)}`, tone: "warn", line: `4G plan ends ${day(best.paid_until)}. It works until then.`, action: post("/api/portal", "Keep the plan", "primary") };
  return { pill: "Active", tone: "on", line: `4G plan, $25 a month. Renews ${day(best.paid_until)}.`, action: post("/api/portal", "Manage billing") };
}

const PITCH = `<p class="price"><b>$25</b><span>/ month</span></p>
      <ul class="perks">
        <li>Reach your computer from your phone over 4G, from anywhere</li>
        <li>End-to-end encrypted: Oya's relay carries it and can't read it</li>
        <li>Wi-Fi and Tailscale stay free, with or without the plan</li>
        <li>Cancel any time; it works until the end of the month you paid for</li>
      </ul>`;

function computersCard(list: Computer[]): string {
  const body = list.length
    ? `<ul class="list">${list.map((c) => `<li><span class="what"><span class="icon">${LAPTOP}</span><span>${esc(c.label)}<small>Connected ${day(c.created)}</small></span></span>${post("/api/computers/remove", "Remove", "quiet", { id: c.id })}</li>`).join("")}</ul>`
    : `<p>Connect the computer Oya Factory runs on, so it can use 4G with this account.</p>
      <ol class="howto"><li>Open Oya Factory on your computer</li><li>Go to Settings › Devices</li><li>Choose Sign in with GitHub</li></ol>`;
  return `<section class="card" aria-labelledby="computers">
      <div class="card-top"><h2 id="computers">Computers</h2>${list.length ? `<span class="count">${list.length}</span>` : ""}</div>
      ${body}
    </section>`;
}

const avatar = (login: string) => `<img src="https://github.com/${encodeURIComponent(login)}.png?size=96" alt="" width="48" height="48">`;

/** What the Team card shows: the admin's team in full, or the teams this account was invited to. */
export type TeamView =
  | { kind: "admin"; team: Team; chosen: TeamRepo[]; available?: Repo[]; members: Member[]; pending: Invite[] }
  | { kind: "member"; on: { name: string; admin: boolean; repos: string[] }[]; ready: boolean };

const TEAM_PITCH = "Choose GitHub repositories that only take changes made in Oya Factory. Pull requests on them pass the “" + CHECK + "” check only when Oya Factory pushed every commit, for someone on the team.";

/** The repositories the installation reaches, ticked where the team has them. */
function repoChooser(view: Extract<TeamView, { kind: "admin" }>): string {
  if (!view.available) return '<p class="alert">GitHub didn’t answer, so the repositories can’t be listed. Reload in a minute.</p>';
  if (!view.available.length) return '<p>The installation reaches no repositories. <a href="/account/team/connect">Choose some on GitHub</a>.</p>';
  const ticked = new Set(view.chosen.map((r) => r.repo_id));
  const rows = view.available.map((r) => `<li><label class="what"><input type="checkbox" name="repo" value="${r.id}"${ticked.has(r.id) ? " checked" : ""}><span>${esc(r.full_name)}</span></label></li>`).join("");
  return `<form method="post" action="/api/team/repos"><ul class="list checks">${rows}</ul><div class="actions"><button class="btn" type="submit">Save repositories</button><a class="quiet" href="/account/team/connect">Add repositories on GitHub</a></div></form>`;
}

const REQUIRE = (repos: TeamRepo[]) => repos.length
  ? `<details class="require"><summary>Make the check required</summary><p>In each repository: Settings › Rules › Rulesets › New branch ruleset, target your main branch, turn on Require status checks to pass, add “${CHECK}”, and set its source to the <b>Oya Factory</b> app. The source matters: left at “any source”, a workflow in the repository could post a check of the same name. Until the check is required, a failing one warns but doesn’t block merging.</p><p>What the check proves: a member of the team pushed the commit from Oya Factory, signed in. It keeps out people who aren’t on the team, pull requests made on GitHub, and everyday pushes from a terminal. It can’t stop a member who sets out to get around it, because Oya Factory runs on their own computer.</p><ul class="links">${repos.map((r) => `<li><a href="https://github.com/${esc(r.full_name)}/settings/rules">${esc(r.full_name)}</a></li>`).join("")}</ul></details>`
  : "";

function membersList(view: Extract<TeamView, { kind: "admin" }>): string {
  const people = view.members.map((m) => `<li><span class="what">${avatar(m.login)}<span>@${esc(m.login)}${m.account_id === view.team.admin_account ? "<small>Admin</small>" : ""}</span></span>${m.account_id === view.team.admin_account ? "" : post("/api/team/members/remove", "Remove", "quiet", { account: m.account_id })}</li>`);
  const invited = view.pending.map((i) => `<li><span class="what">${avatar(i.github_login)}<span>@${esc(i.github_login)}<small>Invited, until ${day(i.expires)}</small></span></span></li>`);
  return `<ul class="list people">${[...people, ...invited].join("")}</ul>`;
}

function adminTeam(view: Extract<TeamView, { kind: "admin" }>): string {
  if (!view.team.installation_id) return `<p>Connect GitHub to choose the repositories ${esc(view.team.name)} works on. You pick them on GitHub; Oya Factory can read pull requests on those and post its check, nothing else.</p>
      <div class="actions"><a class="btn primary" href="/account/team/connect">${GITHUB_MARK}Connect GitHub</a></div>`;
  return `<h3>Repositories</h3>
      ${repoChooser(view)}
      ${REQUIRE(view.chosen)}
      <h3>People</h3>
      ${membersList(view)}
      <form method="post" action="/api/team/invite" class="invite"><label for="login">Invite by GitHub username</label><div class="row"><input id="login" name="login" placeholder="octocat" autocomplete="off" autocapitalize="none" spellcheck="false" required maxlength="40"><button class="btn" type="submit">Invite</button></div></form>`;
}

function teamCard(view: TeamView): string {
  if (view.kind === "admin") return `<section class="card" id="team" aria-labelledby="team-h">
      <div class="card-top"><h2 id="team-h">Team · ${esc(view.team.name)}</h2><span class="count">${view.members.length}</span></div>
      ${adminTeam(view)}
    </section>`;
  const on = view.on.length ? `<ul class="list">${view.on.map((t) => `<li><span class="what"><span>${esc(t.name)}<small>${t.repos.length ? t.repos.map(esc).join(", ") : "No repositories yet"}</small></span></span></li>`).join("")}</ul>` : "";
  const make = view.ready ? `<form method="post" action="/api/team/create" class="invite"><label for="name">Start a team</label><div class="row"><input id="name" name="name" placeholder="Team name" required maxlength="60"><button class="btn" type="submit">Create team</button></div></form>` : "";
  if (!on && !make) return "";
  return `<section class="card" id="team" aria-labelledby="team-h">
      <div class="card-top"><h2 id="team-h">Teams</h2></div>
      ${on || `<p>${TEAM_PITCH}</p>`}
      ${make}
    </section>`;
}

export function accountPage(account: Account, rows: Entitlement[], list: Computer[], team: TeamView, paid?: number): string {
  const p = plan(rows, paid);
  return shell("Account", `  <main class="acct">
    <div class="who">${avatar(account.login)}<span class="name"><small>Signed in with GitHub</small><b>@${esc(account.login)}</b></span>${post("/api/signout", "Sign out", "quiet")}</div>
    <section class="card" aria-labelledby="plan">
      <div class="card-top"><h2 id="plan">4G plan</h2><span class="pill ${p.tone}">${esc(p.pill)}</span></div>
      ${p.pitch ? PITCH : ""}
      <p class="status${p.tone === "bad" ? " alert" : ""}${p.pitch ? " sr" : ""}" role="status">${p.line}</p>
      <div class="actions">${p.action}</div>
    </section>
    ${computersCard(list)}
    ${teamCard(team)}
  </main>`, p.refresh);
}

const signInButton = (back: string) => `<a class="btn primary wide" href="/auth/github?return=${encodeURIComponent(back)}">${GITHUB_MARK}Continue with GitHub</a>`;
const FINE = '<p class="fine">By continuing you agree to the <a href="/terms/">Terms</a> and <a href="/privacy/">Privacy policy</a>.</p>';

function authCard(title: string, inner: string): string {
  return `  <main class="auth">
    <section class="card stack center">
      <img class="logo" src="/assets/logo.svg" alt="">
      <h1>${esc(title)}</h1>
${inner}
    </section>
  </main>`;
}

export function signedOutPage(): string {
  return shell("Sign in", authCard("Sign in to Oya Factory", `      <p>Manage the 4G plan and the computers connected to it. The apps themselves need no account.</p>
      ${signInButton("/account")}
      ${FINE}`));
}

/** The page a computer's sign-in opens: who to connect it as. */
export function connectPage(login: string | undefined, callback: string, state: string): string {
  const back = `/account/connect?${new URLSearchParams({ callback, state })}`;
  const inner = login
    ? `      <p>Oya Factory on this computer wants to use your account for 4G. It will be able to check the plan, and nothing else.</p>
      <div class="who">${avatar(login)}<span class="name"><small>Connect as</small><b>@${esc(login)}</b></span></div>
      ${post("/api/connect", "Connect this computer", "primary", { callback, state }).replace('class="btn primary"', 'class="btn primary wide"')}
      <div class="fine">Not you? ${post("/api/signout", "Use another account", "quiet", { return: back })}</div>`
    : `      <p>Oya Factory on this computer asked to use your account for 4G.</p>
      ${signInButton(back)}
      ${FINE}`;
  return shell("Connect this computer", authCard("Connect this computer", `${inner}
      <p class="fine">If the next page doesn’t open, Oya Factory was closed. Open it and sign in again.</p>`));
}

/** An invitation's code, said once: only its digest is kept, so this page is the only place it appears. */
export function invitedPage(login: string, team: string, code: string): string {
  return shell("Invitation", authCard(`Invite @${login}`, `      <p>Send @${esc(login)} this code. It works for their GitHub account only, once, for 7 days.</p>
      <p class="code" aria-label="Invitation code">${esc(code)}</p>
      <ol class="howto"><li>Install Oya Factory from oyafactory.com</li><li>In Settings › Devices, sign in with GitHub as @${esc(login)}</li><li>In Settings › Teams, enter this code to join ${esc(team)}</li></ol>
      <p class="fine">This page is the only time the code is shown. Lost it? Invite them again for a new one.</p>
      <a class="btn wide" href="/account#team">Back to your team</a>`));
}

/** Back from GitHub before its webhook said who installed: look again in a moment. */
export function waitingPage(again: string): string {
  return shell("Connecting GitHub", authCard("Connecting GitHub…", `      <p role="status">Waiting for GitHub to confirm the installation.</p>`), `<meta http-equiv="refresh" content="${PAID_EVERY_S};url=${esc(again)}">`);
}

/** Something went wrong, said plainly, with where to go next. */
export function failed(why: string): string {
  return shell("Something went wrong", authCard("Something went wrong", `      <p class="alert" role="alert">${esc(why)}</p>
      <a class="btn wide" href="/account">Back to your account</a>
      <p class="fine">Still stuck? ${SUPPORT}</p>`));
}
