// =============================================================================
//  resolveProfile.ts
//  Turn a single URL identifier (the thing after "@") into an author + display
//  identity, for the unified /@<identifier> profile page.
//
//  The identifier is EITHER:
//    • a handle   ("simon")                 -> resolve via the NFT + account
//    • an eCash address ("qq703j…")         -> resolve via account or author
//
//  Resolution chain (handle) — driven by ON-CHAIN OWNERSHIP, not by any login:
//    handles.handle_skeleton
//      -> handles.token_id (+ handle, image_url)
//      -> current on-chain holder of that NFT   (Chronik)
//      -> that holder's author, if any          (account.author_id, else
//         authors.xec_address)                  -> their posts
//  A handle ALWAYS resolves once minted: a holder with no articles — or no
//  proofofwriting account at all, e.g. a fresh paid mint that never logged in —
//  still gets a profile showing just the handle and its card. The display byline
//  is the handle from the URL.
//
//  Resolution chain (address):
//    account_addresses.address -> accounts.author_id -> authors row
//    (fallback) authors.xec_address -> authors row
//  with the display byline = the account's current display_handle if it has one,
//  else the raw address.
//
//  Chronik holder lookup is authoritative for the handle path but BEST-EFFORT:
//  if Chronik is unavailable we fall back to the account currently bound to the
//  token (accounts.active_handle_token_id) so profiles still resolve during an
//  outage.
// =============================================================================

import { cache } from "react";
import { unstable_cache } from "next/cache";
import { after } from "next/server";
import { adminDb } from "@/lib/db";
import { avatarRef } from "@/lib/avatarRef";
import { skeleton, displayHandle } from "@/lib/handleSkeleton";
import { ChronikClient } from "chronik-client";
import { encodeCashAddress, decodeCashAddress } from "ecashaddrjs";
import { CHRONIK_URLS } from "@/lib/ecash/chronikEndpoints";
import { chronikBudget } from "@/lib/ecash/chronikBudget";

// Display-path budget: a hung Chronik endpoint must not hold a profile page
// hostage — past this deadline the caller falls back to the cached binding,
// exactly as it already does when Chronik errors outright. A HEALTHY
// tokenId().utxos() answer measures ~1.3s, and chronik-client fails over
// across 4 endpoints sequentially — 1500ms left no headroom and turned slow
// answers into "empty profile" misses, so the deadline sits at 3s.
const HOLDER_BUDGET_MS = 3000;

let _chronik: ChronikClient | null = null;
const chronik = () => (_chronik ??= new ChronikClient(CHRONIK_URLS));

// How stale the cached holder check may be before we re-verify on-chain.
const HOLDER_TTL_MS = 5 * 60_000;

export type Author = {
  id: string;
  username: string | null;
  bio: string | null;
  xec_address: string | null;
  /** AI-operated account (authors.is_ai) — surfaces the [AI] byline label. */
  is_ai: boolean | null;
};

export type ResolvedProfile = {
  kind: "handle" | "address";
  /** The author whose posts to show, or null for a handle held by someone with
   *  no articles / no proofofwriting account (a handle-only profile). */
  author: Author | null;
  /** The current handle to show as the byline, or null if the account holds none. */
  displayHandle: string | null;
  /** The account's chosen handle color (one of the 5 theme swatches), or null to
   *  use the default neon byline. Only meaningful when a handle is displayed. */
  handleColor: string | null;
  /** The account's profile picture (lib/avatarRef), or null. Set only
   *  when `identity` is a live "@handle" — pictures are for handle owners. */
  avatar: string | null;
  /** What to render as the identity: "@handle" if held, else the raw address. */
  identity: string;
  tokenId: string | null;
  /** The account's current primary address. With no account: the on-chain holder
   *  (handle path) or the address itself (address path). */
  holderAddress: string | null;
  /** The proofofwriting account id for this profile, when one exists — the same
   *  value the page would otherwise re-derive from holderAddress via
   *  accountIdForAddress. Resolved here for free (every account path already
   *  looked it up), so the page can skip that extra sequential DB round trip.
   *  Null for a handle-only mint / legacy author with no account. */
  accountId: string | null;
  /** Public URL of the handle's NFT card, when known (handle path). */
  cardImageUrl: string | null;
};

