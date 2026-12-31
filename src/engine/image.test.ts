import { expect, it } from 'vitest'
import { dishPhotoUrl } from '../db/photos'
import { isUploadedPhoto, markUploaded } from './image'

it('shows an uploaded photo even when real photos are preferred', () => {
  const uploaded = markUploaded('data:image/jpeg;base64,AAAA')
  expect(isUploadedPhoto(uploaded)).toBe(true)
  expect(isUploadedPhoto('data:image/jpeg;base64,AAAA')).toBe(false)
  expect(isUploadedPhoto(null)).toBe(false)
  const real = { image_url: 'data:real', title: '', creator: null, creator_url: null, license: 'by', license_version: null, license_url: null, landing: '' }
  const dish = (image_url: string) => ({ name: 'x', image_url, real_photo: real })
  expect(dishPhotoUrl(dish(uploaded), { photo_source: 'real' })).toBe(uploaded)
  expect(dishPhotoUrl(dish('data:image/jpeg;base64,AAAA'), { photo_source: 'real' })).toBe('data:real')
})
