import { describe, expect, it } from 'vitest'
import { guessLang, isForeignTo } from '@/lib/guessLang'
import { withoutArticleTitle } from '@/lib/storyPost'

describe('withoutArticleTitle', () => {
  const T = 'The Lamp on Harbor Street'
  it('drops a post that is only the title', () => {
    expect(withoutArticleTitle(T, T)).toBe('')
    expect(withoutArticleTitle(`“the lamp  on harbor street”`, T)).toBe('')
    expect(withoutArticleTitle(`${T}!`, T)).toBe('')
  })
  it('keeps what the poster added', () => {
    expect(withoutArticleTitle(`My new story\n\n${T}`, T)).toBe('My new story')
    expect(withoutArticleTitle(`${T}\n\nTook me a year.`, T)).toBe('Took me a year.')
    expect(withoutArticleTitle(`Hope you understand me ${T}`, T)).toBe('Hope you understand me')
  })
  it('leaves a title used inside a sentence', () => {
    for (const s of [`I loved ${T} because it was sad.`, `${T} is the best thing here.`]) expect(withoutArticleTitle(s, T)).toBe(s)
  })
  it('copes with odd titles and no title', () => {
    expect(withoutArticleTitle('Why? (A story) [1/2]', 'Why? (A story) [1/2]')).toBe('')
    expect(withoutArticleTitle('hello', '')).toBe('hello')
  })
})

describe('guessLang', () => {
  it('knows clear cases', () => {
    expect(guessLang('Setelah beberapa hari mencari tahu, tidak ada yang lagi untuk ini karena semua telah habis')).toBe('id')
    expect(guessLang('View counts just went live. It will be interesting to see what the views on posts are like.')).toBe('en')
    expect(guessLang('नया साल मुबारक हो दोस्तों')).toBe('hi')
    expect(guessLang('今日はとても寒いですね')).toBe('ja')
    expect(guessLang('今天天气很好我们去走走吧')).toBe('zh')
    expect(guessLang('Muchas gracias por leer, es muy importante para los escritores que están con nosotros')).toBe('es')
  })
  it('says nothing when unsure', () => {
    for (const s of ['', 'Happy new year', '👍👍', 'gm', 'https://proofofwriting.com/posts/x']) expect(guessLang(s)).toBeNull()
  })
  it('respects every language the browser lists', () => {
    const hindi = 'नया साल मुबारक हो दोस्तों'
    expect(isForeignTo(hindi, ['en-US'])).toBe(true)
    expect(isForeignTo(hindi, ['en-US', 'hi-IN'])).toBe(false)
  })
})
