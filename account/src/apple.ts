// Paying in the iPhone app: the App Store subscription that is the same 4G plan as the web's.
// A purchase or one of Apple's notifications is only a poke carrying a transaction id. The
// transaction itself is read again from the App Store Server API, over TLS, with this service's
// own key, so nothing the phone or a notification says is taken on trust: the account it pays
// for is the `appAccountToken` the purchase was made with (`accounts.apple_uuid`), as Apple
// reports it, and never whatever the caller claims.
import { ASK_MS, MS, type Env } from "./env";
import { byApple, record } from "./accounts";

const PRODUCTION = "https://api.storekit.itunes.apple.com";
const SANDBOX = "https://api.storekit-sandbox.itunes.apple.com";
const NOT_FOUND = 404;
/** How long a token for the App Store Server API lasts; Apple takes at most an hour. */
const TOKEN_SECONDS = 300;

export const configured = (env: Env) => !!(env.APPLE_IAP_KEY && env.APPLE_IAP_KEY_ID && env.APPLE_IAP_ISSUER && env.APPLE_BUNDLE_ID && env.APPLE_PRODUCT);

const base64url = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const text64 = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

/** The JSON a JWS carries, read without checking its signature: only ever used on what Apple sent us back. */
export function payloadOf<T>(jws: string): T | undefined {
  const part = jws.split(".")[1];
  if (!part) return undefined;
  try {
    return JSON.parse(atob(part.replaceAll("-", "+").replaceAll("_", "/"))) as T;
  } catch {
    return undefined;
  }
}

/** The App Store Server API's bearer token, signed with this service's In-App Purchase key. */
async function token(env: Env): Promise<string> {
  const der = Uint8Array.from(atob(env.APPLE_IAP_KEY!.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / MS);
  const signing = `${text64({ alg: "ES256", kid: env.APPLE_IAP_KEY_ID, typ: "JWT" })}.${text64({ iss: env.APPLE_IAP_ISSUER, iat: now, exp: now + TOKEN_SECONDS, aud: "appstoreconnect-v1", bid: env.APPLE_BUNDLE_ID })}`;
  return `${signing}.${base64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(signing)))}`;
}

export interface Transaction {
  transactionId?: string;
  originalTransactionId?: string;
  productId?: string;
  bundleId?: string;
  appAccountToken?: string;
  expiresDate?: number;
  revocationDate?: number;
}

interface Renewal {
  gracePeriodExpiresDate?: number;
}

/** Apple's subscription statuses (Get All Subscription Statuses). */
const ACTIVE = 1;
const GRACE = 4;
const REVOKED = 5;

/** A subscription as Apple has it now: its latest transaction and status, never the one named. */
export interface Current {
  environment: string;
  status: number;
  tx: Transaction;
  renewal?: Renewal;
}

/**
 * The current state of the subscription a transaction belongs to: production first, then the
 * sandbox TestFlight and App Review buy in. Any transaction id of a renewal chain gives the
 * chain's latest, so an old id can never roll a plan back to what it was then.
 */
async function current(env: Env, id: string): Promise<Current | undefined> {
  const bearer = await token(env);
  for (const server of [PRODUCTION, SANDBOX]) {
    const answer = await fetch(`${server}/inApps/v1/subscriptions/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(ASK_MS) });
    if (answer.status === NOT_FOUND) continue;
    if (!answer.ok) throw new Error(`App Store: ${answer.status}`);
    const body = (await answer.json()) as { environment?: string; data?: { lastTransactions?: { status?: number; signedTransactionInfo?: string; signedRenewalInfo?: string }[] }[] };
    for (const last of (body.data ?? []).flatMap((group) => group.lastTransactions ?? [])) {
      const tx = last.signedTransactionInfo ? payloadOf<Transaction>(last.signedTransactionInfo) : undefined;
      if (!tx || tx.productId !== env.APPLE_PRODUCT) continue;
      const renewal = last.signedRenewalInfo ? payloadOf<Renewal>(last.signedRenewalInfo) : undefined;
      return { environment: body.environment ?? "", status: last.status ?? 0, tx, renewal };
    }
    return undefined;
  }
  return undefined;
}

/** What a subscription is worth now: to its expiry while active, to the end of Apple's billing
 *  grace while a card is retried, nothing once refunded or revoked, and its past expiry otherwise. */
export function worth(now: Pick<Current, "status" | "tx" | "renewal">): { status: string; paid_until: number } {
  if (now.status === REVOKED || now.tx.revocationDate) return { status: "ended", paid_until: 0 };
  if (now.status === GRACE) return { status: "past_due", paid_until: now.renewal?.gracePeriodExpiresDate ?? now.tx.expiresDate ?? 0 };
  return { status: now.status === ACTIVE ? "active" : "ended", paid_until: now.tx.expiresDate ?? 0 };
}

/** Whether a sandbox purchase may count here: in production, only for the GitHub users listed in
 *  APPLE_SANDBOX_GITHUB_IDS (for testing the purchase), by GitHub's numeric id, which no rename or
 *  new owner of a login can take. Anyone can buy in TestFlight for free. */
const sandboxAllowed = (env: Env, githubId: number) => (env.APPLE_SANDBOX_GITHUB_IDS ?? "").split(",").map((id) => id.trim()).includes(String(githubId));

/** Read the subscription a transaction belongs to from Apple and record its current state on the account it was bought for. */
export async function claim(env: Env, id: string): Promise<"recorded" | "ignored"> {
  const now = await current(env, id);
  const tx = now?.tx;
  if (!now || !tx || tx.bundleId !== env.APPLE_BUNDLE_ID || !tx.appAccountToken || !tx.originalTransactionId) return "ignored";
  const account = await byApple(env, tx.appAccountToken);
  if (!account) return "ignored";
  if (now.environment !== "Production" && !sandboxAllowed(env, account.github_id)) return "ignored";
  await record(env, { source: "apple", ref: tx.originalTransactionId, account_id: account.id, ...worth(now) });
  return "recorded";
}

/** A transaction id as the App Store writes one. */
export const TRANSACTION = /^\d{1,32}$/;

/** App Store Server Notifications v2: the transaction a notification is about, claimed again. */
export async function notify(env: Env, signedPayload: string): Promise<"recorded" | "ignored"> {
  const note = payloadOf<{ data?: { signedTransactionInfo?: string } }>(signedPayload);
  const tx = note?.data?.signedTransactionInfo ? payloadOf<Transaction>(note.data.signedTransactionInfo) : undefined;
  return tx?.transactionId && TRANSACTION.test(tx.transactionId) ? claim(env, tx.transactionId) : "ignored";
}
