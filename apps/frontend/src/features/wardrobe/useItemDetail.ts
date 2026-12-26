import { useEffect, useRef, useState } from 'react'
import { deleteWardrobeItem, fetchWardrobeItem, updateWardrobeItem } from './api'
import {
  formFromItem,
  formatItemDate,
  initialFormState,
  SUBCATEGORIES_BY_CATEGORY,
  type DetailState,
  type WardrobeFormState,
  type WardrobeItem,
} from './domain'

export function useItemDetail({
  applyItemUpdate,
  removeItem,
}: {
  applyItemUpdate: (item: WardrobeItem) => void
  removeItem: (itemId: string) => void
}) {
  const [selectedItem, setSelectedItem] = useState<WardrobeItem | null>(null)
  const [editForm, setEditForm] = useState<WardrobeFormState>(initialFormState)
  const [detailState, setDetailState] = useState<DetailState>('idle')
  const [detailMessage, setDetailMessage] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const loading = useRef<AbortController | null>(null)
  useEffect(() => () => loading.current?.abort(), [])

  function applySelectedItemUpdate(item: WardrobeItem) {
    applyItemUpdate(item)
    setSelectedItem(item)
    setEditForm(formFromItem(item))
  }

  function showAgentItemUpdate(item: WardrobeItem) {
    loading.current?.abort()
    applySelectedItemUpdate(item)
    setDetailState('idle')
    setDetailMessage('Updated by agent.')
    setConfirmingDelete(false)
  }

  function applyCutout(item: WardrobeItem) {
    applyItemUpdate(item)
    // Keep unsaved label edits in the open form.
    setSelectedItem(current => current?.id === item.id ? item : current)
  }

  function removeAgentDeletedItem(itemId: string) {
    removeItem(itemId)

    if (selectedItem?.id === itemId) {
      closeItemDialog()
    }
  }

  function updateEditForm(key: keyof WardrobeFormState, value: string) {
    if (detailState === 'idle') setDetailMessage('')
    setEditForm((current) => {
      const next = { ...current, [key]: value }
      if (key === 'category') {
        const allowed = SUBCATEGORIES_BY_CATEGORY[value] ?? []
        if (next.subcategory && !allowed.includes(next.subcategory)) {
          next.subcategory = ''
        }
      }
      return next
    })
    setConfirmingDelete(false)
  }

  function closeItemDialog() {
    loading.current?.abort()
    setSelectedItem(null)
    setDetailState('idle')
    setDetailMessage('')
    setConfirmingDelete(false)
  }

  // Standalone cutout previews already have the exact media ID and URL.
  // Fetch the full record only when opening the editable details.
  function openPreview(item: WardrobeItem) {
    loading.current?.abort()
    setSelectedItem(item)
    setEditForm(formFromItem(item))
    setDetailState('idle')
    setDetailMessage('')
    setConfirmingDelete(false)
  }

  async function openItem(item: WardrobeItem) {
    openPreview(item)
    const controller = new AbortController()
    loading.current = controller
    setDetailState('loading')
    setDetailMessage('Loading clothing details...')

    try {
      const nextItem = await fetchWardrobeItem(item.id, controller.signal)
      if (controller.signal.aborted) return
      applySelectedItemUpdate(nextItem)
      setDetailState('idle')
      setDetailMessage('')
    } catch (error) {
      if (controller.signal.aborted) return
      setDetailState('error')
      setDetailMessage(error instanceof Error ? error.message : 'Could not load this item.')
    } finally {
      if (loading.current === controller) loading.current = null
    }
  }

  async function saveSelectedItem() {
    if (!selectedItem) return

    if (!editForm.name.trim() || !editForm.category.trim()) {
      setDetailState('error')
      setDetailMessage('Name and category are required.')
      return
    }

    setDetailState('saving')
    setDetailMessage('Saving changes...')
    setConfirmingDelete(false)

    try {
      const item = await updateWardrobeItem(selectedItem.id, editForm)
      applySelectedItemUpdate(item)
      setDetailState('idle')
      setDetailMessage('Saved.')
    } catch (error) {
      setDetailState('error')
      setDetailMessage(error instanceof Error ? error.message : 'Could not save changes.')
    }
  }

  async function deleteSelectedItem() {
    if (!selectedItem) return

    if (!confirmingDelete) {
      setConfirmingDelete(true)
      setDetailState('idle')
      setDetailMessage('')
      return
    }

    setDetailState('deleting')
    setDetailMessage('Deleting item...')

    try {
      await deleteWardrobeItem(selectedItem.id)
      removeItem(selectedItem.id)
      closeItemDialog()
    } catch (error) {
      setDetailState('error')
      setDetailMessage(error instanceof Error ? error.message : 'Could not delete this item.')
    }
  }

  const selectedCreatedDate = selectedItem ? formatItemDate(selectedItem.createdAt) : null
  const selectedUpdatedDate = selectedItem ? formatItemDate(selectedItem.updatedAt) : null

  return {
    applyCutout,
    closeItemDialog,
    confirmingDelete,
    deleteSelectedItem,
    detailMessage,
    detailState,
    editForm,
    openItem,
    openPreview,
    removeAgentDeletedItem,
    saveSelectedItem,
    selectedCreatedDate,
    selectedItem,
    selectedUpdatedDate,
    setConfirmingDelete,
    setDetailMessage,
    showAgentItemUpdate,
    updateEditForm,
  }
}
