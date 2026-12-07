import { readFileSync } from 'node:fs'
import { share } from '../money.js'

const rates = JSON.parse(readFileSync(new URL('../generated/tax-rates.json', import.meta.url), 'utf8'))

/** Tax on an amount for a region. A region with no rate is not taxed. */
export const taxOn = (cents, region) => share(cents, rates[region] ?? 0)
