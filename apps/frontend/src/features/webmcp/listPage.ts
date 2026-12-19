// Continue after the last returned ID so a new upload cannot shift subsequent pages.
export function listPage<T extends { id: string }>(matches: T[], cursor: unknown, limit: number) {
  const start = cursor === undefined ? 0 : matches.findIndex((row) => row.id === cursor) + 1
  if (cursor !== undefined && !start) throw new Error('List changed or invalid cursor. Restart the search.')
  const rows = matches.slice(start, start + limit)
  const count = rows.length
  const totalMatches = matches.length
  const nextCursor = start + count < totalMatches ? rows[count - 1].id : null
  return { rows, count, totalMatches, nextCursor }
}
