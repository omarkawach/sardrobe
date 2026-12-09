import { relations, sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { user } from './auth-schema'
import { outfits } from './wardrobe-schema'

export const shareLinks = sqliteTable('share_links', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  token: text('token').notNull(),
  scope: text('scope', { enum: ['closet', 'wardrobe', 'outfits', 'outfit'] }).notNull(),
  target: text('target').notNull(),
  outfitId: text('outfit_id').references(() => outfits.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  displayName: text('display_name').notNull(),
  caption: text('caption').notNull().default(''),
  feedbackEnabled: integer('feedback_enabled', { mode: 'boolean' }).notNull().default(true),
  anonymous: integer('anonymous', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`),
}, (table) => [
  uniqueIndex('share_links_token_uidx').on(table.token),
  uniqueIndex('share_links_user_target_uidx').on(table.userId, table.target),
  index('share_links_user_id_idx').on(table.userId),
])

export const shareLinkRelations = relations(shareLinks, ({ one }) => ({
  user: one(user, { fields: [shareLinks.userId], references: [user.id] }),
  outfit: one(outfits, { fields: [shareLinks.outfitId], references: [outfits.id] }),
}))

export const shareFeedback = sqliteTable('share_feedback', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  shareLinkId: text('share_link_id').references(() => shareLinks.id, { onDelete: 'set null' }),
  requestId: text('request_id').notNull(),
  authorName: text('author_name').notNull(),
  body: text('body').notNull(),
  targetType: text('target_type', { enum: ['gallery', 'item', 'outfit'] }).notNull(),
  targetId: text('target_id'),
  reviewStatus: text('review_status', { enum: ['pending', 'approved', 'declined', 'resolved'] }).notNull().default('pending'),
  ownerReply: text('owner_reply'),
  replyMessages: text('reply_messages', { mode: 'json' }).$type<Array<{ id: string; body: string; createdAt: string; author?: 'owner' | 'visitor'; authorName?: string }>>().notNull().default([]),
  repliedAt: integer('replied_at', { mode: 'timestamp_ms' }),
  reviewedAt: integer('reviewed_at', { mode: 'timestamp_ms' }),
  approvedOutfitId: text('approved_outfit_id').references(() => outfits.id, { onDelete: 'set null' }),
  suggestionName: text('suggestion_name'),
  suggestionItems: text('suggestion_items', { mode: 'json' }).$type<Array<{ itemId: string; role: 'top' | 'bottom' | 'outerwear' | 'shoes' | 'bag' | 'belt' | 'accessories'; x: number; y: number; scale: number; rotation: number; zIndex: number }>>(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`),
}, (table) => [
  uniqueIndex('share_feedback_link_request_uidx').on(table.shareLinkId, table.requestId),
  index('share_feedback_link_created_idx').on(table.shareLinkId, table.createdAt, table.id),
  index('share_feedback_user_created_idx').on(table.userId, table.createdAt, table.id),
  index('share_feedback_user_status_idx').on(table.userId, table.reviewStatus, table.createdAt, table.id),
])
