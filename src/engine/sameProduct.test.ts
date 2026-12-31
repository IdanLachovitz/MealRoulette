import { describe, expect, it } from 'vitest'
import seedData from '../db/seed-data.json'
import { productKey } from './sameProduct'

const same = (a: string, b: string) => productKey(a) === productKey(b)

describe('productKey', () => {
  it.each([
    ['אורז', 'אורז לבן'],
    ['בצל', 'בצל יבש קצוץ'],
    ['בצל סגול', 'בצל סגול פרוס'],
    ['בשר טחון', 'בשר טחון (מאסה)'],
    ['בשר טחון', 'בשר בקר טחון'],
    ['חזה עוף', 'חזה עוף בקוביות'],
    ['תפוח אדמה', 'תפוחי אדמה לצ׳יפס'],
    ['תפוח אדמה', 'תפו"א'],
    ['תפוחי אדמה לצ׳יפס', "תפוחי אדמה לצ'יפס"],
    ['אפונה', 'אפונה קפואה'],
    ['קישוא', 'קישואים מגוררים'],
    ['ביצה', 'ביצים גדולות'],
    ['גזר', 'גזרים קלופים'],
    ['כוסברה', 'כוסברה טרייה'],
    ['פטרוזיליה', 'פטרוזיליה טריה'],
    ['פטריות', 'פטריות טריות'],
    ['קולרבי', 'קולרביות'],
  ])('%s = %s', (a, b) => expect(same(a, b)).toBe(true))

  it.each([
    ['אורז', 'אורז לסושי'],
    ['אורז', 'אורז מלא'],
    ['אורז', 'אטריות אורז'],
    ['בצל', 'בצל סגול'],
    ['בצל', 'בצל ירוק'],
    ['בשר', 'בשר טחון'],
    ['עגבניות', 'עגבניות שרי'],
    ['עגבניות', 'עגבניות קצוצות'],
    ['עגבניות', 'רסק עגבניות'],
    ['פלפל', 'פלפל שחור'],
    ['קמח', 'קמח מלא'],
    ['קישואים', 'קישואים וגזר מגוררים'],
    ['תבלינים לקבב', 'תבלינים'],
    ['שעועית לבנה', 'שעועית'],
    ['חלב', 'חלבה'],
  ])('%s is not %s', (a, b) => expect(same(a, b)).toBe(false))

  it('merges only what it should in the starter library', () => {
    const groups = new Map<string, Set<string>>()
    for (const item of [...seedData.dishes, ...seedData.components]) {
      for (const { name } of item.ingredients) {
        const k = productKey(name)
        groups.set(k, (groups.get(k) ?? new Set()).add(name))
      }
    }
    const merged = [...groups.values()].filter((g) => g.size > 1).map((g) => [...g].sort().join(', '))
    expect(merged.sort()).toMatchInlineSnapshot(`
      [
        "אורז, אורז לבן",
        "אפונה, אפונה קפואה",
        "בשר טחון, בשר טחון (מאסה), בשר טחון להמבורגר, בשר טחון לקבב",
        "חזה עוף, חזה עוף בקוביות, חזה עוף לשניצל",
        "חסה, חסה לסלט",
        "עגבניה, עגבניות",
        "קישוא, קישואים",
        "שמן זית, שמן זית איכותי",
        "תפוח אדמה, תפוחי אדמה לצ׳יפס",
      ]
    `)
  })
})
