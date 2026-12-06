// The database, as the routes use it: accounts, computers' tokens, one-use codes and what was
// paid for. Every query is here, so no route writes SQL of its own.
import { digest, random } from "./crypto";
import type { Env } from "./env";

export interface Account {
  id: string;
  github_id: number;
  login: string;
  apple_uuid: string;
  stripe_customer: string | null;
}

export interface Entitlement {
  /** Who granted it: a seller, or Oya itself (`grant`, a plan given rather than bought). */
  source: "stripe" | "apple" | "grant";
  ref: string;
  account_id: string;
  /** `active`, `canceling` (paid, ends at `paid_until`), `past_due`, `ended` or `incomplete`. */
  status: string;
  paid_until: number;
}

export interface Computer {
  id: string;
  label: string;
  created: number;
}

/** A computer's token: the prefix says whose it is, so the relay can tell it from an Oya Browser key. */
export const TOKEN_PREFIX = "oyf_";
/** How long a browser has to carry a code back to the computer that asked. */
const CODE_MS = 5 * 60_000;

/** The account an App Store purchase was made for: its `appAccountToken`, as Apple reports it. */
export const byApple = (env: Env, uuid: string) => env.DB.prepare("SELECT * FROM accounts WHERE apple_uuid = ?").bind(uuid.toLowerCase()).first<Account>();

export const byId = (env: Env, id: string) => env.DB.prepare("SELECT * FROM accounts WHERE id = ?").bind(id).first<Account>();

/** The account a GitHub user signs in as, made the first time. The login follows renames. */
export async function forGithub(env: Env, githubId: number, login: string): Promise<Account> {
  await env.DB.prepare(
    "INSERT INTO accounts (id, github_id, login, apple_uuid, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(github_id) DO UPDATE SET login = excluded.login",
  ).bind(crypto.randomUUID(), githubId, login, crypto.randomUUID(), Date.now()).run();
  return (await env.DB.prepare("SELECT * FROM accounts WHERE github_id = ?").bind(githubId).first<Account>())!;
}

export const setCustomer = (env: Env, account: string, customer: string) =>
  env.DB.prepare("UPDATE accounts SET stripe_customer = ? WHERE id = ?").bind(customer, account).run();

/** A one-use code for `account`, kept as its digest. Spent codes are swept as new ones are made. */
export async function newCode(env: Env, account: string): Promise<string> {
  const code = random();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM codes WHERE expires < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO codes (hash, account_id, expires) VALUES (?, ?, ?)").bind(await digest(code), account, Date.now() + CODE_MS),
  ]);
  return code;
}

/** Spend a code: the account it was for, once, if it is still good. */
export async function spendCode(env: Env, code: string): Promise<string | undefined> {
  const row = await env.DB.prepare("DELETE FROM codes WHERE hash = ? RETURNING account_id, expires").bind(await digest(code)).first<{ account_id: string; expires: number }>();
  return row && row.expires > Date.now() ? row.account_id : undefined;
}

/** A new token for a computer. Its value is said once, here; only its digest is kept. */
export async function newToken(env: Env, account: string, label: string): Promise<string> {
  const token = TOKEN_PREFIX + random();
  await env.DB.prepare("INSERT INTO tokens (id, hash, account_id, label, created) VALUES (?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), await digest(token), account, label, Date.now()).run();
  return token;
}

/** The account a token belongs to, if it is one and was not removed. */
export async function byToken(env: Env, token: string): Promise<Account | undefined> {
  if (!token.startsWith(TOKEN_PREFIX)) return undefined;
  const row = await env.DB.prepare("SELECT accounts.* FROM tokens JOIN accounts ON accounts.id = tokens.account_id WHERE tokens.hash = ?")
    .bind(await digest(token)).first<Account>();
  return row ?? undefined;
}

export async function dropToken(env: Env, token: string) {
  await env.DB.prepare("DELETE FROM tokens WHERE hash = ?").bind(await digest(token)).run();
}

export const computers = async (env: Env, account: string) =>
  (await env.DB.prepare("SELECT id, label, created FROM tokens WHERE account_id = ? ORDER BY created DESC").bind(account).all<Computer>()).results;

/** Remove one of `account`'s computers: only its own, whatever id is asked for. */
export const dropComputer = (env: Env, account: string, id: string) =>
  env.DB.prepare("DELETE FROM tokens WHERE id = ? AND account_id = ?").bind(id, account).run();

export const entitlements = async (env: Env, account: string) =>
  (await env.DB.prepare("SELECT * FROM entitlements WHERE account_id = ?").bind(account).all<Entitlement>()).results;

/** Record what a seller says now. The same answer twice is the same row: events can repeat and arrive out of order. */
export const record = (env: Env, e: Entitlement) =>
  env.DB.prepare(
    "INSERT INTO entitlements (source, ref, account_id, status, paid_until) VALUES (?, ?, ?, ?, ?) ON CONFLICT(source, ref) DO UPDATE SET account_id = excluded.account_id, status = excluded.status, paid_until = excluded.paid_until",
  ).bind(e.source, e.ref, e.account_id, e.status, e.paid_until).run();