// ---------------------------------------------------------------------------
//  identifier classification
// ---------------------------------------------------------------------------

/** If `raw` is a valid eCash address (with or without the ecash: prefix),
 *  return it normalized as a bare (prefixless), lowercase address; else null.
 *
 *  Note: we do NOT re-encode. In this ecashaddrjs version decodeCashAddress
 *  returns `hash` as a hex string while encodeCashAddress expects bytes, so a
 *  round-trip throws. decodeCashAddress succeeding is a sufficient validity
 *  check on its own; we then just lowercase and strip the prefix. */
export function normalizeAddress(raw: string): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  const candidate = trimmed.includes(":") ? trimmed : `ecash:${trimmed}`;
  try {
    const decoded = decodeCashAddress(candidate) as any;
    if (!decoded || decoded.prefix !== "ecash") return null;
    const lower = candidate.toLowerCase();
    return lower.startsWith("ecash:") ? lower.slice("ecash:".length) : lower;
  } catch {
    return null;
  }
}

/** Both stored forms of an address, so DB lookups match regardless of whether
 *  the column keeps the "ecash:" prefix. */
function addressForms(bare: string): string[] {
  return [bare, `ecash:${bare}`];
}

// ---------------------------------------------------------------------------
//  small DB helpers
// ---------------------------------------------------------------------------

async function authorById(id: string): Promise<Author | null> {
  const supabase = adminDb();
  const { data } = await supabase
    .from("authors")
    .select("id, username, bio, xec_address, is_ai")
    .eq("id", id)
    .maybeSingle();
  return (data as Author) ?? null;
}

/** A PostgREST to-one embed arrives as an object or a 1-element array depending
 *  on how the relationship was detected — accept both. */
function embedOne<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? ((v[0] as T) ?? null) : ((v as T) ?? null);
}

/** The primary address out of an embedded account_addresses list, if present. */
function embeddedPrimaryAddress(v: unknown): string | null {
  const rows = Array.isArray(v)
    ? (v as { address?: unknown; is_primary?: unknown }[])
    : [];
  const primary = rows.find((r) => r?.is_primary === true);
  return typeof primary?.address === "string" ? primary.address : null;
}

/** The address an account's profile shows: its CURRENT primary, whichever linked
 *  address led here. An old wallet stays linked after an address change (and may
 *  have been stolen), and the cached on-chain holder can lag a handle move, so
 *  the address in the URL or the cache is never presented as the account's own. */
function profileAddress(accountAddresses: unknown, reachedVia: string): string {
  const primary = embeddedPrimaryAddress(accountAddresses);
  return (primary && normalizeAddress(primary)) || reachedVia;
}

// Every account fetch below embeds the same two relations so resolution stays
// a single round trip: the linked addresses (for the primary wallet) and the
// author row (for the posts/bio). supabase-js can't type-infer a non-literal
// select string, so results are cast to AccountEmbedRow at the data boundary.
const ACCOUNT_EMBED_COLUMNS =
  "id, author_id, display_handle, handle_color, avatar_hash, avatar_shape, active_handle_token_id, display_handle_checked_at, " +
  "account_addresses(address, is_primary), authors(id, username, bio, xec_address, is_ai)";

type AccountEmbedRow = {
  id: string;
  author_id: string | null;
  display_handle: string | null;
  handle_color: string | null;
  avatar_hash: string | null;
  avatar_shape: string | null;
  active_handle_token_id: string | null;
  display_handle_checked_at: string | null;
  account_addresses: { address: string; is_primary: boolean }[] | null;
  authors: Author | Author[] | null;
};

type AccountEmbedLink = {
  account_id: string;
  accounts: AccountEmbedRow | AccountEmbedRow[] | null;
};

/** The author to attribute to a wallet address: a linked account's author, or a
 *  legacy author whose xec_address is this wallet. Null if neither — a wallet can
 *  hold a handle without ever having written a post or created an account. */
