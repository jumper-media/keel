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

/** One transaction as Apple has it now: production first, then the sandbox TestFlight buys in. */
async function transaction(env: Env, id: string): Promise<Transaction | undefined> {
  const bearer = await token(env);
  for (const server of [PRODUCTION, SANDBOX]) {
    const answer = await fetch(`${server}/inApps/v1/transactions/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(ASK_MS) });
    if (answer.status === NOT_FOUND) continue;
    if (!answer.ok) throw new Error(`App Store: ${answer.status}`);
    const { signedTransactionInfo } = (await answer.json()) as { signedTransactionInfo?: string };
    return signedTransactionInfo ? payloadOf<Transaction>(signedTransactionInfo) : undefined;
  }
  return undefined;
}

/** What a transaction is worth: paid to its expiry, nothing once refunded or revoked. */
export function worth(tx: Transaction): { status: string; paid_until: number } {
  if (tx.revocationDate) return { status: "ended", paid_until: 0 };
  return { status: "active", paid_until: tx.expiresDate ?? 0 };
}

/** Read a transaction again from Apple and record it on the account it was bought for. */
export async function claim(env: Env, id: string): Promise<"recorded" | "ignored"> {
  const tx = await transaction(env, id);
  if (!tx || tx.bundleId !== env.APPLE_BUNDLE_ID || tx.productId !== env.APPLE_PRODUCT || !tx.appAccountToken || !tx.originalTransactionId) return "ignored";
  const account = await byApple(env, tx.appAccountToken);
  if (!account) return "ignored";
  await record(env, { source: "apple", ref: tx.originalTransactionId, account_id: account.id, ...worth(tx) });
  return "recorded";
}

/** App Store Server Notifications v2: the transaction a notification is about, claimed again. */
export async function notify(env: Env, signedPayload: string): Promise<"recorded" | "ignored"> {
  const note = payloadOf<{ data?: { signedTransactionInfo?: string } }>(signedPayload);
  const tx = note?.data?.signedTransactionInfo ? payloadOf<Transaction>(note.data.signedTransactionInfo) : undefined;
  return tx?.transactionId ? claim(env, tx.transactionId) : "ignored";
}
