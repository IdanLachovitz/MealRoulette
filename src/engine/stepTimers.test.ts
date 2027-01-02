import { describe, expect, it } from 'vitest'
// @ts-expect-error: the app's typecheck has no node types; the tests run in node.
import { readFileSync } from 'node:fs'
import { formatCountdown, stepTimers } from './stepTimers'

describe('stepTimers', () => {
  it('reads minutes and hours', () => {
    expect(stepTimers('מכניסים לתנור ל-25 דקות')).toEqual([25])
    expect(stepTimers('מבשלים 2 שעות על אש קטנה')).toEqual([120])
    expect(stepTimers('אופים 40 דק׳')).toEqual([40])
  })

  it('times a range at its upper end', () => {
    expect(stepTimers('מטגנים 15-20 דקות עד שמזהיב')).toEqual([20])
  })

  it('reads the word forms', () => {
    expect(stepTimers('משרים חצי שעה')).toEqual([30])
    expect(stepTimers('מבשלים שעתיים')).toEqual([120])
    expect(stepTimers('מבשלים עוד דקה')).toEqual([1])
    expect(stepTimers('צולים שעה וחצי')).toEqual([90])
  })

  it('reads hours with a part of an hour', () => {
    expect(stepTimers('אופים כשעתיים וחצי, עד שהבשר רך')).toEqual([150])
    expect(stepTimers('מבשלים על אש נמוכה שעה ורבע')).toEqual([75])
    expect(stepTimers('מבשלים שעתיים ורבע')).toEqual([135])
    expect(stepTimers('מבשלים שעה ושלושת רבעי')).toEqual([105])
    expect(stepTimers('אופים שעה ו-20 דקות')).toEqual([80])
    expect(stepTimers('אופים 3 שעות וחצי')).toEqual([210])
    expect(stepTimers('אופים שלוש שעות')).toEqual([180])
    expect(stepTimers('מבשלים שעתיים עד שלוש, עד שהשעועית רכה')).toEqual([180])
    expect(stepTimers('מבשלים שעה ומגישים')).toEqual([60])
    expect(stepTimers('צולים שלושת רבעי שעה')).toEqual([45])
    expect(stepTimers('משרים עשרים וארבע שעות')).not.toContain(240)
  })

  it('finds several durations in order, without repeats', () => {
    expect(stepTimers('מטגנים 5 דקות, הופכים ומטגנים עוד 5 דקות, ואז אופים 20 דקות')).toEqual([5, 20])
  })

  it('skips a time that is only how much to take off', () => {
    expect(stepTimers('מבשלים את הפסטה, דקה פחות מהכתוב על האריזה')).toEqual([])
    expect(stepTimers('מבשלים 2 דקות פחות מהכתוב')).toEqual([])
    expect(stepTimers('מבשלים דקה או שתיים פחות מהכתוב')).toEqual([])
    expect(stepTimers('מבשלים 8 דקות, דקה פחות מהכתוב')).toEqual([8])
    expect(stepTimers('דקה פחות מהכתוב, ואז מערבבים עוד דקה')).toEqual([1])
  })

  it('still times a step that says at least, or more or less', () => {
    expect(stepTimers('מערבבים דקה')).toEqual([1])
    expect(stepTimers('מבשלים 20 דקות לפחות')).toEqual([20])
    expect(stepTimers('אופים 10 דקות פחות או יותר')).toEqual([10])
  })

  it('offers no timer for the pasta of the starter recipes', () => {
    const recipes: string = readFileSync('src/db/seed-recipes.json', 'utf8')
    const steps = [...recipes.matchAll(/"([^"]*דקה פחות מהכתוב[^"]*)"/g)].map((m) => m[1])
    expect(steps).toHaveLength(7)
    for (const step of steps) expect(stepTimers(step)).toEqual([])
  })

  it('ignores steps with no duration', () => {
    expect(stepTimers('מערבבים הכל עם 2 כפות שמן')).toEqual([])
  })
})

describe('formatCountdown', () => {
  it('formats minutes and hours', () => {
    expect(formatCountdown(270)).toBe('4:30')
    expect(formatCountdown(3900)).toBe('1:05:00')
    expect(formatCountdown(-3)).toBe('0:00')
  })
})
