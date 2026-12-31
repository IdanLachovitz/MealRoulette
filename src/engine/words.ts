import type { Unit } from '../types'

/**
 * A number with its noun. Hebrew writes one as a word after the noun ("מנה
 * אחת"), so a number glued to a fixed plural read as "1 מנות".
 */
export function counted(n: number, one: string, many: string): string {
  return n === 1 ? one : `${n} ${many}`
}

/**
 * The line under the library's title. Null while the library is still being
 * read: "0 מנות" is only for one that is really empty. `off` is how many
 * dishes and components are turned off.
 */
export function libraryCount(
  shown: number | undefined,
  kind: 'dish' | 'favorite' | 'component',
  off: number,
): string | null {
  if (shown === undefined) return null
  const count =
    kind === 'component'
      ? counted(shown, 'פריט אחד', 'פריטים')
      : kind === 'favorite'
        ? counted(shown, 'מנה אחת מועדפת', 'מנות מועדפות')
        : counted(shown, 'מנה אחת', 'מנות')
  return off > 0 ? `${count}, ${counted(off, 'אחד כבוי', 'כבויים')}` : count
}

/** "נוספו 3 מנות ורכיב אחד", leaving out a kind nothing was added of. */
export function addedText(dishes: number, components: number): string {
  const parts: string[] = []
  if (dishes) parts.push(counted(dishes, 'מנה אחת', 'מנות'))
  if (components) parts.push(counted(components, 'רכיב אחד', 'רכיבים'))
  const verb = dishes + components > 1 ? 'נוספו' : dishes ? 'נוספה' : 'נוסף'
  const joined = parts.length === 2 ? `${parts[0]} ו${/^\d/.test(parts[1]) ? '־' : ''}${parts[1]}` : parts[0]
  return `${verb} ${joined}`
}

const UNIT_PLURAL: Partial<Record<Unit, string>> = { כוס: 'כוסות', כף: 'כפות', כפית: 'כפיות' }

/** The unit as it's written after this amount: "כף" up to one, "4 כפות" past it. */
export function unitWord(quantity: number, unit: Unit): string {
  return quantity > 1 ? (UNIT_PLURAL[unit] ?? unit) : unit
}