async function authorForAddress(addressRaw: string): Promise<Author | null> {
  const bare = normalizeAddress(addressRaw);
  if (!bare) return null;
  const supabase = adminDb();
  const forms = addressForms(bare);

  // 1) via a linked account -> its author
  const { data: links } = await supabase
    .from("account_addresses")
    .select("account_id")
    .in("address", forms)
    .limit(1);
  const accountId = links?.[0]?.account_id;
  if (accountId) {
    const { data: account } = await supabase
      .from("accounts")
      .select("author_id")
      .eq("id", accountId)
      .maybeSingle();
    if (account?.author_id) {
      const a = await authorById(account.author_id);
      if (a) return a;
    }
  }

  // 2) fallback: legacy author whose wallet this is
  const { data: authors } = await supabase
    .from("authors")
    .select("id, username, bio, xec_address, is_ai")
    .in("xec_address", forms)
    .limit(1);
  return (authors?.[0] as Author) ?? null;
}

/** The handle color chosen by the account at a wallet address, if any. Rides the
 *  same account_addresses -> accounts lookup as authorForAddress; null when the
 *  address has no account or the account hasn't picked a color. */
async function accountColorForAddress(addressRaw: string): Promise<string | null> {
  const bare = normalizeAddress(addressRaw);
  if (!bare) return null;
  const supabase = adminDb();
  const forms = addressForms(bare);
  const { data: links } = await supabase
    .from("account_addresses")
    .select("account_id")
    .in("address", forms)
    .limit(1);
  const accountId = links?.[0]?.account_id;
  if (!accountId) return null;
  const { data: account } = await supabase
    .from("accounts")
    .select("handle_color")
    .eq("id", accountId)
    .maybeSingle();
  return (account as { handle_color?: string | null } | null)?.handle_color ?? null;
}

// ---------------------------------------------------------------------------
//  Chronik: current holder of an NFT1-child token (supply 1 -> one UTXO)
//  BEST-EFFORT. Verify the tokenId(...).utxos() shape against the installed
//  chronik-client version before relying on this for correctness.
// ---------------------------------------------------------------------------

function scriptToAddress(outputScriptHex: string): string | null {
  const s = String(outputScriptHex).toLowerCase();
  if (s.startsWith("76a914") && s.endsWith("88ac") && s.length === 50) {
    return encodeCashAddress("ecash", "p2pkh", s.slice(6, 46));
  }
  if (s.startsWith("a914") && s.endsWith("87") && s.length === 46) {
    return encodeCashAddress("ecash", "p2sh", s.slice(4, 44));
  }
  return null;
}

export async function currentTokenHolder(tokenId: string): Promise<string | null> {
  try {
    const res: any = await chronikBudget(
      chronik().tokenId(tokenId).utxos(),
      HOLDER_BUDGET_MS,
      null,
    );
    if (!res) return null; // budget elapsed or Chronik down -> cached fallback
    const utxos: any[] = res?.utxos ?? [];
    // An NFT1 child has supply 1: exactly one live UTXO carries it.
    for (const u of utxos) {
      const script = u?.script ?? u?.outputScript;
      if (!script) continue;
      const addr = scriptToAddress(script);
      if (addr) return addr; // PREFIXED "ecash:..." form (encodeCashAddress output)
    }
    return null;
  } catch {
    return null; // Chronik down or shape mismatch -> caller falls back to cache
  }
}

// Slow-path DISPLAY cache. For a handle NOBODY currently displays (a fresh mint
// with no bound account), resolving the byline blocks on a ~1.5s Chronik holder
// lookup — and repeats it for every visitor. That holder rarely changes and here
// only drives what name to show, so cache it briefly in the Next Data Cache,
// keyed by token id. Authoritative move-detection (reverifyHandleBinding /
// freshDisplayHandle) keeps calling currentTokenHolder UNcached, so a handle
// that changes wallets is still caught where correctness matters; the only thing
// that can lag by up to this window is a handle-only profile's display byline —
// the same 5-minute staleness the account paths already accept via HOLDER_TTL_MS.
const HOLDER_DISPLAY_CACHE_S = 300;
const cachedTokenHolderForDisplay = async (tokenId: string): Promise<string | null> => {
  try {
    return await unstable_cache(
      async () => {
        const holder = await currentTokenHolder(tokenId);
        // A miss here is an OUTAGE (budget elapsed / Chronik down), not an
        // answer — and unstable_cache stores whatever resolves. Caching the
        // null served an EMPTY handle-only profile for 5 straight minutes for
        // a handle whose holder was fine. Throw instead: errors are not
        // cached, so the next visit retries on-chain.
        if (!holder) throw new Error("holder-unavailable");
        return holder;
      },
      ["token-holder-display", tokenId],
      { revalidate: HOLDER_DISPLAY_CACHE_S },
    )();
  } catch {
    return null;
  }
};

