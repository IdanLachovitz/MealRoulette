import { AISLES } from '../types'
import type { Aisle } from '../types'

const PICTURES: Record<Aisle, string> = {
  'ירקות': '🥦',
  'בשר ודגים': '🥩',
  'מוצרי חלב': '🧀',
  'יבשים': '🌾',
  'קפואים': '🧊',
  'תבלינים': '🧂',
  'אחר': '🛒',
}

/** The supermarket's aisles as choices for a Picker. */
export const AISLE_OPTIONS = AISLES.map((a) => ({ value: a, label: a, picture: PICTURES[a] }))
