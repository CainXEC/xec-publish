// =============================================================================
//  xecUsd.js — an XEC amount in everyday money.
//
//  Beside a price this is there to be understood at a glance, not to be exact:
//  most prices here are a fraction of a cent, which reads as "less than 1¢"
//  rather than "$0.00045".
// =============================================================================

/**
 * @param {number} xec
 * @param {number|null} usdPerXec null while (or if) the price can't be fetched
 * @returns {string|null} null when there's nothing worth saying
 */
export function roughUsd(xec, usdPerXec) {
  const usd = Number(xec) * Number(usdPerXec)
  if (!Number.isFinite(usd) || usd <= 0) return null
  if (usd < 0.01) return 'less than 1¢'
  if (usd < 0.995) return `about ${Math.round(usd * 100)}¢`
  return `about $${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

let price = null // the page's one lookup, shared by everything that asks

/** Today's price of 1 XEC in dollars, or null. One request per page load. */
export function fetchUsdPerXec() {
  price ??= fetch('/api/xec-price')
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j?.ok && Number.isFinite(j.usd) ? j.usd : null))
    .catch(() => null)
    .then((usd) => {
      if (usd == null) price = null // let the next article try again
      return usd
    })
  return price
}
