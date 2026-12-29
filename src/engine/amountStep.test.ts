import { describe, expect, it } from 'vitest'
import { stepAmount } from './amountStep'

describe('stepAmount', () => {
  it('steps by what fits the unit', () => {
    expect(stepAmount(400, 'גרם', 1)).toBe(450)
    expect(stepAmount(2, 'כוס', -1)).toBe(1.5)
    expect(stepAmount(12, "יח'", 1)).toBe(13)
    expect(stepAmount(1, null, 1)).toBe(2)
  })
  it('uses small steps for small weights, both ways', () => {
    expect(stepAmount(40, 'גרם', 1)).toBe(50)
    expect(stepAmount(50, 'גרם', 1)).toBe(100)
    expect(stepAmount(50, 'גרם', -1)).toBe(40)
    expect(stepAmount(100, 'גרם', -1)).toBe(50)
  })
  it('lands on whole steps from an amount between them', () => {
    expect(stepAmount(120, 'גרם', 1)).toBe(150)
    expect(stepAmount(120, 'גרם', -1)).toBe(100)
    expect(stepAmount(0.25, 'כוס', 1)).toBe(0.5)
  })
  it('has no amount below the smallest step, and starts from none', () => {
    expect(stepAmount(1, "יח'", -1)).toBeNull()
    expect(stepAmount(0.5, 'כוס', -1)).toBeNull()
    expect(stepAmount(null, 'כף', -1)).toBeNull()
    expect(stepAmount(null, 'גרם', 1)).toBe(10)
  })
})
