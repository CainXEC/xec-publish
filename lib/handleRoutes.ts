// =============================================================================
//  handleRoutes.ts — where "get a handle" links go.
//
//  Two handle pages, two very different audiences — don't mix them up:
//    • /marketplace  — the mint flow (MarketplaceShell → MintHandle). Anyone picks
//                      a new name and pays in XEC. Every "mint a handle"
//                      CTA for an ordinary user belongs here.
//    • /claim-handle — the grandfather claim (ClaimHandle). ONLY for authors who
//                      had a username before handles moved on-chain and hold a
//                      one-time claim code. A new user who lands here has nothing
//                      to enter — it's a dead end for them.
// =============================================================================

/** The one page where a new handle is picked and minted. */
export const MINT_HANDLE_PATH = "/marketplace";

/** Grandfathered-author claim page (needs a one-time claim code). */
export const CLAIM_HANDLE_PATH = "/claim-handle";
