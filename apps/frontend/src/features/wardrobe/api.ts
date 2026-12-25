import type { CreateItemResponse, WardrobeFormState, WardrobeItem } from './domain'

export async function fetchWardrobeCatalog(signal?: AbortSignal) {
  const response = await fetch('/api/wardrobe/items', { signal })

  if (!response.ok) {
    return null
  }

  return await response.json() as { items: WardrobeItem[]; stylePreference?: string }
}

export async function fetchWardrobeItems(signal?: AbortSignal) {
  return (await fetchWardrobeCatalog(signal))?.items ?? null
}

export async function saveStylePreference(stylePreference: string) {
  const response = await fetch('/api/me/style', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ stylePreference }),
  })
  if (!response.ok) throw new Error('Couldn’t save your style. Try again.')
  const saved = await response.json() as { stylePreference: string | null }
  return saved.stylePreference ?? ''
}

export async function persistWardrobeDraft({
  cutout,
  form,
}: {
  cutout: { file: File; width: number; height: number }
  form: WardrobeFormState
}) {
  const formData = new FormData()
  formData.set('cutout', cutout.file)
  formData.set('width', String(cutout.width))
  formData.set('height', String(cutout.height))

  for (const [key, value] of Object.entries(form)) {
    formData.set(key, value)
  }

  const response = await fetch('/api/wardrobe/items', {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(payload?.error || 'Could not save this item.')
  }

  return (await response.json()) as CreateItemResponse
}

export async function fetchWardrobeItem(itemId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/wardrobe/items/${encodeURIComponent(itemId)}`, { signal })

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(payload?.error || 'Could not load this item.')
  }

  const payload = (await response.json()) as { item: WardrobeItem }
  return payload.item
}

export async function updateWardrobeItem(itemId: string, form: WardrobeFormState) {
  const response = await fetch(`/api/wardrobe/items/${itemId}`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      name: form.name,
      category: form.category,
      subcategory: form.subcategory,
      color: form.color,
      description: form.description,
      occasion: form.occasion,
      season: form.season,
      notes: form.notes,
    }),
  })

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(payload?.error || 'Could not save changes.')
  }

  const payload = (await response.json()) as { item: WardrobeItem }
  return payload.item
}

export async function replaceCutout(itemId: string, mediaId: string, file: File) {
  const body = new FormData()
  body.set('cutout', file)
  body.set('mediaId', mediaId)
  const response = await fetch(`/api/wardrobe/items/${encodeURIComponent(itemId)}/cutout`, { method: 'PUT', body })
  if (response.status === 409) throw new Error('The cutout changed. Reopen the item and try again.')
  if (!response.ok) throw new Error('Couldn’t replace this cutout. Please try again.')
  const { item } = await response.json() as { item: WardrobeItem | null }
  if (!item) throw new Error('This item is no longer available.')
  return item
}

export async function deleteWardrobeItem(itemId: string) {
  const response = await fetch(`/api/wardrobe/items/${itemId}`, {
    method: 'DELETE',
  })

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(payload?.error || 'Could not delete this item.')
  }
}
