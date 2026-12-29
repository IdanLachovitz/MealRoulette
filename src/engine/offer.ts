import type { Dish } from '../types'

/**
 * How far a dish may come up on its own:
 *  - always: the roulette, the planner and the fridge suggest it
 *  - mine:   nothing suggests it, but it's there when the user picks a dish
 *  - off:    kept in the library only
 *
 * Stored in the two flags a dish already had, so there's no new column:
 * everything that suggests dishes skips one that isn't active, and only "off"
 * is excluded as well.
 */
export type DishOffer = 'always' | 'mine' | 'off'

type OfferFlags = Pick<Dish, 'is_active' | 'is_excluded'>

export function dishOffer(dish: OfferFlags): DishOffer {
  if (dish.is_excluded) return 'off'
  return dish.is_active ? 'always' : 'mine'
}

export function offerFlags(offer: DishOffer): OfferFlags {
  return { is_active: offer === 'always', is_excluded: offer === 'off' }
}
