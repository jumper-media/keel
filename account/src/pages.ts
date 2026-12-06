// The account pages, drawn on the server in the site's own markup and stylesheet: one sentence
// that says where things stand, and one thing to do about it. No script.
import type { Account, Computer, Entitlement } from "./accounts";
import { standing } from "./entitled";
import { esc } from "./http";

const SUPPORT = '<a href="mailto:support@oyafactory.com">support@oyafactory.com</a>';
/** How many times "Turning 4G on…" looks again before it says it is taking a while. */
const PAID_LOOKS = 4;
const PAID_EVERY_S = 3;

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
</head>
<body>
  <header class="nav wrap">
    <a class="brand" href="/" aria-label="Oya Factory home"><img src="/assets/logo.svg" alt="" width="28" height="28"><span>Oya Factory</span></a>
    <nav aria-label="Primary"><a href="/pricing/">Pricing</a><a href="/support/">Support</a><a class="nav-cta" href="/#install">Download</a></nav>
  </header>
  <main class="page wrap account">
${body}
  </main>
  <footer class="foot wrap"><a class="brand" href="/"><img src="/assets/logo.svg" alt="" width="22" height="22"><span>Oya Factory</span></a><nav aria-label="More"><a href="/">Home</a><a href="/support/">Support</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a></nav></footer>
</body>
</html>`;
}

/** A button that posts to this service: every change is a form, so nothing works without the person's click. */
const post = (action: string, label: string, primary = false, fields: Record<string, string> = {}) =>
  `<form method="post" action="${action}" class="inline">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("")}<button class="button${primary ? " primary" : ""}" type="submit">${esc(label)}</button></form>`;

/** Two live subscriptions, said as where each was bought. */
const both = (live: Entitlement[]) => {
  const web = live.filter((row) => row.source === "stripe").length;
  return web === live.length ? "both on the web" : web === 0 ? "both in the iPhone app" : "one from the web and one from the iPhone app";
};

/** A web subscription whose card failed and that Stripe has not given up on. */
export const failing = (rows: Entitlement[]) => rows.some((row) => row.source === "stripe" && row.status === "past_due");

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Where the plan stands, in one sentence, and what can be done about it. */
function plan(rows: Entitlement[], login: string, paid: number | undefined, now = Date.now()): { line: string; action: string; refresh?: string } {
  const live = rows.filter((row) => row.paid_until > now);
  const best = standing(rows, now);
  if (live.length > 1) return { line: `You have two 4G subscriptions, ${both(live)}. One is enough: cancel the other.`, action: live.some((row) => row.source === "stripe") ? post("/api/portal", "Manage web billing") : "" };
  // A card that failed past its grace: Stripe is still retrying it, so the plan is paused and
  // not gone, and a second subscription would be charged beside the first when a retry works.
  if (!best && failing(rows)) return { line: "4G is paused: the last payment failed. Update your card to turn it back on.", action: post("/api/portal", "Update card", true) };
  if (!best) {
    if (paid && paid <= PAID_LOOKS) return { line: "Payment received. Turning 4G on…", action: "", refresh: `<meta http-equiv="refresh" content="${PAID_EVERY_S};url=/account?paid=${paid + 1}">` };
    if (paid) return { line: "Payment received. This is taking longer than usual. Reload in a minute.", action: '<a class="button" href="/account">Reload</a>' };
    return { line: `Signed in as @${esc(login)}. No 4G plan.`, action: post("/api/checkout", "Subscribe, $25 a month", true) };
  }
  if (best.source === "apple") {
    const ends = best.status === "canceling" ? `It ends ${day(best.paid_until)}.` : `Renews ${day(best.paid_until)}.`;
    return { line: `4G plan, bought in the iPhone app. ${ends}`, action: "<p>Manage it in iPhone Settings › your name › Subscriptions.</p>" };
  }
  if (best.status === "past_due") return { line: `Error: the last payment failed. 4G pauses on ${day(best.paid_until)} unless it goes through.`, action: post("/api/portal", "Update card", true) };
  if (best.status === "canceling") return { line: `4G plan ends ${day(best.paid_until)}. It works until then.`, action: post("/api/portal", "Keep the plan", true) };
  return { line: `4G plan, $25 a month. Renews ${day(best.paid_until)}.`, action: post("/api/portal", "Manage billing") };
}

function computerList(list: Computer[]): string {
  if (!list.length) return "<p>No computer is connected. In Oya Factory, open Settings › Devices and choose Sign in with GitHub.</p>";
  const rows = list.map((c) => `<li><span>${esc(c.label)}, connected ${day(c.created)}</span>${post("/api/computers/remove", "Remove", false, { id: c.id })}</li>`).join("");
  return `<ul class="computers">${rows}</ul>`;
}

export function signedOutPage(): string {
  return shell("Account", `    <h1>Account</h1>
    <p class="lede">Sign in to buy or manage the 4G plan. The apps need no account.</p>
    <p><a class="button primary" href="/auth/github?return=/account">Continue with GitHub</a></p>`);
}

export function accountPage(account: Account, rows: Entitlement[], list: Computer[], paid?: number): string {
  const { line, action, refresh } = plan(rows, account.login, paid);
  return shell("Account", `    <h1>Account</h1>
    <p class="lede" role="status">${line}</p>
    ${action}
    <section aria-labelledby="computers"><h2 id="computers">Computers</h2>
      <p>A connected computer can check this account's plan, and nothing else.</p>
      ${computerList(list)}
    </section>
    <p>${post("/api/signout", "Sign out")}</p>`, refresh);
}

/** The page a computer's sign-in opens: who to connect it as. */
export function connectPage(login: string | undefined, callback: string, state: string): string {
  const back = `/account/connect?${new URLSearchParams({ callback, state })}`;
  const body = login
    ? `    <p class="lede">Connect as @${esc(login)}? Oya Factory on this computer will be able to check this account's 4G plan.</p>
    ${post("/api/connect", "Connect", true, { callback, state })}
    <p>Not you? ${post("/api/signout", "Sign out", false, { return: back })}</p>`
    : `    <p class="lede">Oya Factory on this computer asked to use your account for 4G.</p>
    <p><a class="button primary" href="/auth/github?return=${encodeURIComponent(back)}">Continue with GitHub</a></p>`;
  return shell("Connect this computer", `    <h1>Connect this computer</h1>
${body}
    <p>If the next page doesn’t open, Oya Factory was closed. Open it and sign in again.</p>`);
}

/** Something went wrong, said plainly, with where to go next. */
export function failed(why: string): string {
  return shell("Something went wrong", `    <h1>Something went wrong</h1>
    <p class="lede" role="alert">${esc(why)}</p>
    <p><a class="button" href="/account">Back to your account</a> · ${SUPPORT}</p>`);
}
