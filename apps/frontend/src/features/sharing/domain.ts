import type { OutfitRole } from '../outfits/domain'

export type ShareScope = 'closet' | 'wardrobe' | 'outfits' | 'outfit'
export type ShareLink = {
  id: string
  anonymous: boolean
  feedbackEnabled: boolean
  scope: ShareScope
  outfitId: string | null
  path: string
  createdAt: string
  updatedAt: string
}
export type SharedPiece = {
  id: string
  name: string
  category: string
  description: string | null
  subcategory: string | null
  season: string | null
  color: string | null
  media: { url: string; width: number | null; height: number | null } | null
}
export function matchesSharedPieceSearch(piece: SharedPiece, query: string) {
  return [piece.name, piece.description, piece.category, piece.subcategory, piece.color, piece.season]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase())
}
export type SharedLook = {
  id: string
  name: string
  description: string | null
  season: string | null
  occasion: string | null
  items: (SharedPiece & { role: OutfitRole; x: number | null; y: number | null; scale: number; rotation: number; zIndex: number })[]
}
export type SharedCollection = {
  feedbackEnabled: boolean
  scope: ShareScope
  title: string
  displayName: string
  caption: string
  items: SharedPiece[]
  outfits: SharedLook[]
}
export async function sharingRequest<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method, signal, credentials: 'same-origin', cache: 'no-store',
    ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) {
    const message = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' ? result.error : 'Could not update sharing. Please try again.'
    throw new Error(message)
  }
  return result as T
}

export type FeedbackTarget = { type: 'gallery' | 'item' | 'outfit'; id?: string; name?: string }
export type ReviewAction = 'approve' | 'decline' | 'resolve' | 'reopen' | 'send'
export type VisitorFeedback = {
  reviewStatus: 'pending' | 'approved' | 'declined' | 'resolved'
  replies?: Array<{ id: string; body: string; createdAt: string; author?: 'owner' | 'visitor'; authorName?: string }>
  ownerReply: string | null; repliedAt: string | null; reviewedAt: string | null; approvedOutfitId?: string | null
  id: string; authorName: string; body: string; createdAt: string
  targetType: FeedbackTarget['type']; targetId: string | null; targetName: string | null
  context: SharedPiece | SharedLook | null
  suggestion: { name: string; unavailableItems: number; items: SharedLook['items'] } | null
}
export type FeedbackPage = { feedback: VisitorFeedback[]; nextCursor: string | null; feedbackEnabled?: boolean }
