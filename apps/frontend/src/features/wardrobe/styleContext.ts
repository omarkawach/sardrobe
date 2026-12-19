import { createContext } from 'react'

export const StyleContext = createContext<{
  preference: string | undefined
  edit: () => void
} | null>(null)
