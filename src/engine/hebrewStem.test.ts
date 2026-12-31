import { describe, expect, it } from 'vitest'
import seedData from '../db/seed-data.json'
import { stem } from './hebrewStem'

describe('stem', () => {
  it('brings singular and plural together, and keeps other products apart', () => {
    expect(stem('קישוא')).toBe(stem('קישואים'))
    expect(stem('עגבנייה')).toBe(stem('עגבניות'))
    expect(stem('שמנת')).not.toBe(stem('שמן'))
    expect(stem('חלבה')).not.toBe(stem('חלב'))
  })

  it('keeps a word in יה apart from the word it was made of', () => {
    expect(stem('נקניקיות')).not.toBe(stem('נקניק'))
    expect(stem('סוכריות')).not.toBe(stem('סוכר'))
    expect(stem('עוגיות')).not.toBe(stem('עוגה'))
    for (const [one, many] of [
      ['נקניקייה', 'נקניקיות'],
      ['סוכריה', 'סוכריות'],
      ['עוגייה', 'עוגיות'],
      ['פטרייה', 'פטריות'],
      ['לחמנייה', 'לחמניות'],
      ['עוגה', 'עוגות'],
      ['קולרבי', 'קולרביות'],
    ])
      expect(stem(one)).toBe(stem(many))
  })

  it('merges only spellings of one ingredient across the starter library', () => {
    const groups = new Map<string, Set<string>>()
    for (const item of [...seedData.dishes, ...seedData.components]) {
      for (const { name } of item.ingredients) {
        const key = name.trim().split(/\s+/).map(stem).join(' ')
        groups.set(key, (groups.get(key) ?? new Set()).add(name))
      }
    }
    const merged = [...groups.values()].filter((g) => g.size > 1).map((g) => [...g].sort().join(', '))
    expect(merged.sort()).toEqual(['עגבניה, עגבניות', 'קישוא, קישואים'])
  })
})
