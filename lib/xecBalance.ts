// =============================================================================
//  xecBalance.ts
//  Spendable XEC balance for an address, read from Chronik UTXOs. Excludes token
//  (NFT/SLP) dust outputs so the number matches what a wallet like Cashtab shows.
//  Never throws: a failed read is null ("unknown"), which is not the same as 0.
// =============================================================================

import { ChronikClient } from "chronik-client";
import { CHRONIK_URLS } from "@/lib/ecash/chronikEndpoints";

let _chronik: ChronikClient | null = null;
const chronik = () => (_chronik ??= new ChronikClient(CHRONIK_URLS));

/** Chronik's address() wants the "ecash:"-prefixed form. */
function prefixed(address: string): string {
  const a = (address ?? "").trim();
  return a.startsWith("ecash:") ? a : `ecash:${a}`;
}

/**
 * Waits before re-reading, for a live on-screen balance. A laptop waking up makes
 * its first read before Wi-Fi is back.
 */
export const LIVE_BALANCE_RETRIES_MS = [2000, 5000];

/**
 * Total spendable XEC balance (in sats) for an address, or null when it couldn't
 * be read. A caller showing a balance should keep the last one it had on null:
 * treating it as 0 makes the number drop to zero and climb back.
 */
export async function getXecBalanceSats(
  address: string,
  { retriesMs = [] }: { retriesMs?: number[] } = {},
): Promise<number | null> {
  if (!address) return 0;
  let sats = await readXecBalanceSats(address);
  for (const ms of retriesMs) {
    if (sats != null) break;
    await new Promise((resolve) => setTimeout(resolve, ms));
    sats = await readXecBalanceSats(address);
  }
  return sats;
}

async function readXecBalanceSats(address: string): Promise<number | null> {
  try {
    const res: any = await chronik().address(prefixed(address)).utxos();
    const utxos: any[] = res?.utxos ?? [];
    let sats = 0;
    for (const u of utxos) {
      if (u?.token) continue; // token dust (546 sats) — not spendable XEC
      const v = Number(u?.sats ?? u?.value ?? 0);
      if (Number.isFinite(v)) sats += v;
    }
    return sats;
  } catch {
    return null;
  }
}
