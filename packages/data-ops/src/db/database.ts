import { drizzle } from 'drizzle-orm/d1'
import * as schema from '../auth-schema'

let db: ReturnType<typeof drizzle<typeof schema>>

export function initDatabase(bindingDb: D1Database) {
  // Reuse Drizzle's relation metadata while this Worker has the same D1 binding.
  if (db?.$client === bindingDb) return
  db = drizzle(bindingDb, { schema })
}

export function getDb() {
  if (!db) {
    throw new Error('Database not initialized')
  }

  return db
}
