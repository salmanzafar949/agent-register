// Amounts are integer cents. Rates are basis points: 1% is 100.

/** A share of an amount, rounded half to even. Both arguments are non-negative integers. */
export function share(cents, basisPoints) {
  const n = cents * basisPoints
  const whole = Math.floor(n / 10000)
  const rest = n % 10000
  if (rest > 5000) return whole + 1
  if (rest < 5000) return whole
  return whole % 2 === 0 ? whole : whole + 1
}
