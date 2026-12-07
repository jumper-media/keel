// The account service through its own routes: signing in with GitHub, connecting a computer,
// the plan the relay is told, and Stripe's events moving it. One test per rule.
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { entitled } from "../src/entitled";
import { worth } from "../src/stripe";
import { hmac } from "../src/crypto";

const ORIGIN = "https://oyafactory.test";
const STATE = "ab".repeat(32);
const CALLBACK = "http://127.0.0.1:51234/oya-desktop/callback";

const go = (path: string, init: RequestInit = {}) => SELF.fetch(`${ORIGIN}${path}`, { redirect: "manual", ...init });
const cookieOf = (response: Response, name: string) =>
  response.headers.getAll?.("set-cookie").map((c) => c.split(";")[0]).find((c) => c.startsWith(`${name}=`)) ??
  response.headers.get("set-cookie")?.split(/,(?=\s*__Host)/).map((c) => c.split(";")[0].trim()).find((c) => c.startsWith(`${name}=`));

/** Start a sign-in: where Supabase is sent, and the cookie this browser keeps. */
async function begin(path = "/auth/github?return=/account") {
  const start = await go(path);
  const to = new URL(start.headers.get("location")!);
  return { to, challenge: to.searchParams.get("code_challenge")!, cookie: cookieOf(start, "__Host-oyf-state")! };
}

/** Sign in as GitHub user `id`, the way a browser would: there, and back with the code. */
async function signIn(id: number, login: string): Promise<string> {
  const { challenge, cookie } = await begin();
  const back = await go(`/auth/github/callback?code=good-${id}-${login}-${challenge}`, { headers: { cookie } });
  expect(back.status).toBe(303);
  return cookieOf(back, "__Host-oyf")!;
}

