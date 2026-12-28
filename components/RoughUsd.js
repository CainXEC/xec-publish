'use client'

import { useEffect, useState } from 'react'
import { fetchUsdPerXec, roughUsd } from '@/lib/xecUsd'

/**
 * "(less than 1¢)" beside an XEC price on an unlock button. Renders nothing until
 * the price is known, or if it can't be fetched: the button works without it.
 */
export default function RoughUsd({ xec }) {
  const [usdPerXec, setUsdPerXec] = useState(null)
  useEffect(() => {
    let alive = true
    void fetchUsdPerXec().then((usd) => {
      if (alive) setUsdPerXec(usd)
    })
    return () => {
      alive = false
    }
  }, [])

  const label = roughUsd(xec, usdPerXec)
  return label ? (
    <>
      {' '}
      <span className="hr-usd">({label})</span>
    </>
  ) : null
}
