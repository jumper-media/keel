// Oya Factory accounts, on oyafactory.com: GitHub sign-in, the computers an account connected,
// the $25 a month 4G plan, and the one question the relay asks, "what plan is this computer's
// account on". The static site stays on Pages; this Worker owns /account, /auth and /api.
import type { Env } from "./env";
import * as accounts from "./accounts";
import * as github from "./github";
import * as stripe from "./stripe";
import * as apple from "./apple";
import * as team from "./teamapi";
import { entitled } from "./entitled";
import { accountPage, connectPage, failed, failing, signedOutPage } from "./pages";
import { signedIn, signOut } from "./session";
import { CSS } from "./style";
import { BAD_GATEWAY, BAD_REQUEST, CONFLICT, FORBIDDEN, NOT_FOUND, TOO_MANY, UNAUTHORIZED, form, json, page, redirect, said, sameOrigin } from "./http";

/** The only place a computer's sign-in may send its code: the loopback listener the gateway opens. */
const LOOPBACK = /^http:\/\/127\.0\.0\.1:\d{1,5}\/oya-desktop\/callback$/;
const STATE = /^[0-9a-f]{64}$/;
const CODE = /^[0-9a-f]{64}$/;

type Handler = (request: Request, env: Env) => Promise<Response>;

/** The account signed in on the website, or the page that says to sign in. */
async function account(request: Request, env: Env): Promise<accounts.Account | undefined> {
  const id = await signedIn(request, env);
  return id ? (await accounts.byId(env, id)) ?? undefined : undefined;
}

/** A change made from this site's own pages by someone signed in; anything else is refused. */
function changing(handler: (request: Request, env: Env, who: accounts.Account) => Promise<Response>): Handler {
  return async (request, env) => {
    if (!sameOrigin(request, env)) return said("This can only be done from oyafactory.com.", FORBIDDEN);
    const who = await account(request, env);
    if (!who) return redirect("/account");
    if (!(await allowed(env, who.id))) return said("Too many changes in a minute. Wait a moment and try again.", TOO_MANY);
    return handler(request, env, who);
  };
}

/** A page reached by a link (GitHub sends the admin back to one) that needs someone signed in. */
function reading(handler: (request: Request, env: Env, who: accounts.Account) => Promise<Response>): Handler {
  return async (request, env) => {
    const who = await account(request, env);
    return who ? handler(request, env, who) : redirect("/account");
  };
}

/** Whether one account may make another change now. The Origin check stops browsers, not scripts. */
const allowed = async (env: Env, account: string) => !env.ACTIONS || (await env.ACTIONS.limit({ key: account })).success;

/** Who a claim is counted against: an IPv6 address by its /64, which one person holds all of. */
function claimant(request: Request): string {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  return address.includes(":") ? address.split(":").slice(0, 4).join(":") : address;
}

