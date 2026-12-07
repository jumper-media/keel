// What the account service is given: its database, its secrets and its own address. One place,
// so a missing secret is a type error here rather than an `undefined` three files away.

export interface Env {
  DB: D1Database;
  /** Where this service is reached: `https://oyafactory.com`. Every link and return path is built on it. */
  ORIGIN: string;
  /** Signs the session cookie. */
  SESSION_SECRET: string;
  /** Oya's Supabase project, which signs people in with GitHub for this site and oyabrowser.com alike. */
  SUPABASE_URL: string;
  /** The project's publishable key: public by design, it only lets a browser start a sign-in. */
  SUPABASE_PUBLISHABLE_KEY: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** `true` once a payment buys something: the relay must accept this service's tokens first. */
  SELLING?: string;
  /** The $25 a month price. */
  STRIPE_PRICE?: string;
  /** The Customer Portal configuration to open, when one other than the account's default is set. */
  STRIPE_PORTAL_CONFIGURATION?: string;
  /** The App Store: the app's bundle id, the subscription's product id, and the In-App Purchase
   *  key (with its id and issuer) this service reads transactions back with. */
  APPLE_BUNDLE_ID?: string;
  APPLE_PRODUCT?: string;
  APPLE_IAP_KEY?: string;
  APPLE_IAP_KEY_ID?: string;
  APPLE_IAP_ISSUER?: string;
  /** GitHub numeric ids whose sandbox (TestFlight) purchases count here, for testing; nobody else's. */
  APPLE_SANDBOX_GITHUB_IDS?: string;
  /** The Oya Factory GitHub App: its id, private key (PEM, PKCS#1 or PKCS#8), webhook secret and
   *  the slug of its github.com/apps/<slug> page. Teams need all four. */
  GITHUB_APP_ID?: string;
  GITHUB_APP_KEY?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_APP_SLUG?: string;
  /** How many code claims one address may make: a code is 256 bits, but guessing is still asking. */
  CLAIMS?: RateLimit;
  /** How many changes one signed-in account may make: each can cost a database write or a call to Stripe. */
  ACTIONS?: RateLimit;
}

/** How long anything this service asks of another may take. */
export const ASK_MS = 10_000;
export const MS = 1000;
export const DAY_MS = 86_400 * MS;
