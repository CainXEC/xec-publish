import ClaimHandle from "@/components/ClaimHandle";
import MarketplacePaused from "@/components/MarketplacePaused";
import { MARKETPLACE_OFF } from "@/lib/marketplaceSwitch";
import { getAuthedAccount } from "@/lib/authHelpers";

export const metadata = {
  title: "Claim your handle — proofofwriting",
};

export default async function ClaimHandlePage() {
  if (MARKETPLACE_OFF) return <MarketplacePaused />;
  // Auth only steers the post-claim CTA (profile vs. dashboard/login).
  const acct = await getAuthedAccount();
  return <ClaimHandle signedIn={acct != null} />;
}
