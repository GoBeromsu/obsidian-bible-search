import { requestUrl } from 'obsidian'

import { VerseSearcher, buildSearchIndex, parseTranslationDump } from '../domain/verse-search'
import { FetchFn, resilientFetch } from '../utils/resilient-fetch'

const DUMP_URL = (code: string) => `https://bolls.life/static/translations/${code}.json`

/** One index per version, built on first use and held in memory only; verse text is never written to disk. */
export class VerseSearchLoader {
  private readonly indexes = new Map<string, Promise<VerseSearcher>>()

  constructor(private readonly fetchFn: FetchFn = params => requestUrl(params)) {}

  load(code: string): Promise<VerseSearcher> {
    const existing = this.indexes.get(code)
    if (existing) return existing
    const pending = resilientFetch({
      url: DUMP_URL(code),
      fetchFn: this.fetchFn,
      timeout: 60_000,
      maxRetries: 2,
      validateResponse: r => r.status === 200,
    }).then(r => {
      const verses = parseTranslationDump(r.json)
      if (verses.length === 0) throw new Error(`Empty verse dump for ${code}`)
      return buildSearchIndex(code, verses)
    })
    // A failed download must not stick; the next keystroke retries.
    pending.catch(() => {
      if (this.indexes.get(code) === pending) this.indexes.delete(code)
    })
    this.indexes.set(code, pending)
    return pending
  }

  clear(): void {
    this.indexes.clear()
  }
}