const bearer = (request: Request) => (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");

const ROUTES: Record<string, Handler> = {
  // The pages' own stylesheet: under /account so this Worker's route serves it.
  "GET /account.css": async () => new Response(CSS, { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" } }),
  "GET /account": async (request, env) => {
    const who = await account(request, env);
    if (!who) return page(signedOutPage());
    const paid = Number(new URL(request.url).searchParams.get("paid")) || undefined;
    // Back from Checkout: Stripe is asked directly, so two webhooks landing out of order can
    // never leave a person who just paid looking at "No 4G plan".
    if (paid && stripe.configured(env) && (await allowed(env, who.id))) await stripe.refresh(env, who).catch(() => undefined);
    return page(accountPage(who, await accounts.entitlements(env, who.id), await accounts.computers(env, who.id), await team.view(env, who), paid));
  },
  "GET /account/connect": async (request, env) => {
    const url = new URL(request.url);
    const callback = url.searchParams.get("callback") ?? "";
    const state = url.searchParams.get("state") ?? "";
    if (!LOOPBACK.test(callback) || !STATE.test(state)) return page(failed("This link didn’t come from Oya Factory. In the app, open Settings › Devices and choose Sign in with GitHub."), BAD_REQUEST);
    return page(connectPage((await account(request, env))?.login, callback, state));
  },
  "GET /auth/github": github.start,
  "GET /auth/github/callback": github.callback,
  "POST /api/signout": async (request, env) => {
    if (!sameOrigin(request, env)) return said("This can only be done from oyafactory.com.", FORBIDDEN);
    const back = (await form(request)).get("return");
    return redirect(back?.startsWith("/account/connect?") ? back : "/account", [signOut()]);
  },
  "POST /api/connect": changing(async (request, _env, who) => {
    const fields = await form(request);
    const callback = fields.get("callback") ?? "";
    const state = fields.get("state") ?? "";
    if (!LOOPBACK.test(callback) || !STATE.test(state)) return said("Not a computer's sign-in.", BAD_REQUEST);
    const back = new URL(callback);
    back.searchParams.set("code", await accounts.newCode(_env, who.id));
    // Exactly `code` and `state`: the desktop's listener refuses a return carrying anything else,
    // and it learns the login from the claim.
    back.searchParams.set("state", state);
    return redirect(back.toString());
  }),
  "POST /api/connect/claim": async (request, env) => {
    if (env.CLAIMS && !(await env.CLAIMS.limit({ key: claimant(request) })).success) return said("Too many tries.", TOO_MANY);
    const { code } = (await request.json().catch(() => ({}))) as { code?: unknown };
    if (typeof code !== "string" || !CODE.test(code)) return said("Not a code.", BAD_REQUEST);
    const owner = await accounts.spendCode(env, code);
    const who = owner ? await accounts.byId(env, owner) : null;
    if (!who) return said("This code was used or has expired.", UNAUTHORIZED);
    const label = (request.headers.get("user-agent") ?? "").includes("Windows") ? "A Windows computer" : "A computer";
    return json({ token: await accounts.newToken(env, who.id, label), login: who.login });
  },
  "GET /api/whoami": async (request, env) => {
    const who = await accounts.byToken(env, bearer(request));
    if (!who) return said("Not a computer's key, or it was removed.", UNAUTHORIZED);
    const rows = await accounts.entitlements(env, who.id);
    const live = rows.filter((row) => row.paid_until > Date.now());
    // `apple_account` is what an App Store purchase for this account carries as its
    // appAccountToken: the phone gets it from its computer, which holds this token.
    return json({ login: who.login, plan: entitled(rows) ? "4g" : "none", apple: live.some((row) => row.source === "apple"), apple_account: who.apple_uuid });
  },
  "DELETE /api/token": async (request, env) => {
    await accounts.dropToken(env, bearer(request));
    return json({ ok: true });
  },
  "POST /api/computers/remove": changing(async (request, env, who) => {
    await accounts.dropComputer(env, who.id, (await form(request)).get("id") ?? "");
    return redirect("/account");
  }),
  "POST /api/checkout": changing(async (_request, env, who) => {
    if (!stripe.configured(env)) return page(failed("Paying on the web isn’t open yet."), CONFLICT);
    // A plan that is on, or a card Stripe is still retrying: a second subscription would be charged beside it.
    const rows = await accounts.entitlements(env, who.id);
    if (entitled(rows) || failing(rows)) return redirect("/account");
    return stripe.checkout(env, who).then((to) => redirect(to), () => page(failed("Stripe didn’t answer. Nothing was charged. Try again in a minute."), BAD_GATEWAY));
  }),
  "POST /api/portal": changing(async (_request, env, who) => {
    return stripe.portal(env, who).then((to) => redirect(to), () => page(failed("Stripe didn’t answer. Try again in a minute."), BAD_GATEWAY));
  }),
  "POST /api/apple/claim": async (request, env) => {
    if (!apple.configured(env)) return said("The App Store isn't connected yet.", CONFLICT);
    if (env.CLAIMS && !(await env.CLAIMS.limit({ key: claimant(request) })).success) return said("Too many tries.", TOO_MANY);
    const { transactionId } = (await request.json().catch(() => ({}))) as { transactionId?: unknown };
    if (typeof transactionId !== "string" || !apple.TRANSACTION.test(transactionId)) return said("Not a transaction.", BAD_REQUEST);
    return apple.claim(env, transactionId).then((result) => json({ result }), () => said("The App Store didn't answer. Try again.", BAD_GATEWAY));
  },
  "POST /api/apple/notify": async (request, env) => {
    if (!apple.configured(env)) return said("The App Store isn't connected yet.", CONFLICT);
    // Unsigned callers can reach this, and each notification costs calls to Apple: limited like a claim.
    if (env.CLAIMS && !(await env.CLAIMS.limit({ key: `notify:${claimant(request)}` })).success) return said("Too many tries.", TOO_MANY);
    const { signedPayload } = (await request.json().catch(() => ({}))) as { signedPayload?: unknown };
    if (typeof signedPayload !== "string") return said("Not a notification.", BAD_REQUEST);
    // A failure is Apple's cue to send it again, which is safe: it is read back from Apple.
    return json({ result: await apple.notify(env, signedPayload) });
  },
  "POST /api/team/create": changing(team.create),
  "GET /account/team/connect": reading(team.connect),
  "GET /account/team/installed": reading(team.installed),
  "POST /api/team/repos": changing(team.chooseRepos),
  "POST /api/team/invite": changing(team.invite),
  "POST /api/team/members/remove": changing(team.removeMember),
  "GET /api/team": team.bearing(team.mine),
  "POST /api/team/join": team.bearing(team.join),
  "POST /api/team/attest": team.bearing(team.attest),
  "POST /api/github/webhook": team.webhook,
  "POST /api/stripe/webhook": async (request, env) => {
    const raw = await request.text();
    if (!(await stripe.signed(env, raw, request.headers.get("stripe-signature") ?? ""))) return said("Not signed by Stripe.", BAD_REQUEST);
    // A failure here is Stripe's cue to send the event again: it is safe to, by design.
    return json({ result: await stripe.webhook(env, raw) });
  },
};

/** The site these pages live inside. On oyafactory.com it shares their origin and this Worker never
 *  sees its paths; on a dev address the Worker stands alone, so it fetches them from here. */
const SITE = "https://oyafactory.com";

/** Anything of the site's a dev address is asked for: its stylesheet, fonts, logo and pages. */
async function site(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const answer = await fetch(`${SITE}${url.pathname}${url.search}`, { method: request.method, redirect: "manual" });
  return new Response(answer.body, answer);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/$/, "") || "/";
    const handler = ROUTES[`${request.method} ${path}`];
    if (handler) return handler(request, env);
    const mine = /^\/(account|auth|api)(\/|$)/.test(path);
    return !mine && (request.method === "GET" || request.method === "HEAD") ? site(request) : said("Not here.", NOT_FOUND);
  },
} satisfies ExportedHandler<Env>;
