import { App, SuggestModal, Editor } from 'obsidian'
import { BibleSuggestion } from './bible-suggestion'
import {
  autoAdvanceChapter,
  buildChapterSuggestions,
  buildHitSuggestions,
  buildRangeSuggestion,
  buildVerseSuggestions,
  loadFailedText,
  loadingText,
  matchBooks,
  noBookText,
  noVerseMatchText,
  outOfRangeText,
  renderBibleSuggestion,
  verseIndexFailedText,
  verseIndexLoadingText,
} from './bible-search-suggestions'
import { parseModalInput } from './parse-modal-input'
import { buildParsedReference, getInputValueForSuggestion } from './bible-search-selection'
import { formatVerses, ExtraVerses } from '../utils/formatter'
import { fetchChapterVerses } from './fetch-chapter-verses'
import { VerseCache } from '../domain/verse-cache'
import { indexVersionFor, isTextQuery } from '../domain/verse-search'
import { VerseSearchLoader } from './verse-search-loader'
import { ParsedReference, VerseData } from '../types/index'
import { BibleSearchSettings } from '../domain/settings'
import { detectRequiredFetches } from '../utils/resolve-template'
import { FetchTimeoutError } from '../utils/resilient-fetch'
import { PluginNotices } from './plugin-notices'
import { VERSION_SOURCES, appendSourceLine, sourceCredit } from '../domain/attribution'

const PLACEHOLDER = {
  book: 'Type a book or words (e.g. 요 3:16, 태초에 말씀이)',
  chapter: 'Select chapter (e.g. 3)',
  verse: 'Select verse or type range (e.g. 16, 1-3)',
} as const

export class BibleSearchModal extends SuggestModal<BibleSuggestion> {
  private editor: Editor
  private settings: BibleSearchSettings
  private cache: VerseCache
  private notices: PluginNotices
  private chapterCache: { key: string; verses: VerseData[] } | null = null
  private renderCount = 0
  private lastQuery = ''
  private readonly defaultEmptyText = this.emptyStateText

  constructor(
    app: App,
    editor: Editor,
    settings: BibleSearchSettings,
    cache: VerseCache,
    notices: PluginNotices,
    private readonly verseSearch: VerseSearchLoader,
  ) {
    super(app)
    this.editor = editor
    this.settings = settings
    this.cache = cache
    this.notices = notices
    this.setPlaceholder(PLACEHOLDER.book)
    this.renderSourceCredit()
  }

  private renderSourceCredit(): void {
    const source = VERSION_SOURCES[this.settings.defaultVersion]
    if (!source) return
    const el = this.modalEl.createDiv({ cls: 'bible-search-source' })
    el.appendText(`${sourceCredit(source)} · `)
    el.createEl('a', { text: source.host, href: source.url })
  }

  private updatePlaceholder(mode: 'book' | 'chapter' | 'verse'): void {
    this.setPlaceholder(PLACEHOLDER[mode])
  }

  /** Shows `text` as the empty state if the wait outlasts 150 ms; returns the cleanup. */
  private showLoadingAfter(query: string, text: string): () => void {
    this.emptyStateText = text
    this.modalEl.addClass('bible-search-is-loading')
    // The auto-advance path renders this query's [] right away; the timer swaps out a stale list.
    const timer = window.setTimeout(() => {
      if (this.lastQuery !== query) return
      this.resultContainerEl.empty()
      this.resultContainerEl.createDiv({ cls: 'suggestion-empty', text: this.emptyStateText })
    }, 150)
    return () => {
      window.clearTimeout(timer)
      if (this.lastQuery === query) this.modalEl.removeClass('bible-search-is-loading')
    }
  }

  /** No book matches, so the input is a phrase from the verse itself. */
  private async searchText(query: string, phrase: string): Promise<BibleSuggestion[]> {
    const stopLoading = this.showLoadingAfter(query, verseIndexLoadingText())
    try {
      const index = await this.verseSearch.load(indexVersionFor(phrase, this.settings.englishVersion))
      const items = buildHitSuggestions(index.search(phrase))
      if (items.length === 0 && this.lastQuery === query) this.emptyStateText = noVerseMatchText(phrase)
      return items
    } catch (err) {
      console.error('Failed to load verse search index', err)
      if (this.lastQuery === query) this.emptyStateText = verseIndexFailedText()
      return []
    } finally {
      stopLoading()
    }
  }

  async getSuggestions(query: string): Promise<BibleSuggestion[]> {
    this.renderCount = 0
    const prevQuery = this.lastQuery
    this.lastQuery = query
    this.emptyStateText = this.defaultEmptyText
    this.modalEl.removeClass('bible-search-is-loading')
    const state = parseModalInput(query)

    if (state.mode === 'book') {
      this.updatePlaceholder('book')
      const books = matchBooks(state.query)
      if (books.length > 0 || !isTextQuery(state.query)) {
        if (books.length === 0) this.emptyStateText = noBookText(state.query)
        return books.map(book => ({ type: 'book' as const, book }))
      }
      return this.searchText(query, state.query)
    }

    if (state.mode === 'chapter') {
      this.updatePlaceholder('chapter')
      const chapters = buildChapterSuggestions(state.book, state.filter)
      const only = autoAdvanceChapter(prevQuery, query, chapters)
      if (only) {
        const newValue = getInputValueForSuggestion(only)
        if (!newValue) return chapters
        this.inputEl.value = newValue
        this.inputEl.setSelectionRange(newValue.length, newValue.length)
        this.inputEl.dispatchEvent(new Event('input'))
        return []
      }
      if (chapters.length === 0) this.emptyStateText = outOfRangeText(state.book, Number(state.filter))
      return chapters
    }

    // verse mode — async fetch
    this.updatePlaceholder('verse')
    const { book, chapter, filter, rangeEnd } = state
    if (chapter < 1 || chapter > book.maxChapter) {
      this.emptyStateText = outOfRangeText(book, chapter)
      return []
    }
    const cacheKey = `${book.nr}:${chapter}`
    let verses: VerseData[]

    if (this.chapterCache?.key === cacheKey) {
      verses = this.chapterCache.verses
    } else {
      const stopLoading = this.showLoadingAfter(query, loadingText(book, chapter))
      try {
        verses = await fetchChapterVerses(
          this.settings.defaultVersion, book.nr, chapter,
          this.cache, this.settings.cacheEnabled,
        )
      } catch (err) {
        console.error('Failed to fetch chapter', err)
        if (this.lastQuery === query) this.emptyStateText = loadFailedText(book, chapter)
        return []
      } finally {
        stopLoading()
      }

      this.chapterCache = { key: cacheKey, verses }
    }

    const items = rangeEnd !== undefined && filter !== ''
      ? buildRangeSuggestion(book, chapter, parseInt(filter, 10), rangeEnd, verses)
      : buildVerseSuggestions(book, chapter, filter, verses)
    // A newer query already reset the empty text; don't overwrite it from a stale fetch.
    if (items.length === 0 && this.lastQuery === query) this.emptyStateText = outOfRangeText(book, chapter, verses)
    return items
  }

