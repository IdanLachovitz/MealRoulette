import { save } from '../db/repo'
import { formatMinutes } from '../engine/dates'
import { dishOffer } from '../engine/offer'
import { soaksOvernight } from '../engine/soak'
import type { Dish } from '../types'
import { DishPicture } from './DishArt'
import { Icon } from './Icon'

/**
 * A dish as a row of a .dish-list: photo, name, servings, time and what it's
 * made of, with its favorite heart. The same row in the library and in the
 * week's dish picker, so a dish is recognised by its photo in both.
 */
export function DishRow({
  dish,
  imageUrl,
  onOpen,
}: {
  dish: Dish
  imageUrl: string | null | undefined
  onOpen: () => void
}) {
  // The one or two ingredients the dish is built around, else its first few:
  // the line that says what it actually is.
  const mains = (
    dish.ingredients.some((i) => i.is_main) ? dish.ingredients.filter((i) => i.is_main) : dish.ingredients.slice(0, 3)
  ).map((i) => i.name)
  const offer = dishOffer(dish)
  return (
    <li className="dish-list__item">
      <button
        type="button"
        className={`dish-row glass${offer === 'off' ? ' dish-row--off' : ''}`}
        onClick={onOpen}
      >
        <DishPicture className="dish-row__img" name={dish.name} imageUrl={imageUrl} />
        <span className="dish-row__body">
          {dish.tags.length > 0 && <span className="dish-row__tag">{dish.tags.join(', ')}</span>}
          <span className="dish-row__name">
            {dish.name}
            {offer === 'off' && <Icon name="ban" size={16} aria-label="כבוי" />}
          </span>
          <span className="meta meta--sm">
            <span>
              <Icon name="people" size={16} />
              {dish.base_servings}
            </span>
            <span>
              <Icon name="clock" size={16} />
              {formatMinutes(dish.prep_time_minutes)}
            </span>
            {soaksOvernight(dish.recipe) && <span>השריה בלילה שלפני</span>}
          </span>
          {offer === 'mine' && <span className="dish-row__offer">רק בבחירה שלי</span>}
          {mains.length > 0 && <span className="dish-row__mains">{mains.join(', ')}</span>}
        </span>
      </button>
      {/* Favorite, right on the row: a separate button laid over its left
          edge (a button can't sit inside the row's own). */}
      <button
        type="button"
        className="dish-row__fav-btn"
        aria-pressed={!!dish.is_favorite}
        aria-label={dish.is_favorite ? `הסרה מהמועדפות: ${dish.name}` : `סימון כמועדפת: ${dish.name}`}
        onClick={() => void save('dishes', { ...dish, is_favorite: !dish.is_favorite })}
      >
        <Icon name="heart" size={18} filled={!!dish.is_favorite} />
      </button>
    </li>
  )
}
