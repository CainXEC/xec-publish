// =============================================================================
//  mintWalletReady.ts
//  Is it safe to ask someone to pay for a handle right now? Checked before every
//  mint or claim payment request:
//    1. MINT_PAYMENT_ADDRESS is the address of the wallet we mint from, and
//    2. that wallet holds unminted handles on chain.
//  (1) catches a mistyped or half-finished settings change, where the buyer would
//  pay one wallet and we'd try to deliver from another. (2) catches settings that
//  agree with each other but point at an emptied wallet — such as the one stolen on
//  2026-12-27. If we can't tell (Chronik is down), the answer is no: minting needs
//  Chronik anyway, and nobody should pay for something we can't hand over.
// =============================================================================

import { ChronikClient } from "chronik-client";
import { CHRONIK_URLS } from "@/lib/ecash/chronikEndpoints";
import { loadMintWallet } from "@/lib/mintHandleChild";

// A good answer is reused briefly, so a busy mint page doesn't recheck every time.
const READY_FOR_MS = 60_000;
let readyUntil = 0;

const bare = (address: string) => address.trim().toLowerCase().replace(/^ecash:/, "");

async function problem(): Promise<string | null> {
  const address = process.env.MINT_PAYMENT_ADDRESS?.trim();
  const groupTokenId = process.env.GROUP_TOKEN_ID?.trim();
  if (!address) return "MINT_PAYMENT_ADDRESS is not set";
  if (!groupTokenId) return "GROUP_TOKEN_ID is not set";

  let walletAddress: string;
  try {
    walletAddress = loadMintWallet(CHRONIK_URLS, {
      mnemonic: process.env.MINT_WALLET_MNEMONIC,
      skHex: process.env.MINT_WALLET_SK,
    }).address;
  } catch {
    // Not the original message: it could quote part of the secret into the logs.
    return "the mint wallet's words are missing or unreadable";
  }
  if (bare(walletAddress) !== bare(address)) {
    return `the mint wallet's words open ${walletAddress}, but MINT_PAYMENT_ADDRESS is ${address}`;
  }

  const { utxos } = await new ChronikClient(CHRONIK_URLS).address(walletAddress).utxos();
  const holdsHandles = utxos.some(
    (u) => u.token?.tokenId === groupTokenId && !u.token.isMintBaton && u.token.atoms > 0n,
  );
  return holdsHandles ? null : `${walletAddress} holds no unminted handles`;
}

export async function mintWalletReady(): Promise<boolean> {
  if (Date.now() < readyUntil) return true;
  let reason: string | null;
  try {
    reason = await problem();
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e);
  }
  if (reason) {
    console.error("[mintWalletReady] not taking handle payments:", reason);
    return false;
  }
  readyUntil = Date.now() + READY_FOR_MS;
  return true;
}
