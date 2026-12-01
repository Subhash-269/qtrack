// Daily quote for the journal: Stoics (Marcus Aurelius, Epictetus, Seneca) and the Bhagavad Gita,
// word for word from public-domain translations (see src/data/quotes.json for each source).
import QUOTES from './data/quotes.json'

export const QUOTE_SOURCES = [{ value: 'mixed', label: 'Stoics + Gita' }, { value: 'stoic', label: 'Stoics' }, { value: 'gita', label: 'Bhagavad Gita' }]

const dayNumber = (ymd) => Math.floor(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 86400000)

// Same quote all day; morning and evening get different ones; "mixed" alternates by day
export function quoteFor(ymd, source = 'mixed', when = 'morning', list = QUOTES) {
  const n = dayNumber(ymd)
  const src = source === 'mixed' ? (n % 2 ? 'gita' : 'stoic') : source
  let pool = list.filter(q => q.source === src && (q.when === when || q.when === 'any'))
  if (!pool.length) pool = list.filter(q => q.source === src)
  if (!pool.length) pool = list
  if (!pool.length) return null
  const k = source === 'mixed' ? Math.floor(n / 2) : n
  return pool[k % pool.length]
}
