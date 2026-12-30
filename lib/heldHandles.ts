// =============================================================================
//  lib/heldHandles.ts
//  Enumerate which of OUR handle NFTs a wallet address currently holds.
//
//  On-chain ownership is the source of truth. We ask Chronik for the address's
//  live UTXOs, collect the token ids they carry, then intersect that set with
//  the `handles` table — our authoritative registry of handle token ids. The
//  intersection keeps us honest: an address can hold arbitrary NFTs, but only
//  the ones that are proofofwriting handles matter here.
//
//  Used by:
//    • login auto-bind (walletAuth) — pick a default display handle
//    • GET /api/account/handles     — populate the display-handle picker
//    • saveDisplayHandle            — verify the address really holds the token
//
//  BEST-EFFORT: if Chronik is unavailable these return an empty list / false,
//  so callers must treat "no held handles" as "couldn't confirm", never as a
//  reason to CLEAR an existing valid choice.
// =============================================================================

import { unstable_cache, revalidateTag } from "next/cache";
import { adminDb } from "@/lib/db";
import { ChronikClient } from "chronik-client";
import { CHRONIK_URLS } from "@/lib/ecash/chronikEndpoints";
import { chronikBudget } from "@/lib/ecash/chronikBudget";

let _chronik: ChronikClient | null = null;
const chronik = () => (_chronik ??= new ChronikClient(CHRONIK_URLS));

export type HeldHandle = {
  tokenId: string;
  handle: string;
  imageUrl: string | null;
  /** When the handle was minted — newest first is the auto-bind default. */
  createdAt: string | null;
};

/** Both stored forms of an address, so Chronik accepts it with or without the
 *  "ecash:" prefix. Chronik's address() wants the prefixed form. */
function prefixed(address: string): string {
  const a = (address ?? "").trim();
  return a.startsWith("ecash:") ? a : `ecash:${a}`;
}

/** The distinct token ids currently sitting in this address's UTXOs, or null when
 *  Chronik couldn't tell us. [] is a real answer: the wallet holds no tokens. */
async function tokenIdsAtAddress(address: string): Promise<string[] | null> {
  try {
    const res: any = await chronik().address(prefixed(address)).utxos();
    const utxos: any[] | undefined = res?.utxos;
    if (!Array.isArray(utxos)) return null;
    const ids = new Set<string>();
    for (const u of utxos) {
      const id = u?.token?.tokenId;
      if (id) ids.add(String(id));
    }
    return Array.from(ids);
  } catch {
    return null;
  }
}

/** Our handles that this address currently holds, newest mint first.
 *  Display path (profile carousel) — budgeted: a hung Chronik endpoint yields
 *  an empty strip instead of a 30s stall. addressHoldsToken below stays
 *  UNBUDGETED: it authorizes handle binding, and security checks wait. */
// Max token ids per `.in(...)` so the PostgREST request URL stays small. A whale
// wallet can hold 1000+ tokens; a single .in() over all of them builds a URL big
// enough to FAIL (the request errors and returns no rows — the "holds no handles"
// bug on a large holder). Chunk + merge instead. 64-hex ids × 50 ≈ a ~4KB URL.
const HANDLE_IN_CHUNK = 50;

export async function heldHandlesForAddress(address: string): Promise<HeldHandle[]> {
  return (await checkHeldHandles(address)).handles;
}

/** heldHandlesForAddress plus whether the answer can be trusted when it's empty:
 *  `confirmed` is false if Chronik or the registry didn't answer, so "holds none"
 *  and "couldn't check" never look the same to the profile cache below. */
async function checkHeldHandles(
  address: string,
): Promise<{ handles: HeldHandle[]; confirmed: boolean }> {
  const tokenIds = await chronikBudget<string[] | null>(tokenIdsAtAddress(address), 2500, null);
  if (!tokenIds) return { handles: [], confirmed: false };
  if (tokenIds.length === 0) return { handles: [], confirmed: true };

  const supabase = adminDb();
  const chunks: string[][] = [];
  for (let i = 0; i < tokenIds.length; i += HANDLE_IN_CHUNK) {
    chunks.push(tokenIds.slice(i, i + HANDLE_IN_CHUNK));
  }
  let confirmed = true;
  const rows = (
    await Promise.all(
      chunks.map((ids) =>
        supabase
          .from("handles")
          .select("token_id, handle, image_url, created_at")
          .in("token_id", ids)
          .then((r) => {
            if (r.error) confirmed = false;
            return r.data ?? [];
          }),
      ),
    )
  ).flat();

  const handles = rows
    .map((h: any) => ({
      tokenId: h.token_id as string,
      handle: h.handle as string,
      imageUrl: (h.image_url as string) ?? null,
      createdAt: (h.created_at as string) ?? null,
    }))
    // Newest mint first (done in memory now that results are merged from chunks).
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return { handles, confirmed };
}

