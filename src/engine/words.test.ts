import { describe, expect, it } from 'vitest'
import { formatQuantity } from './shopping'
import { addedText, counted, libraryCount } from './words'

describe('counting in Hebrew', () => {
  it('writes one as a word', () => {
    expect(counted(1, 'יום אחד', 'ימים')).toBe('יום אחד')
    expect(counted(3, 'יום אחד', 'ימים')).toBe('3 ימים')
    expect(addedText(1, 0)).toBe('נוספה מנה אחת')
    expect(addedText(3, 0)).toBe('נוספו 3 מנות')
    expect(addedText(0, 1)).toBe('נוסף רכיב אחד')
    expect(addedText(3, 1)).toBe('נוספו 3 מנות ורכיב אחד')
  })

  it('puts a unit in the plural past one', () => {
    expect(formatQuantity(4, 'כף')).toBe('4 כפות')
    expect(formatQuantity(1.5, 'כוס')).toBe('1.5 כוסות')
    expect(formatQuantity(1, 'כפית')).toBe('1 כפית')
    expect(formatQuantity(0.5, 'כוס')).toBe('0.5 כוס')
    expect(formatQuantity(3, "יח'")).toBe("3 יח'")
  })
})

describe('libraryCount', () => {
  it('says nothing while the library is still being read', () => {
    expect(libraryCount(undefined, 'dish', 0)).toBeNull()
  })

  it('says 0 for a library that is really empty', () => {
    expect(libraryCount(0, 'dish', 0)).toBe('0 מנות')
  })

  it('counts what the tab shows, and what is turned off', () => {
    expect(libraryCount(43, 'dish', 2)).toBe('43 מנות, 2 כבויים')
    expect(libraryCount(1, 'favorite', 0)).toBe('מנה אחת מועדפת')
    expect(libraryCount(12, 'component', 1)).toBe('12 פריטים, אחד כבוי')
  })
})
