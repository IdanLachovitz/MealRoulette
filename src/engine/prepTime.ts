/** A day. More than that is a typo, and the server's column has a limit of its own. */
export const MAX_PREP_MINUTES = 24 * 60

/**
 * The prep time typed in a form, as whole minutes, or null when it isn't one.
 * One check for every form: the server's column is an integer, and a dish saved
 * with 12.5 would be refused there and never reach the other phone.
 */
export function parsePrepTime(text: string): number | null {
  const minutes = Math.round(Number(text))
  return text.trim() !== '' && minutes >= 1 && minutes <= MAX_PREP_MINUTES ? minutes : null
}