// How long the profile carousel may serve a cached held-handles enumeration
// before re-checking on-chain. Matches the 5-minute display-holder cache in
// resolveProfile — a cosmetic strip; the AUTHORITATIVE byline binding never
// reads this.
const HELD_HANDLES_DISPLAY_CACHE_S = 300;

/** Cache tag for one wallet's profile handle strip. Prefix- and case-insensitive,
 *  so the mint side (payer_address, "ecash:…") and the profile side (whatever
 *  form resolveProfile hands over) name the same entry. */
export function heldHandlesCacheTag(address: string): string {
  return `held-handles:${(address ?? "").trim().toLowerCase().replace(/^ecash:/, "")}`;
}

/** Drop a wallet's cached handle strip right after a handle lands in it (a mint
 *  delivery), so the new card shows on the very next profile visit instead of
 *  after the 5-minute window. expire:0 = gone now, not stale-while-revalidate.
 *  Best-effort: outside a Next request (scripts, tests) revalidateTag throws,
 *  and the window still covers it — never fail a delivered mint over a cache. */
export function forgetHeldHandlesDisplay(address: string | null | undefined): void {
  if (!address) return;
  try {
    revalidateTag(heldHandlesCacheTag(address), { expire: 0 });
  } catch {
    /* no request store — the 5-minute window still covers it */
  }
}

/** heldHandlesForAddress for the PROFILE CAROUSEL (display only), cached briefly
 *  in the Next Data Cache so the handle strip pops in fast on repeat visits
 *  instead of paying the ~2.5s Chronik enumeration every time — the single
 *  longest streamed boundary left on a profile. Keyed by address.
 *
 *  A check that FAILED is never cached (we throw, and errors aren't cached), so a
 *  Chronik hiccup can't blank a real holder's strip: the cache keeps serving the
 *  last good list and the next visit retries. A CONFIRMED empty wallet is cached,
 *  and must be: a thrown refresh leaves the old entry in place, so treating "holds
 *  none" as a failure kept a wallet's cards on its profile forever once it sold or
 *  sent away its last handle (@null_hypothesis's old wallet, 2026-12-29).
 *
 *  A cached EMPTY list only exists to replace the old one; it is never served.
 *  Those visits check live, so a wallet's first handle shows up straight away.
 *
 *  The authoritative paths — login auto-bind, the display-handle picker, and
 *  addressHoldsToken's binding check — keep calling the UNcached functions, so
 *  a freshly minted/received handle is reflected there immediately. A mint
 *  delivery also drops this cache for the buyer (forgetHeldHandlesDisplay). */
export async function cachedHeldHandlesForDisplay(address: string): Promise<HeldHandle[]> {
  const addr = (address ?? "").trim();
  if (!addr) return [];
  try {
    let checkedNow = false;
    const held = await unstable_cache(
      async () => {
        const { handles, confirmed } = await checkHeldHandles(addr);
        if (handles.length === 0 && !confirmed) throw new Error("held-handles-unavailable");
        checkedNow = true;
        return handles;
      },
      // v2: leaves behind the entries that got stuck before a confirmed-empty
      // wallet could replace them.
      ["held-handles-display-v2", addr],
      { revalidate: HELD_HANDLES_DISPLAY_CACHE_S, tags: [heldHandlesCacheTag(addr)] },
    )();
    if (held.length > 0 || checkedNow) return held;
    return await heldHandlesForAddress(addr);
  } catch {
    return [];
  }
}

/** Does this address currently hold this specific token? Authoritative check
 *  used before we bind a token as an account's display handle, so a crafted
 *  save can't claim a handle the caller doesn't actually own. */
export async function addressHoldsToken(address: string, tokenId: string): Promise<boolean> {
  const tokenIds = await tokenIdsAtAddress(address);
  return tokenIds?.includes(String(tokenId)) ?? false;
}
