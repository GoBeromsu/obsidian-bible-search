import { describe, expect, it } from 'vitest'

import {
  IndexedVerse,
  VerseSearchIndex,
  WordSearchIndex,
  buildSearchIndex,
  indexVersionFor,
  isTextQuery,
  normalizeForSearch,
  parseTranslationDump,
  tokenizeWords,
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

const ESV: IndexedVerse[] = [
  { book: 1, chapter: 1, verse: 1, text: 'In the beginning, God created the heavens and the earth.' },
  { book: 19, chapter: 23, verse: 1, text: 'The LORD is my shepherd; I shall not want.' },
  { book: 19, chapter: 27, verse: 1, text: 'The LORD is my light and my salvation; whom shall I fear?' },
  { book: 19, chapter: 46, verse: 10, text: '“Be still, and know that I am God. I will be exalted among the nations, I will be exalted in the earth!”' },
  { book: 19, chapter: 118, verse: 24, text: 'This is the day that the LORD has made; let us rejoice and be glad in it.' },
  { book: 32, chapter: 1, verse: 10, text: 'Then the men were exceedingly afraid and said to him, “What is this that you have done!” For the men knew that he was fleeing from the presence of the LORD, because he had told them.' },
  { book: 43, chapter: 1, verse: 1, text: 'In the beginning was the Word, and the Word was with God, and the Word was God.' },
  { book: 43, chapter: 1, verse: 2, text: 'He was in the beginning with God.' },
  { book: 43, chapter: 3, verse: 16, text: '“For God so loved the world, that he gave his only Son, that whoever believes in him should not perish but have eternal life.' },
  { book: 43, chapter: 3, verse: 17, text: 'For God did not send his Son into the world to condemn the world, but in order that the world might be saved through him.' },
  { book: 43, chapter: 11, verse: 35, text: 'Jesus wept.' },
  { book: 43, chapter: 11, verse: 36, text: 'So the Jews said, “See how he loved him!”' },
  { book: 46, chapter: 13, verse: 4, text: 'Love is patient and kind; love does not envy or boast; it is not arrogant' },
  { book: 62, chapter: 4, verse: 8, text: 'Anyone who does not love does not know God, because God is love.' },
]
const english = new WordSearchIndex(ESV)
const top = (query: string) => english.search(query).map(ref)[0]

describe('english word search', () => {
  it('tokenizes into lowercase words, joining apostrophes and dropping markup and punctuation', () => {
    expect(tokenizeWords('The LORD’s day; don\'t <sup>a</sup>fear!')).toEqual(['the', 'lords', 'day', 'dont', 'fear'])
  })

  it.each([
    ['in the beginning was the word', '43:1:1'],
    ['for god so loved the world', '43:3:16'],
    ['the lord is my shepherd', '19:23:1'],
    ['love is patient', '46:13:4'],
    ['jesus wept', '43:11:35'],
    ['be still and know', '19:46:10'],
  ])('finds "%s"', (query, expected) => {
    expect(top(query)).toBe(expected)
  })

  it('tolerates typos', () => {
    expect(top('for god so lovd the wrld')).toBe('43:3:16')
    expect(top('the lord is my sheperd')).toBe('19:23:1')
  })

  it('matches a word prefix in any word order', () => {
    expect(top('begin word')).toBe('43:1:1')
    expect(top('world loved god')).toBe('43:3:16')
  })

  it('returns nothing for gibberish or empty input', () => {
    expect(english.search('qwerty zxcv')).toEqual([])
    expect(english.search('...')).toEqual([])
  })

  it('never typo-matches words of three letters or fewer', () => {
    expect(english.search('wpt')).toEqual([])
  })

  it('caps the number of hits', () => {
    expect(english.search('the', 3)).toHaveLength(3)
  })
})

describe('buildSearchIndex', () => {
  it('uses the bigram index for KRV and the word index for English versions', () => {
    expect(ref(buildSearchIndex('KRV', VERSES).search('태초에 말씀이')[0]!)).toBe('43:1:1')
    const esv = buildSearchIndex('ESV', ESV)
    expect(ref(esv.search('in the beginning was the word')[0]!)).toBe('43:1:1')
    expect(esv.search('qwerty zxcv')).toEqual([])
  })
})
