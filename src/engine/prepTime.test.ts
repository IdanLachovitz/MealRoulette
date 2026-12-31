import { expect, it } from 'vitest'
import { parsePrepTime } from './prepTime'

it('takes only a positive, whole, sensible number of minutes', () => {
  expect(parsePrepTime('40')).toBe(40)
  expect(parsePrepTime('12.5')).toBe(13)
  for (const bad of ['', ' ', '-5', '0', '0.2', 'abc', '999999999999']) expect(parsePrepTime(bad)).toBeNull()
})
