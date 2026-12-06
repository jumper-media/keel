// The shapes of an answer, and the checks every route shares: a cookie read, a form read, and
// the same-origin rule that keeps another site from posting to this one with the person's cookie.
import type { Env } from "./env";

export const OK = 200;
export const SEE_OTHER = 303;
export const BAD_REQUEST = 400;
export const UNAUTHORIZED = 401;
export const FORBIDDEN = 403;
export const NOT_FOUND = 404;
export const CONFLICT = 409;
export const TOO_MANY = 429;
export const BAD_GATEWAY = 502;

/** Pages are this service's own and never framed, cached or sniffed. */
const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "content-security-policy": "default-src 'self'; script-src 'none'; object-src 'none'; base-uri 'none'; style-src 'self'; img-src 'self' data: https://github.com https://avatars.githubusercontent.com; form-action 'self' http://127.0.0.1:* https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'",
};

export const page = (html: string, status = OK, cookies: string[] = []) => withCookies(new Response(html, { status, headers: PAGE_HEADERS }), cookies);

export const json = (value: unknown, status = OK) => Response.json(value, { status, headers: { "cache-control": "no-store" } });

export const said = (text: string, status: number) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export function redirect(location: string, cookies: string[] = []): Response {
  return withCookies(new Response(null, { status: SEE_OTHER, headers: { location, "cache-control": "no-store" } }), cookies);
}

function withCookies(response: Response, cookies: string[]): Response {
  for (const cookie of cookies) response.headers.append("set-cookie", cookie);
  return response;
}

/** One cookie's value, or nothing. */
export function cookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return undefined;
}

/** Whether a request that changes something came from this site's own pages. */
export const sameOrigin = (request: Request, env: Env) => request.headers.get("origin") === env.ORIGIN;

/** A posted form's fields. */
export async function form(request: Request): Promise<URLSearchParams> {
  return new URLSearchParams(await request.text().catch(() => ""));
}

/** Text placed in a page: never markup. */
export const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