/** The handle to display for `account`, WITHOUT ever blocking the response:
 *  serve the cached display_handle now, and when the last on-chain check is
 *  older than HOLDER_TTL_MS schedule the same re-verification the fast path
 *  uses via after(). The byline can lag a handle sale by at most the TTL —
 *  the exact staleness the fast path already accepts. (Replaces the old
 *  freshDisplayHandle, which held profile/address resolution hostage to a
 *  live Chronik lookup whenever the cache was stale.) */
function displayHandleWithReverify(
  account: {
    id: string;
    display_handle: string | null;
    active_handle_token_id: string | null;
    display_handle_checked_at: string | null;
  },
  primaryAddress: string | null,
): string | null {
  if (!account.active_handle_token_id) return null;
  scheduleHandleReverifyIfStale(account, primaryAddress);
  return account.display_handle;
}

/** True when the cached on-chain holder check is older than the TTL (or never
 *  ran) — i.e. it's time to re-verify who actually holds the handle. Pure so it
 *  can be reasoned about / tested without Chronik. */
export function handleCheckIsStale(checkedAtIso: string | null | undefined): boolean {
  const lastChecked = checkedAtIso ? Date.parse(checkedAtIso) : 0;
  return Date.now() - lastChecked >= HOLDER_TTL_MS;
}

/** Fire the same out-of-band handle re-verification the profile page uses, from
 *  ANY surface that renders a byline — the owner's session (/api/me,
 *  getAuthedAccount) and the live feed/comment byline resolvers. This is what
 *  makes a SOLD handle revert everywhere: whoever loads a page first schedules
 *  the check, `reverifyHandleBinding` clears `display_handle` when the token has
 *  moved wallets, and every byline (all read that one column) then falls back to
 *  the address. TTL-gated so a hot page can't re-check the same account more than
 *  once per HOLDER_TTL_MS; non-blocking via after(); a no-op when the account
 *  displays no handle. `after()` needs a request scope, so it's guarded — outside
 *  one (a test, a cached render) we skip and let a real request catch it. */
export function scheduleHandleReverifyIfStale(
  account: {
    id: string;
    active_handle_token_id: string | null;
    display_handle_checked_at: string | null;
  },
  primaryAddress: string | null,
): boolean {
  const tokenId = account.active_handle_token_id;
  if (!tokenId) return false;
  if (!handleCheckIsStale(account.display_handle_checked_at)) return false;
  try {
    after(() => reverifyHandleBinding(account.id, tokenId, primaryAddress));
    return true;
  } catch {
    /* no request scope (test / cached render) — a real request re-verifies */
    return false;
  }
}

// ---------------------------------------------------------------------------
//  resolution paths
// ---------------------------------------------------------------------------

/** Background re-verification of a handle -> account binding, scheduled with
 *  after() so it never blocks the response. Same writes freshDisplayHandle
 *  makes: bump display_handle_checked_at when the account still holds the
 *  token, clear the binding when the handle has moved wallets. Never throws. */
export async function reverifyHandleBinding(
  accountId: string,
  tokenId: string,
  primaryAddress: string | null,
): Promise<void> {
  try {
    const holder = await currentTokenHolder(tokenId);
    if (!holder || !primaryAddress) return; // couldn't verify -> keep cache, don't churn

    // Same normalized comparison as freshDisplayHandle — a format mismatch
    // must read as "couldn't verify", never as "the handle moved wallets".
    const holderBare = normalizeAddress(holder);
    const primaryBare = normalizeAddress(primaryAddress);
    if (!holderBare || !primaryBare) return;

    const supabase = adminDb();
    const now = new Date().toISOString();
    if (holderBare === primaryBare) {
      await supabase
        .from("accounts")
        .update({ display_handle_checked_at: now })
        .eq("id", accountId);
    } else {
      // handle has moved wallets -> this account no longer displays it
      await supabase
        .from("accounts")
        .update({ active_handle_token_id: null, display_handle: null, display_handle_checked_at: now })
        .eq("id", accountId);
    }
  } catch {
    /* best-effort: the next fresh resolution re-verifies */
  }
}

