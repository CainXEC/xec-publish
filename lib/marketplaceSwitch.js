// Kill switch for the handle marketplace, minting and grandfather claims.
//
// While true, /marketplace and /claim-handle show a paused notice and no new
// payment request is issued. Used 2026-12-27 to 12-28, when the mint wallet's
// words were stolen. Even when false, payments are only requested if the mint
// wallet checks out (lib/mintWalletReady.ts).
export const MARKETPLACE_OFF = false

export const MARKETPLACE_OFF_MESSAGE =
  'Handle minting, claims and the marketplace are paused. Please do not send any payment for a handle.'
