import { describe, expect, it } from 'vitest'
// @ts-expect-error: the app's typecheck has no node types; the tests run in node.
import { readFileSync } from 'node:fs'

const css: string = readFileSync('src/styles/theme.css', 'utf8').replace(/\r\n/g, '\n')
/** What's inside the first rule with exactly this selector. */
const rule = (selector: string) => css.split(`\n${selector} {\n`)[1]?.split('\n}')[0] ?? ''

// Only a browser can lay these out; this keeps the lines from being tidied away.
describe('rules a browser needs said outright', () => {
  it('gives the week photo a height WebKit can work its width out from (BUG-68)', () => {
    const stage = rule("[data-device='desktop'] .day-stage")
    expect(stage).toContain('aspect-ratio: 4 / 3;')
    expect(stage).toMatch(/^ {2}height: 100%;$/m)
  })

  it('starts a shopping item name at the side, on a phone too (BUG-69)', () => {
    expect(rule('.item__name')).toContain('text-align: start;')
  })
})