  renderSuggestion(item: BibleSuggestion, el: HTMLElement): void {
    const isFirst = this.renderCount === 0
    this.renderCount++
    renderBibleSuggestion(item, el, isFirst)
  }

  selectSuggestion(value: BibleSuggestion, evt: MouseEvent | KeyboardEvent): void {
    const newValue = getInputValueForSuggestion(value)
    if (newValue) {
      this.inputEl.value = newValue
      const len = newValue.length
      this.inputEl.setSelectionRange(len, len)
      this.inputEl.dispatchEvent(new Event('input'))
      return
    }

    // verse or range — close and insert
    super.selectSuggestion(value, evt)
  }

  onChooseSuggestion(item: BibleSuggestion, _evt: MouseEvent | KeyboardEvent): void {
    this.chooseSuggestion(item).catch((err: unknown) => {
      console.error('Failed to insert Bible verse', err)
    })
  }

  private async chooseSuggestion(item: BibleSuggestion): Promise<void> {
    if (item.type === 'book' || item.type === 'chapter') return

    const ref: ParsedReference = buildParsedReference(item)

    try {
      const version = this.settings.defaultVersion
      const cacheKey = `${item.book.nr}:${item.chapter}`

      // Fetch default version verses
      let allVerses: VerseData[] | null = null
      if (this.chapterCache?.key === cacheKey) {
        allVerses = this.chapterCache.verses
      }

      if (!allVerses) {
        allVerses = await fetchChapterVerses(
          version, ref.bookNr, ref.chapter,
          this.cache, this.settings.cacheEnabled,
        )
      }

      const selected = allVerses.filter(v => v.verse >= ref.verseStart && v.verse <= ref.verseEnd)
      if (selected.length === 0) {
        this.notices.show('no_verses_found', {
          bookKo: ref.bookKo,
          chapter: ref.chapter,
          verseStart: ref.verseStart,
          verseEnd: ref.verseEnd,
        })
        return
      }

      // Detect which extra fetches the template needs
      const required = detectRequiredFetches(this.settings.formatTemplate)
      const extraVerses: ExtraVerses = {}
      const fetches: Promise<void>[] = []

      const pending: string[] = []
      const queueExtraFetch = (
        extraVersion: string,
        assign: (verses: VerseData[]) => void,
      ) => {
        if (extraVersion === version) {
          assign(selected)
        } else {
          pending.push(extraVersion)
          fetches.push(
            fetchChapterVerses(extraVersion, ref.bookNr, ref.chapter, this.cache, this.settings.cacheEnabled)
              .then(all => assign(all.filter(v => v.verse >= ref.verseStart && v.verse <= ref.verseEnd))),
          )
        }
      }

      if (required.needsKorean) {
        queueExtraFetch(this.settings.koreanVersion, v => { extraVerses.korean = v })
      }
      if (required.needsEnglish) {
        queueExtraFetch(this.settings.englishVersion, v => { extraVerses.english = v })
      }

      // Delay so cache hits resolve without flashing a notice.
      const progressTimer = window.setTimeout(() => {
        this.notices.show('fetching_versions', { versions: pending.join(', ') })
      }, 200)
      const results = await Promise.allSettled(fetches)
      window.clearTimeout(progressTimer)
      this.notices.remove('fetching_versions')
      const failed = pending.filter((_, i) => results[i]?.status === 'rejected')
      results.forEach(r => { if (r.status === 'rejected') console.error('Failed to fetch extra version', r.reason) })
      if (failed.length > 0) this.notices.show('fetch_extra_version_failed', { versions: failed.join(', ') })

      const formatted = formatVerses(selected, ref, this.settings, extraVerses).trimEnd()
      // Every version the template needs failed; the notice above already says so.
      if (formatted === '') return
      const versions = [
        ...(required.needsDefault ? [version] : []),
        ...(extraVerses.korean ? [this.settings.koreanVersion] : []),
        ...(extraVerses.english ? [this.settings.englishVersion] : []),
      ]
      const text = this.settings.appendSourceLine ? appendSourceLine(formatted, versions) : formatted
      // A blank line keeps the next insert from joining this callout.
      this.editor.replaceSelection(`${text}\n\n`)
    } catch (error) {
      if (error instanceof FetchTimeoutError) {
        this.notices.show('fetch_timeout')
      } else {
        console.error('Failed to fetch verses', error)
        this.notices.show('fetch_verse_failed')
      }
    }
  }
}
