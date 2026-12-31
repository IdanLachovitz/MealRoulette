import { describe, expect, it } from 'vitest'
import { byTick, settle, waiting } from './tickOrder'

const line = (id: string, is_checked = false) => ({ id, name: id, is_checked })
const names = (items: { name: string }[]) => items.map((i) => i.name).join('')

describe('the order of the shopping list around a tick', () => {
  const before = [line('א'), line('ב'), line('ג'), line('ד', true)]
  const settled = settle(before)

  it('keeps ticked lines in place until the list comes to rest', () => {
    const now = [line('א', true), line('ב', true), line('ג'), line('ד', true)]
    expect(names(byTick(now, settled))).toBe('אבגד')
    expect(names(byTick(now, settle(now)))).toBe('גאבד')
  })

  it('keeps an unticked line in place too', () => {
    const now = [line('א'), line('ב'), line('ג'), line('ד')]
    expect(names(byTick([line('ד'), line('ה', true)], settle([line('ד', true), line('ה', true)])))).toBe('דה')
    expect(names(byTick(now, settled))).toBe('אבגד')
  })

  it('puts a line that is new to the list where it belongs at once', () => {
    expect(names(byTick([line('ב'), line('א', true), line('ג')], settled))).toBe('אבג')
    expect(names(byTick([line('ב'), line('0', true)], settled))).toBe('ב0')
  })

  it('waits only for ticks that changed, and for none once a tick is taken back', () => {
    expect(waiting(before, settled)).toBe('')
    expect(waiting([line('ב', true), line('א', true), line('ח', true)], settled)).toBe('א ב')
    expect(waiting(before.map((i) => ({ ...i, updated_at: 'later' })), settled)).toBe('')
  })
})
