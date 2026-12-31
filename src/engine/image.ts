/**
 * An uploaded photo says so inside its own address, as a parameter of the data
 * URL that browsers ignore. The mark has to follow the picture everywhere it
 * goes (sync, backup, the photo kept for this phone only) and leave with it
 * when it's replaced, which a field of its own beside image_url wouldn't.
 */
const UPLOADED = 'data:image/jpeg;source=upload;base64,'

/** Chosen by the user, as opposed to made by the AI: shown whichever kind of photo the settings prefer. */
export function isUploadedPhoto(url: string | null | undefined): boolean {
  return !!url?.startsWith(UPLOADED)
}

export function markUploaded(dataUrl: string): string {
  return dataUrl.replace(/^data:image\/jpeg;base64,/, UPLOADED)
}

/**
 * Turns a picked/captured photo into a compressed data URL, stored directly
 * on the dish (Dish.image_url) — no upload endpoint, no network, works
 * offline. Downscaling keeps a phone-camera photo (often several MB) from
 * bloating IndexedDB and the sync outbox, which pushes this field as plain
 * JSON.
 */
export async function fileToCompressedDataUrl(
  file: Blob,
  maxDim = 900,
  quality = 0.82,
): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
  const width = Math.round(bitmap.width * scale)
  const height = Math.round(bitmap.height * scale)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('אין תמיכה בעיבוד תמונה בדפדפן הזה')
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()

  return canvas.toDataURL('image/jpeg', quality)
}
