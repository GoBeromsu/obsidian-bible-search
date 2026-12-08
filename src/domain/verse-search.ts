/** A verse as the full-text index holds it; text is plain, without markup. */
export interface IndexedVerse {
  book: number
  chapter: number
  verse: number
  text: string
}

export interface VerseHit extends IndexedVerse {
  score: number
}

const HANGUL = /[\uac00-\ud7a3]/
const NON_WORD = /[^0-9a-z\uac00-\ud7a3]/g
const LAST_CANONICAL_BOOK = 66

/** Removes bolls.life markup: Strong's numbers, footnote superscripts, any other tag. */
export function stripBollsTags(text: string): string {
  return text
    .replace(/<S>\d+<\/S>/g, '')
    .replace(/<sup>.*?<\/sup>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Spaces and punctuation are dropped so "태초에말씀이" and "태초에 말씀이" search the same. */
export function normalizeForSearch(text: string): string {
  return text.toLowerCase().replace(NON_WORD, '')
}

function bigrams(text: string): Set<string> {
  const grams = new Set<string>()
  if (text.length === 1) grams.add(text)
  for (let i = 0; i < text.length - 1; i++) grams.add(text.slice(i, i + 2))
  return grams
}

/** Two normalized characters is the shortest phrase worth a full-text search. */
export function isTextQuery(query: string): boolean {
  return normalizeForSearch(query).length >= 2
}

/** Korean phrases search the public-domain 개역한글 (bolls KRV); anything else the English version. */
export function indexVersionFor(query: string, englishVersion: string): string {
  if (HANGUL.test(query)) return 'KRV'
  return englishVersion === 'ESV' ? 'ESV' : 'KJV'
}

/** Parses a bolls.life `/static/translations/<code>.json` dump; rows without a usable canonical reference are skipped. */
export function parseTranslationDump(json: unknown): IndexedVerse[] {
  if (!Array.isArray(json)) return []
  const verses: IndexedVerse[] = []
  for (const row of json as Array<Record<string, unknown>>) {
    const { book, chapter, verse, text } = row
    if (typeof book !== 'number' || typeof chapter !== 'number' || typeof verse !== 'number' || typeof text !== 'string') continue
    if (book < 1 || book > LAST_CANONICAL_BOOK) continue
    verses.push({ book, chapter, verse, text: stripBollsTags(text) })
  }
  return verses
}

/** Character-bigram index: typo- and spacing-tolerant, and fast enough to run on every keystroke. */
export class VerseSearchIndex {
  private readonly normalized: string[]
  private readonly postings = new Map<string, number[]>()

  constructor(private readonly verses: IndexedVerse[]) {
    this.normalized = verses.map(v => normalizeForSearch(v.text))
    this.normalized.forEach((text, id) => {
      for (const gram of bigrams(text)) {
        const list = this.postings.get(gram)
        if (list) list.push(id)
        else this.postings.set(gram, [id])
      }
    })
  }

  /** Score = share of the query's bigrams a verse holds, +1 when it holds the whole phrase, so exact hits outrank fuzzy ones. */
  search(query: string, limit = 20, minScore = 0.5): VerseHit[] {
    const needle = normalizeForSearch(query)
    const grams = bigrams(needle)
    if (grams.size === 0) return []
    const counts = new Map<number, number>()
    for (const gram of grams) {
      for (const id of this.postings.get(gram) ?? []) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    const hits: Array<{ id: number; score: number }> = []
    for (const [id, count] of counts) {
      const score = count / grams.size + (this.normalized[id]!.includes(needle) ? 1 : 0)
      if (score >= minScore) hits.push({ id, score })
    }
    hits.sort((a, b) =>
      b.score - a.score
      || this.normalized[a.id]!.length - this.normalized[b.id]!.length
      || a.id - b.id)
    return hits.slice(0, limit).map(({ id, score }) => ({ ...this.verses[id]!, score }))
  }
}
