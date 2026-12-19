import { describe, expect, it } from 'vitest'
import { comboShareKey, comboShareText } from './comboKey'

describe('comboShareKey', () => {
  it('ignores stray and doubled spaces', async () => {
    expect(comboShareText('  פרגיות +  פתיתים ')).toBe('פרגיות + פתיתים')
    expect(await comboShareKey('פרגיות +  פתיתים ')).toBe(await comboShareKey('פרגיות + פתיתים'))
  })

  it('is a 64-character hex string, different per combo', async () => {
    const a = await comboShareKey('סלמון + פירה + ברוקולי מוקפץ בשום')
    const b = await comboShareKey('סלמון + פירה')
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(b)
  })
})
