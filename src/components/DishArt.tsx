import { useState } from 'react'

/**
 * Plain placeholder shown for a dish with no photo yet — briefly, while an
 * AI photo is being generated for a newly added dish, or if generation
 * failed and hasn't been retried. Every dish gets a real photo now (see
 * QuickAddDish and Settings' bulk generator), so this no longer needs to be
 * a per-dish illustration — it's just a hint that a picture is coming.
 */
export function DishArt({ className }: { className?: string }) {
  return (
    <div className={`${className ?? ''} dish-shot--empty`} role="img" aria-label="אין עדיין תמונה">
      🍽️
    </div>
  )
}

/**
 * A roulette meal's plate, whole in a box of any shape: the picture is fitted
 * to the box by theme.css, and its own background colour fills the rest. Until
 * the picture is in there's just that colour.
 */
export function PlatePicture({
  imageUrl,
  backdrop,
  name,
  className,
}: {
  imageUrl: string | null
  backdrop: string
  /** Empty when the name is written next to it. */
  name: string
  className?: string
}) {
  return (
    <span className={`plate-pic ${className ?? ''}`} style={{ backgroundColor: backdrop }}>
      {/* Sync: the picture is already decoded, and async could still leave it out of the first frame. */}
      {imageUrl && <img className="plate-pic__img" src={imageUrl} alt={name} decoding="sync" />}
    </span>
  )
}

/**
 * The picture for a dish wherever one is shown: the real photo if the dish has
 * one, otherwise the placeholder. Keeping the fallback in one place means the
 * week screen and the roulette can never disagree about what a dish looks like.
 */
export function DishPicture({
  name,
  imageUrl,
  backdrop,
  className,
}: {
  name: string
  ingredients?: string[]
  imageUrl?: string | null
  /** Set for a roulette meal's plate (comboPlate.ts). */
  backdrop?: string
  className?: string
}) {
  // A URL that 404s (or a corrupt data URL) should fall back to the
  // placeholder, not a broken image.
  const [broken, setBroken] = useState(false)

  if (backdrop) return <PlatePicture className={className} imageUrl={imageUrl ?? null} backdrop={backdrop} name={name} />
  if (imageUrl && !broken) {
    return (
      // Not lazy: the app loads every dish photo in the background when it
      // opens (services/preloadPhotos.ts), and a lazy image still waited to
      // come near the screen before showing even a photo already loaded,
      // so the library's first scroll showed empty frames filling in.
      // Async decoding keeps a big photo from stalling a scroll or an
      // animation while it decodes.
      <img
        className={className}
        src={imageUrl}
        alt={name}
        decoding="async"
        // A meal saved from the roulette can keep its picture as a
        // Pollinations address (see quickMealPicture), served to a plain
        // image with no referrer.
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    )
  }
  return <DishArt className={className} />
}
