// Paying on the web: Stripe Checkout to subscribe, Stripe's portal to change a card or cancel,
// and the webhook that keeps the plan in step. Ported from the Oya Browser server's client: a
// few calls by plain fetch, no SDK. An event is never trusted for what it says: it names a
// subscription, which is read again from Stripe, so a replayed or out-of-order event changes
// nothing that the latest answer does not.
import { ASK_MS, DAY_MS, MS, type Env } from "./env";
import { hmac, same } from "./crypto";
import { byId, record, setCustomer, type Account } from "./accounts";

const API = "https://api.stripe.com/v1";
/** Pinned, so a change on Stripe's side is a change made here, on purpose. */
const VERSION = "2025-03-31.basil";
/** How old a signed event may be before it is taken for a replay. */
const TOLERANCE_S = 300;
/** A card that fails keeps the plan this long while Stripe retries it. */
export const GRACE_DAYS = 7;

/** Stripe's form encoding: nested objects as `a[b][c]=v`. */
function form(params: Record<string, unknown>, prefix = "", out = new URLSearchParams()): URLSearchParams {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === "object") form(value as Record<string, unknown>, name, out);
    else out.append(name, String(value));
  }
  return out;
}

async function call<T>(env: Env, path: string, params?: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${API}${path}`, {
    method: params ? "POST" : "GET",
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "stripe-version": VERSION },
    body: params ? form(params) : undefined,
    signal: AbortSignal.timeout(ASK_MS),
  });
  const body = (await answer.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!answer.ok) throw new Error(`Stripe: ${body.error?.message ?? answer.status}`);
  return body;
}

/** Whether this environment sells the plan: keys in place, and switched on once a payment buys something. */
export const configured = (env: Env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE) && env.SELLING === "true";

/** The account's Stripe customer, made the first time it is needed. */
async function customer(env: Env, account: Account): Promise<string> {
  if (account.stripe_customer) return account.stripe_customer;
  const made = await call<{ id: string }>(env, "/customers", { description: `@${account.login}`, metadata: { account_id: account.id, github: account.login } });
  await setCustomer(env, account.id, made.id);
  return made.id;
}

/** A Checkout page for the $25 a month plan. */
export async function checkout(env: Env, account: Account): Promise<string> {
  const session = await call<{ url: string }>(env, "/checkout/sessions", {
    mode: "subscription",
    customer: await customer(env, account),
    client_reference_id: account.id,
    line_items: [{ price: env.STRIPE_PRICE, quantity: 1 }],
    subscription_data: { metadata: { account_id: account.id } },
    success_url: `${env.ORIGIN}/account?paid=1`,
    cancel_url: `${env.ORIGIN}/account`,
  });
  return session.url;
}

/** Stripe's own page for changing the card, reading invoices or cancelling. */
export async function portal(env: Env, account: Account): Promise<string> {
  if (!account.stripe_customer) throw new Error("no customer");
  const session = await call<{ url: string }>(env, "/billing_portal/sessions", {
    customer: account.stripe_customer,
    configuration: env.STRIPE_PORTAL_CONFIGURATION,
    return_url: `${env.ORIGIN}/account`,
  });
  return session.url;
}

/** Whether `raw` was signed by Stripe with this environment's secret, recently. */
export async function signed(env: Env, raw: string, header: string, now = Date.now()): Promise<boolean> {
  const t = Number(/(?:^|,)t=(\d+)/.exec(header)?.[1]);
  const signatures = [...header.matchAll(/(?:^|,)v1=([0-9a-f]+)/g)].map((m) => m[1]);
  if (!env.STRIPE_WEBHOOK_SECRET || !t || Math.abs(now / MS - t) > TOLERANCE_S) return false;
  const expected = await hmac(env.STRIPE_WEBHOOK_SECRET, `${t}.${raw}`);
  return signatures.some((s) => same(s, expected));
}

interface Subscription {
  id: string;
  status: string;
  customer?: string;
  cancel_at_period_end?: boolean;
  metadata?: { account_id?: string };
  current_period_start?: number;
  current_period_end?: number;
  items?: { data?: { current_period_start?: number; current_period_end?: number; price?: { id?: string } }[] };
}

/** The subscription an event is about, if it is about one. */
function subscriptionOf(event: { type?: string; data?: { object?: Record<string, unknown> } }): string | undefined {
  const object = event.data?.object ?? {};
  if (event.type?.startsWith("customer.subscription.")) return object.id as string;
  if (event.type?.startsWith("invoice.")) return (object.subscription ?? (object.parent as { subscription_details?: { subscription?: string } })?.subscription_details?.subscription) as string | undefined;
  return undefined;
}

/** What a subscription, as Stripe says it is now, is worth: until when, and in what state. */
export function worth(sub: Subscription, now = Date.now()): { status: string; paid_until: number } {
  const item = sub.items?.data?.[0];
  const start = (item?.current_period_start ?? sub.current_period_start ?? 0) * MS;
  const end = (item?.current_period_end ?? sub.current_period_end ?? 0) * MS;
  if (sub.status === "active" || sub.status === "trialing") return { status: sub.cancel_at_period_end ? "canceling" : "active", paid_until: end };
  // Stripe has already moved the period on: its end would be a free month. A named grace instead.
  if (sub.status === "past_due") return { status: "past_due", paid_until: start + GRACE_DAYS * DAY_MS };
  if (sub.status === "incomplete") return { status: "incomplete", paid_until: 0 };
  return { status: "ended", paid_until: Math.min(now, end || now) };
}

/**
 * What a subscription is worth to `account`: nothing unless it is that account's own customer's,
 * and the plan only while it is for the 4G price. The Stripe account is shared with Oya Browser,
 * so a subscription switched to another product in the portal must stop being 4G, and one that
 * is not this account's must never become it whatever its metadata says.
 */
function valueTo(env: Env, account: Account, sub: Subscription): { status: string; paid_until: number } | undefined {
  if (!account.stripe_customer || sub.customer !== account.stripe_customer) return undefined;
  const forPlan = sub.items?.data?.some((item) => item.price?.id === env.STRIPE_PRICE);
  return forPlan ? worth(sub) : { status: "ended", paid_until: 0 };
}

async function keep(env: Env, account: Account, sub: Subscription): Promise<boolean> {
  const value = valueTo(env, account, sub);
  if (value) await record(env, { source: "stripe", ref: sub.id, account_id: account.id, ...value });
  return !!value;
}

/** Read every subscription of `account`'s customer again from Stripe and record what each is worth now. */
export async function refresh(env: Env, account: Account): Promise<void> {
  if (!account.stripe_customer) return;
  const list = await call<{ data: Subscription[] }>(env, `/subscriptions?customer=${encodeURIComponent(account.stripe_customer)}&status=all&limit=10`);
  for (const sub of list.data) await keep(env, account, sub);
}

/** `POST /api/stripe/webhook`: an event, checked, and the subscription it names read again. */
export async function webhook(env: Env, raw: string): Promise<"ignored" | "recorded"> {
  const event = JSON.parse(raw) as Parameters<typeof subscriptionOf>[0];
  const id = subscriptionOf(event);
  if (!id) return "ignored";
  const sub = await call<Subscription>(env, `/subscriptions/${encodeURIComponent(id)}`);
  // Another product's subscription names no account of ours, or one that is not its customer:
  // ignored, and answered 200, so Stripe does not keep sending it.
  const account = sub.metadata?.account_id ? await byId(env, sub.metadata.account_id) : null;
  return account && (await keep(env, account, sub)) ? "recorded" : "ignored";
}
