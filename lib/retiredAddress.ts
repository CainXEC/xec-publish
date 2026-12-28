// A RETIRED address is a stolen wallet (or a Pocket derived from its words) that
// stays linked to its account so everything it unlocked keeps working, but may no
// longer act for that account. Paid actions belong to whoever PAID, not to who is
// signed in, so without this a thief could post, comment, react or tip under the
// owner's name just by paying from the stolen wallet.
//
// Marked by account_addresses.retired_at (sql/retired_addresses.sql); such rows are
// also kind='pocket', which is what blocks sign-in and address changes.
export class RetiredAddressError extends Error {
  constructor() {
    super("This wallet was retired and can’t act for its account anymore. Pay from your current wallet instead.");
    this.name = "RetiredAddressError";
  }
}
