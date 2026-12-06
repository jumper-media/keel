// The account service's tests run inside workerd, the runtime it deploys to, against a real
// (local) D1 with the real migrations. GitHub and Stripe are stand-ins below: what they answer
// is read off what they are asked, so a test says the outcome it wants in the request it makes.
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { generateKeyPairSync } from "node:crypto";
import { defineConfig } from "vitest/config";

/** A stand-in In-App Purchase key: a real P-256 key, made for the tests, so signing is exercised. */
const IAP_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

/** The purchase the App Store stand-in knows of, by transaction id. */
export const APPLE_ACCOUNT = "11111111-1111-4111-8111-111111111111";
const DAY_MS = 86_400_000;
const DAY_S = 86_400;
const signed = (value: object) => `h.${Buffer.from(JSON.stringify(value)).toString("base64url")}.s`;
function appStore(url: URL, request: Request, sandbox: boolean): Response {
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(request.headers.get("authorization") ?? "")) return new Response("", { status: 401 });
  const id = /\/inApps\/v1\/subscriptions\/(\d+)$/.exec(url.pathname)?.[1] ?? "";
  // The latest of a renewal chain, whichever of its transaction ids is asked about.
  const latest = { transactionId: "1001", originalTransactionId: "2001", bundleId: "ai.oya.factory.mobile", productId: "ai.oya.factory.4g.monthly", appAccountToken: APPLE_ACCOUNT, expiresDate: Date.now() + 30 * DAY_MS };
  const chains: Record<string, { status: number; tx: object }> = {
    // 1001 is the latest renewal; 1006 an earlier one of the same chain.
    "1001": { status: 1, tx: latest },
    "1006": { status: 1, tx: latest },
    "1002": { status: 5, tx: { ...latest, revocationDate: Date.now() } },
    "1003": { status: 1, tx: { ...latest, productId: "ai.oya.browser.developer", originalTransactionId: "2003" } },
    "1005": { status: 1, tx: { ...latest, appAccountToken: "22222222-2222-4222-8222-222222222222", originalTransactionId: "2005" } },
  };
  // 1004 was bought in TestFlight: only the sandbox has it.
  const chain = id === "1004" ? (sandbox ? { status: 1, tx: { ...latest, originalTransactionId: "2004" } } : undefined) : sandbox ? undefined : chains[id];
  if (!chain) return new Response("", { status: 404 });
  return Response.json({ environment: sandbox ? "Sandbox" : "Production", data: [{ lastTransactions: [{ status: chain.status, signedTransactionInfo: signed(chain.tx) }] }] });
}

/**
 * Supabase: a code `good-<id>-<login>-<challenge>` signs in that GitHub user, but only for the
 * verifier whose S256 challenge it carries — as the real one only answers the browser that began.
 */
async function supabase(url: URL, body: string): Promise<Response> {
  if (url.pathname !== "/auth/v1/token" || url.searchParams.get("grant_type") !== "pkce") return new Response("", { status: 404 });
  const { auth_code: code, code_verifier: verifier } = JSON.parse(body) as { auth_code: string; code_verifier: string };
  const [, id, login, challenge] = /^good-(\d+)-([A-Za-z0-9]+)-(.+)$/.exec(code) ?? [];
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
  if (!id || digest !== challenge) return Response.json({ error: "invalid_grant" }, { status: 400 });
  return Response.json({ access_token: "t", user: { id: "u", identities: [{ provider: "github", id, identity_data: { provider_id: id, user_name: login } }] } });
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
  if (url.hostname === "supabase.test") return supabase(url, await request.text());
  if (url.hostname === "api.storekit.itunes.apple.com") return appStore(url, request, false);
  if (url.hostname === "api.storekit-sandbox.itunes.apple.com") return appStore(url, request, true);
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
            STRIPE_SECRET_KEY: "sk_test",
            STRIPE_WEBHOOK_SECRET: "whsec_test",
            STRIPE_PRICE: "price_test",
            APPLE_IAP_KEY: IAP_KEY,
            APPLE_IAP_KEY_ID: "TESTKEY123",
            APPLE_IAP_ISSUER: "00000000-0000-4000-8000-000000000000",
            TEST_MIGRATIONS: await readD1Migrations("./migrations"),
          },
          outboundService: outbound,
        },
      }),
  ],
}));
