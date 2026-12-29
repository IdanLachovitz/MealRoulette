import { describe, expect, it } from 'vitest'
import { blankDish } from '../db/seed'
import { dishOffer, offerFlags } from './offer'
import type { DishOffer } from './offer'
import { eligibleDishes } from './planner'

const dish = (offer: DishOffer) => ({ ...blankDish('h', offer, 30), id: offer, ...offerFlags(offer) })
const all = (['always', 'mine', 'off'] as const).map(dish)

describe('how far a dish may come up on its own', () => {
  it('reads back what was set', () => {
    expect(all.map(dishOffer)).toEqual(['always', 'mine', 'off'])
  })

  it('keeps a dish switched off before there were three states off', () => {
    expect(dishOffer({ is_active: true, is_excluded: true })).toBe('off')
  })

  it('suggests only the "always" dishes', () => {
    expect(eligibleDishes(all, null).map((d) => d.id)).toEqual(['always'])
  })
})
