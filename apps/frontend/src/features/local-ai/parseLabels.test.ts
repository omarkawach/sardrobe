import { expect, it } from 'vitest'
import { itemLabelsFromText } from './parseLabels'

it('keeps the garment and drops brand guesses, decoration and background colors', () => {
  expect(itemLabelsFromText('A navy blue sweater with a bear wearing a shirt and jeans.')).toEqual({
    name: 'Navy sweater', category: 'Tops', subcategory: 'Sweater', color: 'Navy',
  })
  expect(itemLabelsFromText('A grey leather handbag from the brand Example.')).toEqual({
    name: 'Gray leather handbag', category: 'Bags', subcategory: '', color: 'Gray',
  })
  expect(itemLabelsFromText('A pair of pants on a white background.')).toEqual({
    name: 'Trousers', category: 'Bottoms', subcategory: 'Trousers', color: '',
  })
  expect(itemLabelsFromText('Black leather ankle boot.')).toMatchObject({ category: 'Shoes', subcategory: 'Boots' })
  expect(itemLabelsFromText('No clear object.')).toBeNull()
})

it('uses tag text, color and shape from the cutout without borrowing a guessed brand', () => {
  expect(itemLabelsFromText('A pair of pants by Example', { color: 'Black', wideLeg: true, label: 'STUDIO' }))
    .toEqual({ name: 'STUDIO black wide-leg pants', category: 'Bottoms', subcategory: 'Trousers', color: 'Black' })
  expect(itemLabelsFromText('Black leather ankle boots by Example')).toMatchObject({ name: 'Black leather ankle boots' })
  expect(itemLabelsFromText('A navy shirt with a wide-leg trouser print')).toMatchObject({ name: 'Navy shirt' })
})

it('recognizes common garment names and plurals without using a stray position word', () => {
  expect(itemLabelsFromText('Black skirts.')).toMatchObject({ category: 'Skirts', name: 'Black skirt' })
  expect(itemLabelsFromText('Black jogger with red stripes')).toMatchObject({ category: 'Bottoms', subcategory: 'Joggers' })
  expect(itemLabelsFromText('A gray suit jacket')).toMatchObject({ category: 'Outerwear', subcategory: 'Blazer' })
  expect(itemLabelsFromText('A tag on the top of a fitted waist coat')).toMatchObject({ subcategory: 'Vest' })
  expect(itemLabelsFromText('Sleeveless skirt dress')).toMatchObject({ category: 'Dresses' })
  expect(itemLabelsFromText('A pair of shoes, specifically Mary Jane style flats')).toMatchObject({ subcategory: 'Flats', name: 'Mary Jane flats' })
  expect(itemLabelsFromText('A pair of loafers')).toMatchObject({ subcategory: 'Loafers' })
  expect(itemLabelsFromText('Black tracksuit pants')).toMatchObject({ category: 'Bottoms', subcategory: 'Joggers' })
  expect(itemLabelsFromText('Burgundy knit turtleneck')).toMatchObject({ color: 'Burgundy', subcategory: 'Turtleneck' })
})

it('resolves conflicting silhouettes while retaining jeans, joggers and dresses', () => {
  const legs = { color: 'Navy', legs: true, wideLeg: true, aspect: 0.4 }
  expect(itemLabelsFromText('Gray pleated midi skirt', legs)).toEqual({
    category: 'Bottoms', color: 'Navy', name: 'Navy wide-leg pants', subcategory: 'Trousers',
  })
  expect(itemLabelsFromText('Blue jeans', legs)?.subcategory).toBe('Jeans')
  expect(itemLabelsFromText('Sweatpants', legs)?.subcategory).toBe('Joggers')
  const flared = { color: 'Black', legs: false, flared: true, wideLeg: false, aspect: 1.1 }
  expect(itemLabelsFromText('Wide leg pants', flared)?.subcategory).toBe('Mini')
  expect(itemLabelsFromText('Black sleeveless dress', flared)?.category).toBe('Dresses')
  expect(itemLabelsFromText('Black leather jacket', { ...flared, flared: false, strap: true }))
    .toMatchObject({ category: 'Bags', subcategory: 'Shoulder bag' })
})
