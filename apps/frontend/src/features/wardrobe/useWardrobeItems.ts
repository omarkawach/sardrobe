import { useEffect, useState } from 'react'
import { fetchWardrobeCatalog, fetchWardrobeItems } from './api'
import type { WardrobeItem } from './domain'

export function useWardrobeItems() {
  const [items, setItems] = useState<WardrobeItem[]>([])
  const [stylePreference, setStylePreference] = useState<string>()
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let active = true

    async function loadItems() {
      try {
        const catalog = await fetchWardrobeCatalog()
        if (active && catalog) {
          setItems(catalog.items)
          setStylePreference(catalog.stylePreference ?? '')
        }
      } finally {
        if (active) {
          setIsLoading(false)
        }
      }
    }

    void loadItems()

    return () => {
      active = false
    }
  }, [])

  async function refreshItems() {
    const nextItems = await fetchWardrobeItems()

    if (nextItems) {
      setItems(nextItems)
    }
  }

  function applyItemUpdate(item: WardrobeItem) {
    setItems((current) => {
      const exists = current.some((existing) => existing.id === item.id)

      if (!exists) {
        return [item, ...current]
      }

      return current.map((existing) => (existing.id === item.id ? item : existing))
    })
  }

  function removeItem(itemId: string) {
    setItems((current) => current.filter((item) => item.id !== itemId))
  }

  return {
    items,
    isLoading,
    stylePreference,
    setStylePreference,
    refreshItems,
    applyItemUpdate,
    removeItem,
  }
}
