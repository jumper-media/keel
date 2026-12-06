// Who is signed in on the website: a signed cookie naming the account, and nothing kept on the
// server. `__Host-` keeps it to this exact origin, over HTTPS, on every path.
import { DAY_MS, type Env } from "./env";
import { hmac, same } from "./crypto";
import { cookie } from "./http";

const SESSION = "__Host-oyf";
/** How long a website sign-in lasts. A computer's token is separate and lasts until removed. */
const SESSION_DAYS = 30;

const encode = (value: object) => btoa(JSON.stringify(value)).replaceAll("=", "");
const decode = <T>(text: string): T | undefined => {
  try {
    return JSON.parse(atob(text)) as T;
  } catch {
    return undefined;
  }
};

/** A signed value, `<body>.<hmac>`: anyone can read it, nobody else can make one. */
export async function seal(env: Env, value: object): Promise<string> {
  const body = encode(value);
  return `${body}.${await hmac(env.SESSION_SECRET, body)}`;
}

/** The value `sealed` carries, if this service signed it and it has not run out. */
export async function unseal<T extends { e: number }>(env: Env, sealed: string | undefined): Promise<T | undefined> {
  const [body, signature] = (sealed ?? "").split(".");
  if (!body || !signature || !same(signature, await hmac(env.SESSION_SECRET, body))) return undefined;
  const value = decode<T>(body);
  return value && value.e > Date.now() ? value : undefined;
}

export const cookieFor = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

/** The account signed in on this browser, if one is. */
export async function signedIn(request: Request, env: Env): Promise<string | undefined> {
  const value = await unseal<{ p?: string; a: string; e: number }>(env, cookie(request, SESSION));
  return value?.p === "session" ? value.a : undefined;
}

/** The cookie that signs `account` in. */
export async function signIn(env: Env, account: string): Promise<string> {
  const days = SESSION_DAYS * DAY_MS;
  return cookieFor(SESSION, await seal(env, { p: "session", a: account, e: Date.now() + days }), days / 1000);
}

export const signOut = () => cookieFor(SESSION, "", 0);
