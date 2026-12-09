import { Button } from '@sardrobe/react-components'
import { ArrowLeft } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { FeedbackEntries } from './FeedbackPanel'
import { FeedbackThumbnail } from './FeedbackMedia'

export function FeedbackInbox(props: ComponentProps<typeof FeedbackEntries>) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const detail = useRef<HTMLDivElement>(null)
  const triggers = useRef(new Map<string, HTMLButtonElement>())
  const selected = props.entries.find(entry => entry.id === selectedId) ?? props.entries[0]
  const previousSelection = useRef<string | null>(null)
  const explicitlySelected = props.entries.some(entry => entry.id === selectedId)
  useLayoutEffect(() => {
    if (selectedId === previousSelection.current) return
    const previous = previousSelection.current
    previousSelection.current = selectedId
    if (selectedId && explicitlySelected) detail.current?.focus()
    else if (previous) (triggers.current.get(previous) ?? triggers.current.values().next().value)?.focus()
  }, [selectedId, explicitlySelected])
  useEffect(() => {
    if (selectedId && !explicitlySelected && !props.busyId) {
      setSelectedId(null)
    }
  }, [selectedId, explicitlySelected, props.busyId])
  if (!selected) return null
  return <div className="owner-comment-inbox" data-thread-open={explicitlySelected}>
    <nav className="owner-comment-threads" aria-label="Comment threads">
      {props.entries.map(entry => {
        const name = entry.suggestion?.name ?? entry.context?.name ?? entry.targetName ?? 'General comment'
        return <button type="button" key={entry.id} ref={element => { if (element) triggers.current.set(entry.id, element); else triggers.current.delete(entry.id) }}
          className="owner-comment-thread" aria-current={selected.id === entry.id ? 'true' : undefined}
          onClick={() => { if (selectedId === entry.id) detail.current?.focus(); else setSelectedId(entry.id) }}>
          {entry.suggestion || entry.context ? <span className="owner-comment-thread__image"><FeedbackThumbnail entry={entry} /></span> : null}
          <span className="owner-comment-thread__text"><span className="owner-comment-thread__name">{name}</span><span className="owner-comment-thread__author">{entry.authorName}</span><span className="owner-comment-thread__snippet">{entry.body}</span></span>
        </button>
      })}
    </nav>
    <div className="owner-comment-conversation" aria-label="Conversation" role="region" ref={detail} tabIndex={-1}>
      <Button type="button" size="xs" variant="outline" color="neutral" className="owner-comment-back" onClick={() => setSelectedId(null)}><ArrowLeft size={14} aria-hidden="true" />Comments</Button>
      <FeedbackEntries {...props} entries={[selected]} />
    </div>
  </div>
}
