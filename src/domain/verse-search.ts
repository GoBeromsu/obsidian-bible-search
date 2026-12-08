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

/** What the modal searches; the loader picks the implementation per version. */
export interface VerseSearcher {
  search(query: string, limit?: number): VerseHit[]
}

/** Hangul syllables carry meaning, so KRV uses character bigrams; English letter pairs are too common, so ESV/KJV use words. */
export function buildSearchIndex(code: string, verses: IndexedVerse[]): VerseSearcher {
  return code === 'KRV' ? new VerseSearchIndex(verses) : new WordSearchIndex(verses)
}

/** Character-bigram index: typo- and spacing-tolerant, and fast enough to run on every keystroke. */
export class VerseSearchIndex implements VerseSearcher {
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

const WORD = /[a-z0-9]+/g
const MIN_WEIGHT = 0.3
const MAX_MEMO = 500

/** Lowercase words with markup and punctuation dropped; "LORD’s" and "don't" become "lords" and "dont". */
export function tokenizeWords(text: string): string[] {
  return stripBollsTags(text).toLowerCase().replace(/['’]/g, '').match(WORD) ?? []
}

/** Levenshtein distance, or `max + 1` as soon as it must exceed `max`. */
function boundedLevenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      const d = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost)
      cur.push(d)
      if (d < rowMin) rowMin = d
    }
    if (rowMin > max) return max + 1
    prev = cur
  }
  return prev[b.length]!
}

/**
 * Word-level index for English: idf-weighted word coverage with prefix and typo matching,
 * so word order and missing words don't matter but random letters ("qwerty zxcv") match nothing.
 */
export class WordSearchIndex implements VerseSearcher {
  private readonly tokens: string[][]
  private readonly joined: string[]
  private readonly postings = new Map<string, number[]>()
  private readonly idf = new Map<string, number>()
  private readonly maxIdf: number
  private readonly memo = new Map<string, Map<string, number>>()

  constructor(private readonly verses: IndexedVerse[]) {
    this.tokens = verses.map(v => tokenizeWords(v.text))
    this.joined = this.tokens.map(t => ` ${t.join(' ')} `)
    this.tokens.forEach((words, id) => {
      for (const word of words) {
        const list = this.postings.get(word)
        if (!list) this.postings.set(word, [id])
        else if (list[list.length - 1] !== id) list.push(id)
      }
    })
    const n = verses.length
    let maxIdf = 0
    for (const [word, ids] of this.postings) {
      const idf = Math.log(n / ids.length)
      this.idf.set(word, idf)
      if (idf > maxIdf) maxIdf = idf
    }
    this.maxIdf = maxIdf
  }

  /** Vocabulary words a query word may stand for, with their similarity: exact 1, prefix 0.9, typo 0.8. */
  private variants(word: string): Map<string, number> {
    const cached = this.memo.get(word)
    if (cached) return cached
    const out = new Map<string, number>()
    if (this.postings.has(word)) {
      out.set(word, 1)
    } else if (word.length > 3) {
      const maxDist = word.length <= 6 ? 1 : 2
      for (const candidate of this.postings.keys()) {
        if (candidate.startsWith(word)) out.set(candidate, 0.9)
        else if (boundedLevenshtein(word, candidate, maxDist) <= maxDist) out.set(candidate, 0.8)
      }
    } else if (word.length === 3) {
      for (const candidate of this.postings.keys()) {
        if (candidate.startsWith(word)) out.set(candidate, 0.9)
      }
    }
    if (this.memo.size >= MAX_MEMO) this.memo.clear()
    this.memo.set(word, out)
    return out
  }

  /** An unknown word weighs as much as its closest (most common on ties) variant, or the rarest word if it has none. */
  private weight(variants: Map<string, number>): number {
    let best = -1
    let idf = this.maxIdf
    for (const [word, sim] of variants) {
      const wordIdf = this.idf.get(word)!
      if (sim > best || (sim === best && wordIdf < idf)) {
        best = sim
        idf = wordIdf
      }
    }
    return Math.max(idf, MIN_WEIGHT)
  }

  /** Score = idf-weighted share of query words a verse holds (fuzzily), +1 when it holds them as a phrase. */
  search(query: string, limit = 20, minCoverage = 0.6): VerseHit[] {
    const words = tokenizeWords(query)
    if (words.length === 0) return []
    const covered = new Map<number, number>()
    let total = 0
    for (const word of words) {
      const variants = this.variants(word)
      const weight = this.weight(variants)
      total += weight
      const best = new Map<number, number>()
      for (const [variant, sim] of variants) {
        for (const id of this.postings.get(variant)!) {
          if (sim > (best.get(id) ?? 0)) best.set(id, sim)
        }
      }
      for (const [id, sim] of best) covered.set(id, (covered.get(id) ?? 0) + weight * sim)
    }
    const phrase = ` ${words.join(' ')} `
    const hits: Array<{ id: number; score: number }> = []
    for (const [id, sum] of covered) {
      const coverage = sum / total
      if (coverage >= minCoverage) hits.push({ id, score: coverage + (this.joined[id]!.includes(phrase) ? 1 : 0) })
    }
    hits.sort((a, b) =>
      b.score - a.score
      || this.tokens[a.id]!.length - this.tokens[b.id]!.length
      || a.id - b.id)
    return hits.slice(0, limit).map(({ id, score }) => ({ ...this.verses[id]!, score }))
  }
}
