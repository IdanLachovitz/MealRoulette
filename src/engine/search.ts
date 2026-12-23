import type { Ingredient } from '../types'

/**
 * Whether a library item answers a search: every word typed has to be in its
 * name or in one of its ingredients, so "עוף אורז" finds a dish that has both,
 * whatever it's called.
 */
export function matchesSearch(item: { name: string; ingredients: Ingredient[] }, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const fields = [item.name, ...item.ingredients.map((i) => i.name)].map((s) => s.toLowerCase())
  return words.every((w) => fields.some((f) => f.includes(w)))
}