const post = (path: string, session: string, fields: Record<string, string> = {}, origin = ORIGIN) =>
  go(path, { method: "POST", headers: { cookie: session, origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

/** Connect a computer for the signed-in account: the code the browser carries, claimed. */
async function connect(session: string): Promise<{ token: string; login: string }> {
  const sent = await post("/api/connect", session, { callback: CALLBACK, state: STATE });
  const code = new URL(sent.headers.get("location")!).searchParams.get("code")!;
  const claimed = await go("/api/connect/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  return (await claimed.json()) as { token: string; login: string };
}

const whoami = (token: string) => go("/api/whoami", { headers: { authorization: `Bearer ${token}` } });

async function stripeEvent(type: string, object: object) {
  const raw = JSON.stringify({ type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  return go("/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${await hmac("whsec_test", `${t}.${raw}`)}` }, body: raw });
}

/** The account a GitHub user signed in as, made a Stripe customer `cus_<account>` as Checkout would. */
async function accountOf(githubId: number): Promise<string> {
  const id = (await env.DB.prepare("SELECT id FROM accounts WHERE github_id = ?").bind(githubId).first<{ id: string }>())!.id;
  await env.DB.prepare("UPDATE accounts SET stripe_customer = ? WHERE id = ?").bind(`cus_${id}`, id).run();
  return id;
}

describe("signing in", () => {
  it("signs a GitHub user in, and the account page says who", async () => {
    const session = await signIn(101, "mo");
    const page = await (await go("/account", { headers: { cookie: session } })).text();
    expect(page).toContain("@mo</b>");
    expect(page).toContain("No 4G plan.");
  });

  it("asks Supabase for GitHub, returning exactly to the address on its allowlist", async () => {
    const { to } = await begin();
    expect(`${to.origin}${to.pathname}`).toBe("https://supabase.test/auth/v1/authorize");
    expect(to.searchParams.get("provider")).toBe("github");
    expect(to.searchParams.get("redirect_to")).toBe(`${ORIGIN}/auth/github/callback`);
    expect(to.searchParams.get("code_challenge_method")).toBe("s256");
  });

  it("signs nobody in with a code that another browser's sign-in produced", async () => {
    const theirs = await begin();
    const mine = await begin();
    const back = await go(`/auth/github/callback?code=good-102-x-${theirs.challenge}`, { headers: { cookie: mine.cookie } });
    expect(back.status).toBe(502);
    expect(cookieOf(back, "__Host-oyf")).toBeUndefined();
  });

  it("refuses a return with no sign-in begun in this browser", async () => {
    const { challenge } = await begin();
    expect((await go(`/auth/github/callback?code=good-104-z-${challenge}`)).status).toBe(400);
  });

  it("sends a browser back only to this service's own pages", async () => {
    const { challenge, cookie } = await begin("/auth/github?return=https://evil.test/");
    const back = await go(`/auth/github/callback?code=good-103-y-${challenge}`, { headers: { cookie } });
    expect(back.headers.get("location")).toBe(`${ORIGIN}/account`);
  });
});

describe("connecting a computer", () => {
  it("gives a computer a token that answers what plan its account is on", async () => {
    const { token, login } = await connect(await signIn(201, "ana"));
    expect(login).toBe("ana");
    expect(token.startsWith("oyf_")).toBe(true);
    expect(await (await whoami(token)).json()).toEqual({ login: "ana", plan: "none", apple: false, apple_account: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it("sends a code only to the loopback listener Oya Factory opens", async () => {
    const session = await signIn(202, "b");
    expect((await post("/api/connect", session, { callback: "http://evil.test/oya-desktop/callback", state: STATE })).status).toBe(400);
    expect((await go(`/account/connect?callback=${encodeURIComponent("http://127.0.0.1.evil.test/oya-desktop/callback")}&state=${STATE}`)).status).toBe(400);
  });

  it("takes a code once", async () => {
    const sent = await post("/api/connect", await signIn(203, "c"), { callback: CALLBACK, state: STATE });
    const code = new URL(sent.headers.get("location")!).searchParams.get("code")!;
    const claim = () => go("/api/connect/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    expect((await claim()).status).toBe(200);
    expect((await claim()).status).toBe(401);
  });

  it("refuses a change posted from another site", async () => {
    expect((await post("/api/connect", await signIn(204, "d"), { callback: CALLBACK, state: STATE }, "https://evil.test")).status).toBe(403);
  });

  it("answers a computer's token and nothing else, and stops once it is removed", async () => {
    const session = await signIn(205, "e");
    const { token } = await connect(session);
    expect((await go("/api/whoami", { headers: { cookie: session } })).status).toBe(401);
    expect((await go("/api/token", { method: "DELETE", headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    expect((await whoami(token)).status).toBe(401);
  });
});

describe("the plan", () => {
  it("turns on when Stripe says a subscription is paid, from Stripe's answer and not the event's", async () => {
    const session = await signIn(301, "f");
    const { token } = await connect(session);
    const account = await accountOf(301);
    // The event claims nothing useful; the subscription it names is read again.
    expect((await stripeEvent("customer.subscription.updated", { id: `sub_active_${account}`, status: "canceled" })).status).toBe(200);
    expect(((await (await whoami(token)).json()) as { plan: string }).plan).toBe("4g");
    expect(await (await go("/account", { headers: { cookie: session } })).text()).toContain("4G plan, $25 a month. Renews");
  });

  it("is never 4G for another product's subscription, nor for one another customer pays for", async () => {
    const session = await signIn(307, "o");
    const { token } = await connect(session);
    const account = await accountOf(307);
    await stripeEvent("customer.subscription.updated", { id: `sub_active_${account}` });
    // Switched to an Oya Browser price in the portal: the same subscription stops being 4G.
    await env.DB.prepare("UPDATE entitlements SET ref = ? WHERE account_id = ?").bind(`sub_other_${account}`, account).run();
    await stripeEvent("customer.subscription.updated", { id: `sub_other_${account}` });
    expect(((await (await whoami(token)).json()) as { plan: string }).plan).toBe("none");
    // Naming this account in its metadata does not make someone else's subscription its plan.
    await stripeEvent("customer.subscription.created", { id: `sub_active_stranger-${account}` });
    expect(((await (await whoami(token)).json()) as { plan: string }).plan).toBe("none");
  });

  it("answers a subscription that names no account of ours, so Stripe stops sending it", async () => {
    const answer = await stripeEvent("customer.subscription.created", { id: "sub_active_not-an-account" });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ result: "ignored" });
  });

  it("refuses an event Stripe did not sign", async () => {
    const raw = JSON.stringify({ type: "customer.subscription.updated", data: { object: { id: "sub_active_x" } } });
    expect((await go("/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}` }, body: raw })).status).toBe(400);
  });

  it("is the same after the same event twice", async () => {
    await signIn(302, "g");
    const account = await accountOf(302);
    await stripeEvent("invoice.paid", { subscription: `sub_active_${account}` });
    await stripeEvent("invoice.paid", { subscription: `sub_active_${account}` });
    const rows = await env.DB.prepare("SELECT * FROM entitlements WHERE account_id = ?").bind(account).all();
    expect(rows.results).toHaveLength(1);
  });

  it("does not open a second checkout while a plan is on", async () => {
    const session = await signIn(303, "h");
    await stripeEvent("customer.subscription.created", { id: `sub_active_${await accountOf(303)}` });
    expect((await post("/api/checkout", session)).headers.get("location")).toBe("/account");
  });

  it("sends a person with no plan to Stripe Checkout", async () => {
    expect((await post("/api/checkout", await signIn(304, "i"))).headers.get("location")).toBe("https://checkout.stripe.com/c/test");
  });

  it("says a failed payment's date, and that a cancelled plan works until its end", async () => {
    const failed = await signIn(305, "j");
    await stripeEvent("invoice.payment_failed", { subscription: `sub_past_due_${await accountOf(305)}` });
    expect(await (await go("/account", { headers: { cookie: failed } })).text()).toContain("Error: the last payment failed. 4G pauses on");
    const cancelling = await signIn(306, "k");
    await stripeEvent("customer.subscription.updated", { id: `sub_canceling_${await accountOf(306)}` });
    expect(await (await go("/account", { headers: { cookie: cancelling } })).text()).toContain("It works until then.");
  });
});

describe("a card that keeps failing", () => {
  it("pauses the plan and asks for a card, and never offers a second subscription beside it", async () => {
    const session = await signIn(401, "l");
    const account = await accountOf(401);
    // Past its grace: nothing is live, and Stripe is still retrying.
    await env.DB.prepare("INSERT INTO entitlements (source, ref, account_id, status, paid_until) VALUES ('stripe', 'sub_old', ?, 'past_due', ?)").bind(account, Date.now() - 1000).run();
    expect(await (await go("/account", { headers: { cookie: session } })).text()).toContain("4G is paused: the last payment failed.");
    expect((await post("/api/checkout", session)).headers.get("location")).toBe("/account");
  });
});

describe("two subscriptions", () => {
  it("says where each was bought", async () => {
    const session = await signIn(402, "m");
    const account = await accountOf(402);
    for (const ref of ["a", "b"]) await env.DB.prepare("INSERT INTO entitlements (source, ref, account_id, status, paid_until) VALUES ('stripe', ?, ?, 'active', ?)").bind(ref, account, Date.now() + 86_400_000).run();
    expect(await (await go("/account", { headers: { cookie: session } })).text()).toContain("two 4G subscriptions, both on the web");
  });
});

describe("a plan Oya gives", () => {
  it("turns 4G on, says it is complimentary, and offers nothing to buy or manage", async () => {
    const session = await signIn(404, "p");
    const { token } = await connect(session);
    const account = await accountOf(404);
    await env.DB.prepare("INSERT INTO entitlements (source, ref, account_id, status, paid_until) VALUES ('grant', 'owner', ?, 'active', ?)").bind(account, Date.now() + 86_400_000).run();
    expect(((await (await whoami(token)).json()) as { plan: string }).plan).toBe("4g");
    const page = await (await go("/account", { headers: { cookie: session } })).text();
    expect(page).toContain("complimentary from Oya");
    expect(page).not.toContain("/api/checkout");
    expect(page).not.toContain("/api/portal");
  });
});

describe("paying in the iPhone app", () => {
  const APPLE_ACCOUNT = "11111111-1111-4111-8111-111111111111";
  const claim = (transactionId: string) => go("/api/apple/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transactionId }) });
  const notify = (transactionId: string) => go("/api/apple/notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ signedPayload: `h.${btoa(JSON.stringify({ notificationType: "DID_RENEW", data: { signedTransactionInfo: `h.${btoa(JSON.stringify({ transactionId }))}.s` } }))}.s` }) });
  /** An account whose App Store purchases carry APPLE_ACCOUNT, as one made on that phone would. */
  async function buyer(githubId: number, login: string) {
    const session = await signIn(githubId, login);
    const { token } = await connect(session);
    const account = await accountOf(githubId);
    await env.DB.prepare("UPDATE accounts SET apple_uuid = ? WHERE id = ?").bind(APPLE_ACCOUNT, account).run();
    return { session, token, account };
  }
  const plan = async (token: string) => ((await (await whoami(token)).json()) as { plan: string; apple: boolean; apple_account: string });

  it("turns 4G on for the account the purchase was made for, read back from Apple", async () => {
    const { session, token } = await buyer(501, "q");
    expect((await plan(token)).apple_account).toBe(APPLE_ACCOUNT);
    expect(await (await claim("1001")).json()).toEqual({ result: "recorded" });
    expect(await plan(token)).toMatchObject({ plan: "4g", apple: true });
    expect(await (await go("/account", { headers: { cookie: session } })).text()).toContain("bought in the iPhone app");
  });

  it("keeps the plan when an older transaction of the same subscription is claimed again", async () => {
    await env.DB.prepare("UPDATE accounts SET apple_uuid = lower(hex(randomblob(16))) WHERE apple_uuid = ?").bind(APPLE_ACCOUNT).run();
    await env.DB.prepare("DELETE FROM entitlements WHERE source = 'apple'").run();
    const { token } = await buyer(504, "t");
    await claim("1001");
    expect(await (await claim("1006")).json()).toEqual({ result: "recorded" });
    expect((await plan(token)).plan).toBe("4g");
  });

  it("counts a TestFlight purchase only for an account allowed to test with one", async () => {
    await env.DB.prepare("UPDATE accounts SET apple_uuid = lower(hex(randomblob(16))) WHERE apple_uuid = ?").bind(APPLE_ACCOUNT).run();
    await env.DB.prepare("DELETE FROM entitlements WHERE source = 'apple'").run();
    const { token } = await buyer(505, "stranger");
    expect(await (await claim("1004")).json()).toEqual({ result: "ignored" });
    expect((await plan(token)).plan).toBe("none");
  });

  it("finds a TestFlight purchase in the sandbox, and follows a refund through Apple's notification", async () => {
    await env.DB.prepare("UPDATE accounts SET apple_uuid = lower(hex(randomblob(16))) WHERE apple_uuid = ?").bind(APPLE_ACCOUNT).run();
    const { token } = await buyer(502, "r");
    expect(await (await claim("1004")).json()).toEqual({ result: "recorded" });
    expect((await plan(token)).plan).toBe("4g");
    await env.DB.prepare("DELETE FROM entitlements WHERE source = 'apple'").run();
    await claim("1001");
    expect((await plan(token)).plan).toBe("4g");
    expect(await (await notify("1002")).json()).toEqual({ result: "recorded" });
    expect((await plan(token)).plan).toBe("none");
  });

  it("ignores another product, a purchase for no account of ours, and an id that is not one", async () => {
    await env.DB.prepare("UPDATE accounts SET apple_uuid = lower(hex(randomblob(16))) WHERE apple_uuid = ?").bind(APPLE_ACCOUNT).run();
    await env.DB.prepare("DELETE FROM entitlements WHERE source = 'apple'").run();
    const { token } = await buyer(503, "s");
    expect(await (await claim("1003")).json()).toEqual({ result: "ignored" });
    expect(await (await claim("1005")).json()).toEqual({ result: "ignored" });
    expect(await (await claim("9999")).json()).toEqual({ result: "ignored" });
    expect((await claim("not-a-number")).status).toBe(400);
    expect((await plan(token)).plan).toBe("none");
  });
});

describe("back from Checkout", () => {
  it("asks Stripe directly, so a person who just paid sees the plan whatever order the events came in", async () => {
    const session = await signIn(403, "n");
    await accountOf(403);
    expect(await (await go("/account?paid=1", { headers: { cookie: session } })).text()).toContain("4G plan, $25 a month. Renews");
  });
});

describe("what a subscription is worth", () => {
  const now = Date.UTC(2026, 11, 6);
  const period = { items: { data: [{ current_period_start: now / 1000 - 864_000, current_period_end: now / 1000 + 1_728_000 }] } };

  it("is paid to the end of its period while active", () => {
    expect(worth({ id: "s", status: "active", ...period }, now)).toEqual({ status: "active", paid_until: now + 1_728_000_000 });
  });

  it("gives a failed card a week from the period's start, not the next free month", () => {
    expect(worth({ id: "s", status: "past_due", ...period }, now).paid_until).toBe(now - 864_000_000 + 7 * 86_400_000);
  });

  it("is worth nothing once cancelled or never paid", () => {
    expect(worth({ id: "s", status: "canceled", ...period }, now).paid_until).toBeLessThanOrEqual(now);
    expect(worth({ id: "s", status: "incomplete", ...period }, now).paid_until).toBe(0);
  });

  it("counts as one plan however many things paid for it", () => {
    expect(entitled([{ paid_until: now + 1 }, { paid_until: now + 2 }], now)).toBe(true);
    expect(entitled([{ paid_until: now }], now)).toBe(false);
  });
});

describe("on a dev address", () => {
  it("fetches the site's own files, so the pages keep their theme", async () => {
    const css = await go("/styles.css");
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toBe("text/css");
  });

  it("keeps its own paths its own", async () => {
    expect(await (await go("/api/nothing")).text()).toBe("Not here.");
    expect((await go("/styles.css", { method: "POST" })).status).toBe(404);
  });
});
