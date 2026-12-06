// Signing in with GitHub: send the browser to GitHub with a state only this browser holds, and
// on its return trade the code for the GitHub user's id and login. No GitHub token is kept, and
// no scope is asked for beyond the public profile.
import { ASK_MS, type Env } from "./env";
import { random } from "./crypto";
import { forGithub } from "./accounts";
import { cookie, page, redirect, BAD_GATEWAY, BAD_REQUEST } from "./http";
import { cookieFor, seal, signIn, unseal } from "./session";
import { failed } from "./pages";

const STATE = "__Host-oyf-state";
/** How long GitHub's page may take before the round trip is refused. */
const STATE_SECONDS = 600;
const CALLBACK = "/auth/github/callback";

/** Where a sign-in may send the browser back to: this service's own pages, nothing else. */
const returnable = (path: string | null) => (path && /^\/account(\/[a-z]+)?(\?[^#\s]*)?$/.test(path) ? path : "/account");

/** `GET /auth/github?return=/account/…`: off to GitHub. */
export async function start(request: Request, env: Env): Promise<Response> {
  const state = random();
  const back = returnable(new URL(request.url).searchParams.get("return"));
  const kept = await seal(env, { p: "state", s: state, r: back, e: Date.now() + STATE_SECONDS * 1000 });
  const to = new URL("https://github.com/login/oauth/authorize");
  to.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  to.searchParams.set("redirect_uri", env.ORIGIN + CALLBACK);
  to.searchParams.set("state", state);
  to.searchParams.set("allow_signup", "true");
  return redirect(to.toString(), [cookieFor(STATE, kept, STATE_SECONDS)]);
}

/** `GET /auth/github/callback?code&state`: back from GitHub, signed in if the state is this browser's. */
export async function callback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const sealed = await unseal<{ p?: string; s: string; r: string; e: number }>(env, cookie(request, STATE));
  const kept = sealed?.p === "state" ? sealed : undefined;
  const code = url.searchParams.get("code");
  const clear = cookieFor(STATE, "", 0);
  if (!kept || !code || kept.s !== url.searchParams.get("state")) return page(failed("This sign-in expired or came from another tab. Start it again."), BAD_REQUEST, [clear]);
  const who = await githubUser(env, code).catch(() => undefined);
  if (!who) return page(failed("GitHub didn’t confirm who you are. Try again in a minute."), BAD_GATEWAY, [clear]);
  const account = await forGithub(env, who.id, who.login);
  return redirect(env.ORIGIN + kept.r, [clear, await signIn(env, account.id)]);
}

/** The GitHub user a sign-in's code belongs to. */
async function githubUser(env: Env, code: string): Promise<{ id: number; login: string }> {
  const traded = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: env.ORIGIN + CALLBACK }),
    signal: AbortSignal.timeout(ASK_MS),
  });
  const { access_token: token } = (await traded.json()) as { access_token?: string };
  if (!token) throw new Error("no token");
  const user = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "oyafactory.com" },
    signal: AbortSignal.timeout(ASK_MS),
  });
  const { id, login } = (await user.json()) as { id?: number; login?: string };
  if (typeof id !== "number" || typeof login !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new Error("no user");
  return { id, login };
}
