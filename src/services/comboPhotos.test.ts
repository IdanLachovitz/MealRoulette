import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { comboPhoto, comboPhotoPrompt } from './comboPhotos'

describe('comboPhotoPrompt', () => {
  it('lists the parts the way a person would, and asks for them side by side', () => {
    const prompt = comboPhotoPrompt(['קוסקוס', 'קוביות בשר', 'סלט מלפפון'])
    expect(prompt).toContain('קוסקוס, קוביות בשר וסלט מלפפון')
    expect(prompt).toContain('זה לצד זה')
    expect(prompt).toContain('צלחת לבנה')
  })

  it('does not ask a single part to sit beside anything', () => {
    const prompt = comboPhotoPrompt(['אורז לבן'])
    expect(prompt).toContain('של אורז לבן')
    expect(prompt).not.toContain('זה לצד זה')
  })
})

describe('comboPhoto', () => {
  it('resolves to null, without throwing, when there is no AI to ask', async () => {
    // No Supabase in tests, which is also how the app runs fully local.
    await expect(comboPhoto(['אורז לבן', 'שניצל'])).resolves.toBeNull()
  })
})
