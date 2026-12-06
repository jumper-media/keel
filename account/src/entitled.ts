// Whether an account has the 4G plan, from every seller's rows at once: one pure function, so a
// Stripe subscription, an App Store one, or both, can only ever mean one thing.
import type { Entitlement } from "./accounts";

/** On while anything paid for has not run out. Two at once is still one plan. */
export const entitled = (rows: Pick<Entitlement, "paid_until">[], now = Date.now()) => rows.some((row) => row.paid_until > now);

/** The row that says most about the plan: a live one, the one that lasts longest. */
export function standing(rows: Entitlement[], now = Date.now()): Entitlement | undefined {
  const live = rows.filter((row) => row.paid_until > now).sort((a, b) => b.paid_until - a.paid_until);
  return live[0];
}
