// =============================================================================
//  mintLatePayment.ts
//  What to do with a mint payment that lands AFTER its intent's 15-minute pay
//  window. A paid mint is delivered, never dropped (refund only when delivery is
//  impossible) — so "the window closed" must never strand a payment that cleared.
//
//  Two places used to: the status poll flipped a 'pending' row to 'expired' on
//  its first tick past expires_at, BEFORE looking for the payment, and the
//  reconciler only claimed rows still 'pending'. A buyer who sent at the last
//  second (or whose payment was still finalizing) ended up with an 'expired' row
//  and their money parked at the mint wallet: no NFT, no refund.
//
//  The grace is TAG-ONLY on purpose. Past the window, only the mintId tag in the
//  OP_RETURN ties a tx to THIS intent beyond doubt. An untagged XEC send is matched
//  by sender, so it could just as well belong to a newer intent from the same
//  wallet, and gets no grace.
//
//  POW no longer pays for a handle (retired 2026-12-28, after the theft). Rows from
//  before are still in the table, so they're never matched or claimed: they expire.
//  Pure (no DB, no Chronik) so the rules are testable.
// =============================================================================

type IntentRow = {
  status: string;
  pay_token?: string | null;
  expected_sats?: number | string | null;
};

/** Has this intent's pay window closed? (An unparseable expires_at counts as open,
 *  same as the old `<` check.) */
export function pastPayWindow(expiresAt: string, nowMs: number): boolean {
  return new Date(expiresAt).getTime() < nowMs;
}

/** True for an old intent priced in POW, from before that was retired. */
function isPowIntent(row: { pay_token?: string | null }): boolean {
  return row.pay_token === "pow";
}

/** How the status poll should look for a 'pending' row's payment:
 *   'match'  — inside the window: the normal matcher.
 *   'tagged' — window closed: look ONLY for a tx tagged with this mintId;
 *              expire the row only if there isn't one.
 *   'expire' — an old POW intent: nothing to look for. */
export function pendingPollPlan(row: IntentRow & { expires_at: string }, nowMs: number): "match" | "tagged" | "expire" {
  if (isPowIntent(row)) return "expire";
  return pastPayWindow(row.expires_at, nowMs) ? "tagged" : "match";
}

/** What the reconciler should do with the intent row a FINAL, mintId-tagged
 *  payment points at:
 *   'claim'  — still 'pending': claim + deliver (claimPaidOrRefund).
 *   'reopen' — 'expired' intent (the late payment): flip it back to
 *              'pending' with a conditional update, then claim. claimPaidOrRefund
 *              refunds if the name was taken in the meantime.
 *   'skip'   — no row, underpaid, already paid (pass A), terminal, or an old
 *              POW intent. */
export function taggedPaymentPlan(
  row: IntentRow | null | undefined,
  paidSats: number,
): "claim" | "reopen" | "skip" {
  if (!row || isPowIntent(row)) return "skip";
  if (paidSats < Number(row.expected_sats)) return "skip"; // underpaid
  if (row.status === "pending") return "claim";
  if (row.status === "expired") return "reopen";
  return "skip";
}
