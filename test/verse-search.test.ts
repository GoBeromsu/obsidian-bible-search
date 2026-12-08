import { describe, expect, it } from 'vitest'

import {
  IndexedVerse,
  VerseSearchIndex,
  indexVersionFor,
  isTextQuery,
  normalizeForSearch,
  parseTranslationDump,
} from '../src/domain/verse-search'

const VERSES: IndexedVerse[] = [
  { book: 1, chapter: 1, verse: 1, text: '태초에 하나님이 천지를 창조하시니라' },
  { book: 43, chapter: 1, verse: 1, text: '태초에 말씀이 계시니라 이 말씀이 하나님과 함께 계셨으니 이 말씀은 곧 하나님이시니라' },
  { book: 43, chapter: 1, verse: 2, text: '그가 태초에 하나님과 함께 계셨고' },
  { book: 43, chapter: 3, verse: 16, text: '하나님이 세상을 이처럼 사랑하사 독생자를 주셨으니 이는 저를 믿는 자마다 멸망치 않고 영생을 얻게 하려 하심이니라' },
  { book: 52, chapter: 5, verse: 16, text: '항상 기뻐하라' },
  { book: 50, chapter: 4, verse: 4, text: '주 안에서 항상 기뻐하라 내가 다시 말하노니 기뻐하라' },
]
const ref = (v: IndexedVerse) => `${v.book}:${v.chapter}:${v.verse}`
const index = new VerseSearchIndex(VERSES)

describe('verse-search', () => {
  it('finds a verse from its opening words', () => {
    expect(ref(index.search('태초에 말씀이 계시니라')[0]!)).toBe('43:1:1')
  })

  it('ignores spacing and punctuation', () => {
    expect(normalizeForSearch('태초에 말씀이, 계시니라!')).toBe('태초에말씀이계시니라')
    expect(ref(index.search('태초에말씀이계시니라')[0]!)).toBe('43:1:1')
  })

  it('tolerates a typo', () => {
    expect(ref(index.search('태초에 말슴이 계시니라')[0]!)).toBe('43:1:1')
  })

  it('matches wording from another Korean translation', () => {
    const gae = '하나님이 세상을 이처럼 사랑하사 독생자를 주셨으니 이는 그를 믿는 자마다 멸망하지 않고'
    expect(ref(index.search(gae)[0]!)).toBe('43:3:16')
  })

  it('ranks the shorter verse first when both hold the whole phrase', () => {
    expect(index.search('항상 기뻐하라').slice(0, 2).map(ref)).toEqual(['52:5:16', '50:4:4'])
  })

  it('returns nothing below the threshold', () => {
    expect(index.search('qwerty zxcv')).toEqual([])
  })

  it('treats two normalized characters as the shortest text query', () => {
    expect(isTextQuery('말')).toBe(false)
    expect(isTextQuery(' . ')).toBe(false)
    expect(isTextQuery('말씀')).toBe(true)
  })

  it('searches Korean in KRV and other text in the English version', () => {
    expect(indexVersionFor('태초에', 'ESV')).toBe('KRV')
    expect(indexVersionFor('in the beginning', 'ESV')).toBe('ESV')
    expect(indexVersionFor('in the beginning', 'KJV')).toBe('KJV')
    expect(indexVersionFor('in the beginning', 'GAE')).toBe('KJV')
  })

  it('parses a bolls dump, stripping markup and skipping apocrypha and bad rows', () => {
    const dump = [
      { pk: 1, translation: 'KJV', book: 43, chapter: 1, verse: 1, text: '<S>1722</S>In the beginning<sup>a</sup> was' },
      { pk: 2, translation: 'KJV', book: 67, chapter: 1, verse: 1, text: 'Tobit' },
      { pk: 3, translation: 'KJV', book: 'x', chapter: 1, verse: 1, text: 'bad' },
    ]
    expect(parseTranslationDump(dump)).toEqual([{ book: 43, chapter: 1, verse: 1, text: 'In the beginning was' }])
    expect(parseTranslationDump({ detail: 'not found' })).toEqual([])
  })
})
