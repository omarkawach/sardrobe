import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle } from '@sardrobe/react-components'
import { FlipHorizontal2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cleanCutout, readCutout, repairCutout, type CleanupTarget } from './cleanup'
import type { CutoutState } from './domain'
import { blobToWebp, inspectPhoto, maxSourceFileBytes } from './import-processing'

type Result = Omit<CutoutState, 'url'>
type Props = {
  target: CleanupTarget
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
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const saved = target.kind === 'item'

  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setBusy(false)
      setError('Cleanup timed out. Try again or choose a replacement.')
    }, 60000)
    cleanCutout(target, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (result) {
        setPreview(result.preview)
        setHint(result.hint ?? '')
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError('Couldn’t clean up this photo. Check your connection and try again.')
    }).finally(() => {
      window.clearTimeout(timeout)
      if (!controller.signal.aborted) setBusy(false)
    })
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [target])

  useEffect(() => {
    if (!preview) return
    const next = URL.createObjectURL(preview.file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [preview])

  async function choose(file: File) {
    setBusy(true)
    setError('')
    try {
      if (file.size > maxSourceFileBytes || !['image/png', 'image/webp'].includes(file.type) || !(await inspectPhoto(file)).precut) {
        setError('Choose a transparent PNG or WebP up to 12 MB.')
        return
      }
      setPreview(await blobToWebp(file, file.name))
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
      const repaired = await repairCutout(preview?.file ?? await readCutout(target))
      if (!repaired) {
        setRepairNote('No matching sleeve or small gaps found. Try another photo with the whole item visible.')
        return
      }
      setBeforeRepair({ preview })
      setPreview(repaired.result)
      setRepairNote(repaired.sleeve
        ? 'Part of the opposite sleeve was mirrored. Check the shape and pattern.'
        : 'Small gaps were filled from nearby fabric. Check the result.')
    } catch {
      setError('Couldn’t repair this cutout. The preview is unchanged.')
    } finally {
      setBusy(false)
    }
  }

  async function apply() {
    if (!preview || saving || busy) return
    setSaving(true)
    setError('')
    try {
      const result = flipped ? await blobToWebp(preview.file, 'clothing', { flip: true }) : preview
      await onApply(result)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t apply the cutout.')
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup className="share-dialog cleanup-dialog">
          <div className="share-dialog__header">
            <div className="share-dialog__heading">
              <DialogTitle>Clean up cutout</DialogTitle>
              <div className="share-dialog__header-actions">
                <Button type="button" variant="ghost" color="neutral" size="icon" aria-label="Close cleanup" disabled={saving} onClick={onClose}>
                  <X size={18} aria-hidden="true" />
                </Button>
              </div>
            </div>
            <DialogDescription className="share-dialog__description">
              {hint || 'Check sleeves and edges. Cleanup can’t separate layers or recover hidden fabric.'}
            </DialogDescription>
          </div>
          <div className="share-dialog__body">
            <div className="cleanup-comparison">
              <figure>
                <figcaption>{target.kind === 'draft' && target.prepared ? 'Before cleanup' : 'Current cutout'}</figcaption>
                <img src={target.url} alt="Current clothing cutout" />
              </figure>
              <figure>
                <figcaption>Preview</figcaption>
                {busy ? <span role="status">Preparing preview…</span> : preview && url ? (
                  <img src={url} alt="Proposed clothing cutout" style={{ transform: flipped ? 'scaleX(-1)' : undefined }} />
                ) : <span role="status">{error ? 'No preview' : 'No wearer detected. Try a repair or choose a replacement.'}</span>}
              </figure>
            </div>
            {error && <p className="share-error" role="alert">{error}</p>}
            <div className="cleanup-options">
              <Button type="button" size="sm" color="neutral" variant="outline"
                disabled={busy || saving} onClick={repair}>
                {beforeRepair ? 'Undo repair' : 'Try repair'}
              </Button>
              <input hidden ref={picker} type="file" accept="image/png,image/webp" aria-label="Replacement cutout"
                onChange={event => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ''
                  if (file) void choose(file)
                }} />
              <Button type="button" size="sm" color="neutral" variant="outline" disabled={busy || saving} onClick={() => picker.current?.click()}>
                Choose replacement
              </Button>
              {preview && <Button type="button" size="sm" color="neutral" variant="outline" aria-pressed={flipped}
                disabled={busy || saving} onClick={() => setFlipped(!flipped)}>
                <FlipHorizontal2 size={16} aria-hidden="true" /> Flip horizontally
              </Button>}
            </div>
            {repairNote && <p className="share-message" role="status">{repairNote}</p>}
            <details className="cleanup-rebuild">
              <summary>Missing part of the garment?</summary>
              <p>
                <a href={target.url} download="cutout.webp">Download the cutout</a> and ask an image editor like ChatGPT
                to recreate the garment laid flat on a transparent background. Check any details it guessed,
                then choose the PNG or WebP as a replacement. Only share photos you’re comfortable sending.
              </p>
            </details>
            <p className="share-dialog__description">
              {saved ? 'This replaces the saved image in your wardrobe, outfits and shared views. It can’t be undone.' : 'Only this draft changes. Your original photo stays on this device.'}
            </p>
          </div>
          <div className="share-dialog__footer">
            <Button type="button" size="sm" color="neutral" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="button" size="sm" disabled={!preview || !url || busy || saving} onClick={apply}>
              {saving ? 'Applying…' : saved ? 'Replace cutout' : 'Use cutout'}
            </Button>
          </div>
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  )
}
