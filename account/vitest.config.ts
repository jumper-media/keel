// The account service's tests run inside workerd, the runtime it deploys to, against a real
// (local) D1 with the real migrations. GitHub and Stripe are stand-ins below: what they answer
// is read off what they are asked, so a test says the outcome it wants in the request it makes.
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const DAY_S = 86_400;

/** GitHub: a code `good-<id>-<login>` signs in that user; anything else is refused. */
function github(url: URL, body: string): Response {
  if (url.pathname === "/login/oauth/access_token") {
    const code = (JSON.parse(body) as { code: string }).code;
    return Response.json(code.startsWith("good-") ? { access_token: `tok-${code.slice(5)}` } : { error: "bad_verification_code" });
  }
  return new Response("", { status: 404 });
}
function githubUser(request: Request): Response {
  const [, id, login] = /^Bearer tok-(\d+)-(.+)$/.exec(request.headers.get("authorization") ?? "") ?? [];
  return id ? Response.json({ id: Number(id), login }) : new Response("", { status: 401 });
}

/** Stripe: a subscription `sub_<status>_<account>` is in that status, for that account. */
function stripe(url: URL): Response {
  const now = Math.floor(Date.now() / 1000);
  // `sub_other_…` is an Oya Browser subscription; `sub_<status>_<account>` is a 4G one, owned by
  // the customer `cus_<account>`, unless the account part is prefixed `stranger-`.
  const sub = /^\/v1\/subscriptions\/sub_(active|canceling|past_due|canceled|other)_(.+)$/.exec(url.pathname);
  if (sub) {
    const [, status, account] = sub;
    const owner = account.startsWith("stranger-") ? "cus_stranger" : `cus_${account}`;
    const realAccount = account.replace(/^stranger-/, "");
    // A card fails at renewal, when Stripe has just moved the period on: a day in, here.
    const since = status === "past_due" ? DAY_S : 10 * DAY_S;
    const price = { id: status === "other" ? "price_other" : "price_test" };
    const items = { data: [{ current_period_start: now - since, current_period_end: now + 30 * DAY_S - since, price }] };
    const live = status === "canceling" || status === "other" ? "active" : status;
    return Response.json({ id: `sub_${status}_${account}`, status: live, customer: owner, cancel_at_period_end: status === "canceling", metadata: { account_id: realAccount }, items });
  }
  // A customer `cus_<account>` has one active subscription: what a refresh after Checkout finds.
  if (url.pathname === "/v1/subscriptions") {
    const account = (url.searchParams.get("customer") ?? "").replace(/^cus_/, "");
    return Response.json({ data: [{ id: `sub_listed_${account}`, status: "active", customer: `cus_${account}`, metadata: { account_id: account }, items: { data: [{ current_period_start: now, current_period_end: now + 30 * DAY_S, price: { id: "price_test" } }] } }] });
  }
  if (url.pathname === "/v1/customers") return Response.json({ id: "cus_test" });
  if (url.pathname === "/v1/checkout/sessions") return Response.json({ url: "https://checkout.stripe.com/c/test" });
  if (url.pathname === "/v1/billing_portal/sessions") return Response.json({ url: "https://billing.stripe.com/p/test" });
  return Response.json({ error: { message: "unknown" } }, { status: 404 });
}

async function outbound(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname === "github.com") return github(url, await request.text());
  if (url.hostname === "api.github.com") return githubUser(request);
  if (url.hostname === "api.stripe.com") return stripe(url);
  return new Response("not in the test", { status: 599 });
}

export default defineConfig(async () => ({
  test: { setupFiles: ["./test/setup.ts"] },
  plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            SESSION_SECRET: "test-session-secret",
            GITHUB_CLIENT_ID: "test-client",
            GITHUB_CLIENT_SECRET: "test-secret",
            STRIPE_SECRET_KEY: "sk_test",
            STRIPE_WEBHOOK_SECRET: "whsec_test",
            STRIPE_PRICE: "price_test",
            TEST_MIGRATIONS: await readD1Migrations("./migrations"),
          },
          outboundService: outbound,
        },
      }),
  ],
}));
