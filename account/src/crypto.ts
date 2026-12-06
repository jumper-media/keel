// The few pieces of cryptography the account service needs, on WebCrypto: random tokens, the
// digest a token is stored as, and the HMAC that signs a cookie or proves a Stripe event.

const encoder = new TextEncoder();

export const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** `bytes` random bytes, as hex. */
export const random = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

/** What a token or code is kept as: whoever reads the database cannot use what they read. */
export const digest = async (text: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));

/** HMAC-SHA256 of `data` under `secret`, as hex. */
export async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

/** Whether two strings are equal, taking as long whichever character differs. */
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let differ = 0;
  for (let i = 0; i < a.length; i++) differ |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return differ === 0;
}
