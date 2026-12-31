import { describe, expect, it } from 'vitest'
import seedData from '../db/seed-data.json'
import { matchKey } from './shopping'
import { stem } from './hebrewStem'

describe('stem', () => {
  it('brings singular and plural together, and keeps other products apart', () => {
    expect(stem('קישוא')).toBe(stem('קישואים'))
    expect(stem('עגבנייה')).toBe(stem('עגבניות'))
    expect(stem('שמנת')).not.toBe(stem('שמן'))
    expect(stem('חלבה')).not.toBe(stem('חלב'))
  })

  it('merges only spellings of one ingredient across the starter library', () => {
    const groups = new Map<string, Set<string>>()
    for (const item of [...seedData.dishes, ...seedData.components]) {
      for (const { name } of item.ingredients) {
        const key = matchKey(name, null)
        groups.set(key, (groups.get(key) ?? new Set()).add(name))
      }
    }
    const merged = [...groups.values()].filter((g) => g.size > 1).map((g) => [...g].sort().join(', '))
    expect(merged.sort()).toEqual(['עגבניה, עגבניות', 'קישוא, קישואים'])
  })
})