async function resolveHandle(handleRaw: string): Promise<ResolvedProfile | null> {
  const supabase = adminDb();
  const sk = skeleton(handleRaw);

  // Normally a skeleton maps to exactly one handle. The grandfathered
  // @indonesia / @Indonesia pair is the one exception (shared skeleton), so we
  // fetch all matches and disambiguate by exact spelling: /@indonesia and
  // /@Indonesia each resolve to their own row; any other casing falls back to
  // a case-insensitive match, then to the first row.
  const disp = displayHandle(handleRaw);
  const { data: rows } = await supabase
    .from("handles")
    .select("token_id, handle, image_url")
    .eq("handle_skeleton", sk)
    .limit(5);
  const matches = rows ?? [];
  const h =
    matches.length <= 1
      ? matches[0]
      : matches.find((r) => r.handle === disp) ??
        matches.find((r) => r.handle?.toLowerCase() === disp.toLowerCase()) ??
        matches[0];
  if (!h?.token_id) return null;

  // FAST PATH: the account currently bound to this token (set at login / mint).
  // Serving it accepts the same 5-minute staleness the address path already
  // accepts — the on-chain holder remains the source of truth, we just verify
  // it out-of-band instead of on every request. ONE round trip: the account
  // arrives with its addresses and author row embedded.
  const { data: boundRaw } = await supabase
    .from("accounts")
    .select(ACCOUNT_EMBED_COLUMNS)
    .eq("active_handle_token_id", h.token_id)
    .maybeSingle();
  const bound = (boundRaw ?? null) as AccountEmbedRow | null;

  if (bound?.id) {
    const primaryAddress = embeddedPrimaryAddress(bound.account_addresses);
    const author = embedOne(bound.authors);

    // Serve the cached binding NOW; re-verify on-chain after the response when
    // the last check has aged past the TTL (bound.active_handle_token_id is
    // h.token_id — that's how this row was found).
    scheduleHandleReverifyIfStale(bound, primaryAddress);

    return {
      kind: "handle",
      author,
      displayHandle: h.handle,
      handleColor: bound.handle_color ?? null,
      avatar: avatarRef(bound),
      identity: `@${h.handle}`,
      tokenId: h.token_id,
      holderAddress: primaryAddress ? normalizeAddress(primaryAddress) : null,
      accountId: bound.id,
      cardImageUrl: (h as { image_url?: string | null }).image_url ?? null,
    };
  }

  // SLOW PATH: no account currently DISPLAYS this handle (its token is not any
  // account's active_handle_token_id). The on-chain holder is the source of
  // truth. Only here does the request touch Chronik — cached briefly (see
  // cachedTokenHolderForDisplay) so a handle-only profile isn't a ~1.5s block
  // on every visit.
  const holder = await cachedTokenHolderForDisplay(h.token_id); // "ecash:q…" | null (Chronik down)

  // If the holder has an account, the profile is that PERSON — show their live
  // display identity (their active handle, or their address), NOT this URL
  // handle. Otherwise a mint card for someone's SECOND handle would relabel them:
  // e.g. @alice mints @bob, and clicking the @bob card would mislabel her profile
  // "@bob" even though she presents as @alice. (@bob still appears in her handle
  // carousel; the byline is who she is.) This mirrors the address path and the
  // locked "byline = account's live display identity" rule.
  const bare = holder ? normalizeAddress(holder) : null;
  if (bare) {
    // ONE round trip: the address link with the whole account (addresses +
    // author) embedded behind it.
    const { data: links } = await supabase
      .from("account_addresses")
      .select(`account_id, accounts(${ACCOUNT_EMBED_COLUMNS})`)
      .in("address", addressForms(bare))
      .limit(1);
    const linkRows = (links ?? []) as unknown as AccountEmbedLink[];
    const account = embedOne(linkRows[0]?.accounts);
    if (account?.id) {
      // The holder's CURRENT display handle (cached; re-verified on-chain
      // after the response), or null if they don't present a handle -> fall
      // back to their address.
      const liveDisplay = displayHandleWithReverify(
        account,
        embeddedPrimaryAddress(account.account_addresses),
      );
      const author = embedOne(account.authors);
      const address = profileAddress(account.account_addresses, bare);
      return {
        kind: "handle",
        author,
        displayHandle: h.handle, // the clicked handle's card = instant carousel fallback
        handleColor: account.handle_color ?? null,
        avatar: liveDisplay ? avatarRef(account) : null,
        identity: liveDisplay ? `@${liveDisplay}` : address,
        tokenId: h.token_id,
        holderAddress: address,
        accountId: account.id,
        cardImageUrl: (h as { image_url?: string | null }).image_url ?? null,
      };
    }
  }

  // No account for the holder (a fresh paid mint that never logged in), or
  // Chronik is down: a handle-only profile whose byline IS the URL handle. The
  // author and handle-color lookups are independent -> run them together.
  const [author, handleColor] = await Promise.all([
    holder ? authorForAddress(holder) : Promise.resolve(null),
    holder ? accountColorForAddress(holder) : Promise.resolve(null),
  ]);
  return {
    kind: "handle",
    author,
    displayHandle: h.handle,
    handleColor,
    avatar: null, // no account displays this handle
    identity: `@${h.handle}`,
    tokenId: h.token_id,
    holderAddress: bare,
    // A holder with no proofofwriting account (a fresh mint), or Chronik down.
    accountId: null,
    cardImageUrl: (h as { image_url?: string | null }).image_url ?? null,
  };
}

