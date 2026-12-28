// Kill switch for the handle marketplace, minting and grandfather claims.
//
// 2026-12-27: the mint wallet's phrase was stolen, so anything paid to
// MINT_PAYMENT_ADDRESS goes to the thief. While true, /marketplace and
// /claim-handle show a paused notice and no new payment request is issued.
// Set false once a new mint wallet holds the group tokens and baton and
// MINT_PAYMENT_ADDRESS / MINT_WALLET_MNEMONIC point at it.
export const MARKETPLACE_OFF = true

export const MARKETPLACE_OFF_MESSAGE =
  'Handle minting, claims and the marketplace are paused. Please do not send any payment for a handle.'
