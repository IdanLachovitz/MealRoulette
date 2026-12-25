import { describe, expect, it } from 'vitest'
import seed from '../db/seed-data.json'
import type { ComponentType } from '../types'
import { bundledFoodFile, fitFood, PLATE_ROOM, plateSpots } from './plateLayout'

const inApp = Object.keys(import.meta.glob('/public/plate-foods/*.webp'))

const PLATES: ComponentType[][] = [
  ['protein', 'carb', 'veg'],
  ['protein', 'carb'],
  ['protein', 'veg'],
  ['carb', 'veg'],
  ['protein'],
  ['carb'],
  ['veg'],
]

describe('plateSpots', () => {
  it('has a spot for every part, inside the plate', () => {
    for (const types of PLATES) {
      const spots = plateSpots(types)
      expect(spots.map((s) => s.type).sort()).toEqual([...types].sort())
      for (const s of spots) {
        expect(Math.hypot(s.x - 0.5, s.y - 0.5) + s.size / 2).toBeLessThanOrEqual(PLATE_ROOM)
      }
    }
  })

  it('puts the carb underneath and the protein on top, whatever order the parts come in', () => {
    expect(plateSpots(['veg', 'protein', 'carb']).map((s) => s.type)).toEqual(['carb', 'veg', 'protein'])
  })
})

describe('fitFood', () => {
  it('fills the spot with a round food and keeps a long one in proportion', () => {
    expect(fitFood(400, 400, 0.5)).toEqual({ w: 0.5, h: 0.5 })
    const long = fitFood(400, 200, 0.5)
    expect(long.w).toBeCloseTo(0.55)
    expect(long.w / long.h).toBeCloseTo(2)
  })
})

describe('bundledFoodFile', () => {
  it('has a picture in the app for every starter food', () => {
    for (const c of seed.components) {
      const file = bundledFoodFile(c.name)
      expect(file, c.name).not.toBeNull()
      expect(inApp, c.name).toContain(`/public/${file}`)
    }
  })

  it('has none for a food the household added', () => {
    expect(bundledFoodFile('טופו')).toBeNull()
    expect(bundledFoodFile('constructor')).toBeNull()
  })
})
