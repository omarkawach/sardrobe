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
