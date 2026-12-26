import { describe, expect, it } from 'vitest'
import seed from '../db/seed-data.json'
import type { ComponentType } from '../types'
import { bundledFoodFile, fitPiece, foodKind, outsideSpot, PLATE_ROOM, plateSpots, spotCentre, spotReach } from './plateLayout'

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
  const width = (types: ComponentType[]) =>
    Object.fromEntries(plateSpots(types).map((s) => [s.type, s.to - s.from]))

  it('gives the protein half the plate, the carb and the vegetable a quarter each', () => {
    expect(width(['veg', 'protein', 'carb'])).toEqual({ protein: 180, carb: 90, veg: 90 })
  })

  it('shares the whole plate out between whatever parts there are', () => {
    for (const types of PLATES) {
      const spots = plateSpots(types)
      expect(spots.map((s) => s.type).sort()).toEqual([...types].sort())
      expect(spots.reduce((sum, s) => sum + s.to - s.from, 0)).toBe(360)
    }
  })

  it('keeps the sections apart and on the plate', () => {
    for (const types of PLATES) {
      const spots = plateSpots(types)
      for (const spot of spots) {
        const c = spotCentre(spot)
        expect(outsideSpot(spot, c.x, c.y)).toBeLessThan(0)
        for (const other of spots) {
          if (other !== spot) expect(outsideSpot(other, c.x, c.y)).toBeGreaterThan(0)
        }
        spotReach(spot, 36).forEach((r, i) => {
          const a = (i / 36) * Math.PI * 2
          expect(Math.hypot(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r)).toBeLessThanOrEqual(PLATE_ROOM + 0.001)
        })
      }
    }
  })
})

describe('foodKind', () => {
  it('tells whole pieces, soft foods and loose ones apart', () => {
    expect(foodKind('שניצל', 426, 405).kind).toBe('piece')
    expect(foodKind(' פירה ', 440, 430).kind).toBe('soft')
    expect(foodKind('אפונה ברוטב אדום', 440, 430).kind).toBe('loose')
  })

  it('goes by shape for a food the household added', () => {
    expect(foodKind('טופו', 400, 390).kind).toBe('loose')
    expect(foodKind('דג דניס', 480, 200).kind).toBe('piece')
    expect(foodKind('constructor', 400, 390).kind).toBe('loose')
  })
})

describe('fitPiece', () => {
  it('stretches a piece no more than it may', () => {
    const [protein] = plateSpots(['protein', 'carb', 'veg']).filter((s) => s.type === 'protein')
    const { w, h } = fitPiece(400, 400, 1.35, protein)
    expect(w).toBeLessThanOrEqual(PLATE_ROOM)
    expect(h / w).toBeGreaterThan(1)
    expect(h / w).toBeLessThanOrEqual(1.3501)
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
