import { Button } from '@sardrobe/react-components'
import { FlipHorizontal2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cleanCutout, readCutout, repairCutout, type SavedCutout } from './cleanup'
import type { CutoutState } from './domain'
import { blobToWebp, replacementCutout } from './import-processing'

type Result = Omit<CutoutState, 'url'>
type Props = {
  target: SavedCutout
  onClose: () => void
  onApply: (result: Result) => Promise<void>
}

export function CutoutCleanup({ target, onClose, onApply }: Props) {
  const [preview, setPreview] = useState<Result | null>(null)
  const [url, setUrl] = useState('')
  const [flipped, setFlipped] = useState(false)
  const [beforeRepair, setBeforeRepair] = useState<{ preview: Result | null } | null>(null)
  const [repairNote, setRepairNote] = useState('')
  const [hint, setHint] = useState('')
  const [outfitDetected, setOutfitDetected] = useState(false)
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const changed = Boolean(preview || flipped)

  useEffect(() => {
    panel.current?.focus()
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setBusy(false)
      setError('The clothing check timed out. Your image is unchanged.')
    }, 60000)
    cleanCutout(target, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (result) {
          setPreview(result.preview)
          setOutfitDetected(result.outfitDetected ?? false)
          setHint(result.hint ?? '')
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Couldn’t check this photo. Your image is unchanged.')
      })
      .finally(() => {
        window.clearTimeout(timeout)
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [target])

  useEffect(() => {
    if (!preview) {
      setUrl('')
      return
    }
    const next = URL.createObjectURL(preview.file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [preview])

  async function choose(file: File) {
    setBusy(true)
    setError('')
    try {
      const replacement = await replacementCutout(file)
      if (!replacement) {
        setError('Choose a transparent PNG or WebP up to 12 MB.')
        return
      }
      setPreview(replacement)
      setOutfitDetected(false)
      setHint('')
      setFlipped(false)
      setBeforeRepair(null)
      setRepairNote('')
    } catch {
      setError('Couldn’t read that image. Choose another cutout.')
    } finally {
      setBusy(false)
    }
  }

  async function repair() {
    if (busy || saving) return
    setError('')
    if (beforeRepair) {
      setPreview(beforeRepair.preview)
      setBeforeRepair(null)
      setRepairNote('')
      return
    }
    setBusy(true)
    try {
      const repaired = await repairCutout(preview?.file ?? (await readCutout(target)))
      if (!repaired) {
        setRepairNote('No small gaps found. Your cutout is unchanged.')
        return
      }
      setBeforeRepair({ preview })
      setPreview(repaired.result)
      setRepairNote(
        repaired.sleeve
          ? 'Part of the opposite sleeve was mirrored. Check the shape and pattern.'
          : 'Small gaps were filled from nearby fabric. Check the result.',
      )
    } catch {
      setError('Couldn’t repair this cutout. The preview is unchanged.')
    } finally {
      setBusy(false)
    }
  }

  async function apply() {
    if (!changed || saving || busy) return
    setSaving(true)
    setError('')
    try {
      const result = flipped
        ? await blobToWebp(preview?.file ?? (await readCutout(target)), 'clothing', { flip: true })
        : preview
      if (!result) return
      await onApply(result)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t apply the cutout.')
      setSaving(false)
    }
  }

  return (
    <section className="saved-cutout" aria-label="Edit cutout" ref={panel} tabIndex={-1}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          if (!saving) onClose()
        }
      }}
    >
      <p role="status">
        {busy
          ? 'Preparing your image…'
          : hint ||
            (changed
              ? 'Compare the images before replacing the cutout.'
              : 'Flip the image or choose a different cutout.')}
      </p>
      <div className={changed ? 'cleanup-comparison' : 'cleanup-comparison cleanup-comparison--single'}>
        <figure>
          {changed && <figcaption>Current cutout</figcaption>}
          <img src={target.url} alt="Current clothing cutout" />
        </figure>
        {changed && (
          <figure>
            <figcaption>Preview</figcaption>
            <img
              src={preview ? url || undefined : target.url}
              alt="Proposed clothing cutout"
              style={{ transform: flipped ? 'scaleX(-1)' : undefined }}
            />
          </figure>
        )}
      </div>
      {error && (
        <p className="share-error" role="alert">
          {error}
        </p>
      )}
      <div className="cleanup-options">
        {!outfitDetected && (
          <Button
            type="button"
            size="sm"
            color="neutral"
            variant="outline"
            aria-pressed={flipped}
            disabled={busy || saving}
            onClick={() => setFlipped(!flipped)}
          >
            <FlipHorizontal2 size={16} aria-hidden="true" /> Flip horizontally
          </Button>
        )}
        <input
          hidden
          ref={picker}
          type="file"
          accept="image/png,image/webp"
          aria-label="Replacement cutout"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void choose(file)
          }}
        />
        <Button
          type="button"
          size="sm"
          color="neutral"
          variant="outline"
          disabled={busy || saving}
          onClick={() => picker.current?.click()}
        >
          Choose replacement
        </Button>
      </div>
      {!outfitDetected && (
        <details>
          <summary>More options</summary>
          <div className="cleanup-options">
            <Button
              type="button"
              size="sm"
              color="neutral"
              variant="outline"
              disabled={busy || saving}
              onClick={repair}
            >
              {beforeRepair ? 'Undo repair' : 'Fill gaps'}
            </Button>
          </div>
        </details>
      )}
      {repairNote && (
        <p className="share-message" role="status">
          {repairNote}
        </p>
      )}
      {changed && (
        <p className="share-dialog__description">
          This replaces the saved image in your wardrobe, outfits and shared views. It can’t be undone.
        </p>
      )}
      <div className="cleanup-options">
        <Button type="button" size="sm" color="neutral" variant="outline" disabled={saving} onClick={onClose}>
          {changed || busy ? 'Cancel' : 'Back to details'}
        </Button>
        {changed && (
          <Button
            type="button"
            size="sm"
            disabled={Boolean(preview && !url) || busy || saving}
            onClick={apply}
          >
            {saving ? 'Applying…' : 'Replace cutout'}
          </Button>
        )}
      </div>
    </section>
  )
}