async function resolveAddress(addressRaw: string): Promise<ResolvedProfile | null> {
  const address = normalizeAddress(addressRaw);
  if (!address) return null;

  const supabase = adminDb();
  const forms = addressForms(address);

  // 1) via account_addresses -> account -> author, ONE round trip (the account
  //    arrives embedded with its addresses and author row).
  const { data: links } = await supabase
    .from("account_addresses")
    .select(`account_id, accounts(${ACCOUNT_EMBED_COLUMNS})`)
    .in("address", forms)
    .limit(1);
  const linkRows = (links ?? []) as unknown as AccountEmbedLink[];
  const account = embedOne(linkRows[0]?.accounts);

  if (account?.author_id) {
    const author = embedOne(account.authors);
    // Cached display handle; on-chain re-verify happens after the response.
    const displayHandle = displayHandleWithReverify(
      account,
      embeddedPrimaryAddress(account.account_addresses),
    );
    if (author) {
      const current = profileAddress(account.account_addresses, address);
      return {
        kind: "address",
        author,
        displayHandle,
        handleColor: account.handle_color ?? null,
        avatar: displayHandle ? avatarRef(account) : null,
        identity: displayHandle ? `@${displayHandle}` : current,
        tokenId: account.active_handle_token_id ?? null,
        holderAddress: current,
        accountId: account.id,
        cardImageUrl: null,
      };
    }
  }

  // 2) fallback: authors.xec_address directly (author who never got an account row)
  const { data: authors } = await supabase
    .from("authors")
    .select("id, username, bio, xec_address, is_ai")
    .in("xec_address", forms)
    .limit(1);
  const author = authors?.[0];

  if (author) {
    return {
      kind: "address",
      author: author as Author,
      displayHandle: null,
      handleColor: null,
      avatar: null,
      identity: address,
      tokenId: null,
      holderAddress: address,
      // Legacy author matched by xec_address with no account row.
      accountId: null,
      cardImageUrl: null,
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
//  public entry point
// ---------------------------------------------------------------------------

/** Resolve the /@<identifier> segment to a profile, or null if nothing matches.
 *  Tries the address interpretation first (unambiguous, 42-char base32), then
 *  falls back to treating it as a handle.
 *
 *  Wrapped in React cache() for request-level dedupe: generateMetadata and the
 *  page component share ONE resolution per request instead of running the whole
 *  chain (Chronik included) twice. cache() is per-request — no cross-request
 *  staleness is introduced. */
export const resolveProfileByIdentifier = cache(
  async (identifierRaw: string): Promise<ResolvedProfile | null> => {
    const id = (identifierRaw ?? "").trim();
    if (!id) return null;

    // An eCash address can't collide with a handle (handles are ≤15 chars; a bare
    // address is 42 base32 chars), so classifying by "is it a valid address" is safe.
    if (normalizeAddress(id)) {
      return resolveAddress(id);
    }
    return resolveHandle(id);
  },
);
