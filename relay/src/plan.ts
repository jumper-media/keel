// Whether a computer may use the relay: the one place the paid plan is decided.
//
// It is decided here, on the relay, and not in the app: the app is open source, and a check a
// person can delete from their own build is not a check. The computer presents the key of the
// Oya account it is signed in to (oyabrowser.com), and this asks that account's own server
// what plan it is on. The key is used for that one request and kept nowhere: not in storage,
// not in a log, not in a socket's attachment.
import protocol from "../protocol.json";

import type { PushEnv } from "./push";

export interface Env extends PushEnv {
  COMPUTER: DurableObjectNamespace;
  /** The phone page's built files (`public/`). */
  ASSETS: Fetcher;
  /**
   * How often one address may dial as a computer. Each dial asks oyabrowser.com about a key,
   * and anyone can mint a rendezvous id, so without this the relay is a way to test stolen
   * keys from Cloudflare's addresses. Absent in tests and in `wrangler dev`.
   */
  DIALS?: RateLimit;
  /** How many notices one computer may ask for: a turn ends, a card waits; not hundreds a minute. */
  PUSHES?: RateLimit;
  /** Where Oya Browser accounts live: `https://oyabrowser.com`. Asked about keys made before Oya Factory had accounts of its own. */
  OYA_API?: string;
  /** Where Oya Factory accounts live: `https://oyafactory.com`. Asked about every `oyf_` token. */
  FACTORY_API?: string;
  /**
   * `off` lets every computer through without asking: for `wrangler dev` alone, passed on its
   * command line and written in no configuration. Ignored wherever `OYA_API` or `FACTORY_API` is set, so no
   * deployed environment can be switched to free by a variable.
   */
  PLAN_CHECK?: string;
  /** The least time between two plan checks on one connection; `protocol.json` has the default. */
  RENEW_AT_MOST_EVERY_SECONDS?: string;
}

/** Why a computer is not relayed. `unchecked`: the account's server could not be asked. */
export type Reason = "signed-out" | "no-plan" | "unchecked";
export type Entitlement = { ok: true } | { ok: false; reason: Reason };

/** When Oya Browser plans stop unlocking 4G (`protocol.json`, `cutover`). */
const CUTOVER = Date.parse(protocol.cutover);
/** An Oya Factory account's token begins so (`account/src/accounts.ts`, TOKEN_PREFIX). */
const FACTORY_PREFIX = "oyf_";
/** What oyafactory.com calls the plan that includes 4G. */
const FACTORY_PLAN = "4g";
/** The Oya Browser plans that include 4G. A plan this does not know is not one of them. */
const PAID = new Set(["developer", "startup"]);
/** Shorter than the computer's own wait for an answer to its dial. */
const ASK_MS = 5000;
const UNAUTHORIZED = 401;

const refused = (reason: Reason): Entitlement => ({ ok: false, reason });

/** Whether the account `key` belongs to may be relayed. Never throws, and logs nothing. */
export async function entitled(key: string | null, env: Env, ask: typeof fetch = fetch, now = Date.now): Promise<Entitlement> {
  if (env.PLAN_CHECK === "off" && !env.OYA_API && !env.FACTORY_API) return { ok: true };
  if (!key) return refused("signed-out");
  // Whose key it is says which server answers for it: an Oya Factory token is `oyf_…`, and
  // anything else is an Oya Browser account key from before Oya Factory had accounts.
  const factory = key.startsWith(FACTORY_PREFIX);
  // From the cut-over, an Oya Browser key unlocks nothing and its server is not asked: the
  // computer is told it is signed out, and Oya Factory 0.4.121 and later sign in at oyafactory.com.
  if (!factory && now() >= CUTOVER) return refused("signed-out");
  const server = factory ? env.FACTORY_API : env.OYA_API;
  if (!server) return refused("unchecked");
  try {
    const answer = await ask(`${server}${factory ? "/api/whoami" : "/api/auth/whoami"}`, {
      headers: { authorization: `Bearer ${key}` },
      // Not followed: an answer from anywhere else is not this server's answer.
      redirect: "manual",
      signal: AbortSignal.timeout(ASK_MS),
    });
    if (answer.status === UNAUTHORIZED) return refused("signed-out");
    // An outage is not a verdict: saying "no plan" for it would pause a paying person's phones.
    if (!answer.ok) return refused("unchecked");
    const { plan } = (await answer.json()) as { plan?: unknown };
    const paid = factory ? plan === FACTORY_PLAN : typeof plan === "string" && PAID.has(plan);
    return paid ? { ok: true } : refused("no-plan");
  } catch {
    return refused("unchecked");
  }
}

/** The header a computer presents its account key in; `Authorization` carries its own secret. */
export const ACCOUNT_HEADER = protocol.account_header;
