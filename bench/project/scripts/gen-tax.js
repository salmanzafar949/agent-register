import { readFileSync, writeFileSync } from 'node:fs'

export function render() {
  const rows = readFileSync(new URL('../data/tax-rates.csv', import.meta.url), 'utf8').trim().split('\n').slice(1)
  const rates = Object.fromEntries(rows.map((r) => r.split(',')).map(([region, bps]) => [region.trim(), Number(bps)]))
  return JSON.stringify(Object.fromEntries(Object.entries(rates).sort()), null, 2) + '\n'
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  writeFileSync(new URL('../src/generated/tax-rates.json', import.meta.url), render())
}
