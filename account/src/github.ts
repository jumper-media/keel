// Signing in with GitHub, through Oya's Supabase project (the one oyabrowser.com uses), so one
// GitHub sign-in works on both sites. The PKCE flow: the browser is sent to Supabase with a
// challenge, Supabase sends it on to GitHub and back here with a code, and only this browser
// holds the verifier that turns the code into a session — so a code carried to anyone else's
// browser signs nobody in. The return address must match the project's redirect allowlist
// exactly; Supabase sends anything else to its Site URL, which is not this site.
import { ASK_MS, type Env } from "./env";
import { random } from "./crypto";
import { forGithub } from "./accounts";
import { cookie, page, redirect, BAD_GATEWAY, BAD_REQUEST } from "./http";
import { cookieFor, seal, signIn, unseal } from "./session";
import { failed } from "./pages";

const STATE = "__Host-oyf-state";
/** How long GitHub's page may take before the round trip is refused. */
const STATE_SECONDS = 600;
/** On the project's redirect allowlist, exactly as written there. */
export const CALLBACK = "/auth/github/callback";

/** Where a sign-in may send the browser back to: this service's own pages, nothing else. */
const returnable = (path: string | null) => (path && /^\/account(\/[a-z]+)?(\?[^#\s]*)?$/.test(path) ? path : "/account");

const base64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
/** PKCE's S256 challenge for `verifier`. */
export const challengeOf = async (verifier: string) => base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));

/** `GET /auth/github?return=/account/…`: off to GitHub, by way of Supabase. */
export async function start(request: Request, env: Env): Promise<Response> {
  const verifier = random(48);
  const back = returnable(new URL(request.url).searchParams.get("return"));
  const kept = await seal(env, { p: "state", v: verifier, r: back, e: Date.now() + STATE_SECONDS * 1000 });
  const to = new URL(`${env.SUPABASE_URL}/auth/v1/authorize`);
  to.searchParams.set("provider", "github");
  to.searchParams.set("redirect_to", env.ORIGIN + CALLBACK);
  to.searchParams.set("code_challenge", await challengeOf(verifier));
  to.searchParams.set("code_challenge_method", "s256");
  return redirect(to.toString(), [cookieFor(STATE, kept, STATE_SECONDS)]);
}

/** `GET /auth/github/callback?code`: back from Supabase, signed in if this browser started it. */
export async function callback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const sealed = await unseal<{ p?: string; v: string; r: string; e: number }>(env, cookie(request, STATE));
  const kept = sealed?.p === "state" ? sealed : undefined;
  const code = url.searchParams.get("code");
  const clear = cookieFor(STATE, "", 0);
  if (!kept || !code) return page(failed("This sign-in expired or came from another tab. Start it again."), BAD_REQUEST, [clear]);
  const who = await githubUser(env, code, kept.v).catch(() => undefined);
  if (!who) return page(failed("GitHub didn’t confirm who you are. Try again in a minute."), BAD_GATEWAY, [clear]);
  const account = await forGithub(env, who.id, who.login);
  return redirect(env.ORIGIN + kept.r, [clear, await signIn(env, account.id)]);
}

interface Identity {
  provider?: string;
  id?: string;
  identity_data?: { provider_id?: string; sub?: string; user_name?: string; preferred_username?: string };
}

/** The GitHub user a sign-in's code belongs to, from Supabase's answer for this browser's verifier. */
async function githubUser(env: Env, code: string, verifier: string): Promise<{ id: number; login: string }> {
  const answer = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=pkce`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, "content-type": "application/json" },
    body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
    signal: AbortSignal.timeout(ASK_MS),
  });
  if (!answer.ok) throw new Error("refused");
  const { user } = (await answer.json()) as { user?: { identities?: Identity[] } };
  const github = user?.identities?.find((identity) => identity.provider === "github");
  const data = github?.identity_data ?? {};
  const id = Number(data.provider_id ?? data.sub ?? github?.id);
  const login = data.user_name ?? data.preferred_username ?? "";
  if (!Number.isSafeInteger(id) || id <= 0 || !/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new Error("no GitHub identity");
  return { id, login };
}
