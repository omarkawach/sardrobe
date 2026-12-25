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
  const [outfitDetected, setOutfitDetected] = useState(false)
  const [busy, setBusy] = useState(target.kind === 'item')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const saved = target.kind === 'item'
  const [checkPerson, setCheckPerson] = useState(saved)
  const changed = Boolean(preview || flipped)

  useEffect(() => {
    if (!checkPerson) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setBusy(false)
      setError('The clothing check timed out. Your image is unchanged.')
    }, 60000)
    cleanCutout(target, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (result) {
        setPreview(result.preview)
        setOutfitDetected(result.outfitDetected ?? false)
        setHint(result.hint ?? '')
      } else if (!saved) {
        setHint('No person found. Your cutout is unchanged.')
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError('Couldn’t check this photo. Your image is unchanged.')
    }).finally(() => {
      window.clearTimeout(timeout)
      if (!controller.signal.aborted) setBusy(false)
    })
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [target, checkPerson, saved])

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
      if (file.size > maxSourceFileBytes || !['image/png', 'image/webp'].includes(file.type) || !(await inspectPhoto(file)).precut) {
        setError('Choose a transparent PNG or WebP up to 12 MB.')
        return
      }
      setPreview(await blobToWebp(file, file.name))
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
      const repaired = await repairCutout(preview?.file ?? await readCutout(target))
      if (!repaired) {
        setRepairNote('No small gaps found. Your cutout is unchanged.')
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
    if (!changed || saving || busy) return
    setSaving(true)
    setError('')
    try {
      const result = flipped
        ? await blobToWebp(preview?.file ?? await readCutout(target), 'clothing', { flip: true })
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
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup className="share-dialog cleanup-dialog">
          <div className="share-dialog__header">
            <div className="share-dialog__heading">
              <DialogTitle>Edit cutout</DialogTitle>
              <div className="share-dialog__header-actions">
                <Button type="button" variant="ghost" color="neutral" size="icon" aria-label="Close cutout editor" disabled={saving} onClick={onClose}>
                  <X size={18} aria-hidden="true" />
                </Button>
              </div>
            </div>
            <DialogDescription className="share-dialog__description">
              {hint || (busy ? 'Preparing your image…' : changed ? 'Compare the images before applying the change.' : 'Flip the image or choose a different cutout.')}
            </DialogDescription>
          </div>
          <div className="share-dialog__body">
            <div className={changed ? 'cleanup-comparison' : 'cleanup-comparison cleanup-comparison--single'}>
              <figure>
                {changed && <figcaption>Current cutout</figcaption>}
                <img src={target.url} alt="Current clothing cutout" />
              </figure>
              {changed && (
                <figure>
                  <figcaption>Preview</figcaption>
                  <img src={preview ? url || undefined : target.url} alt="Proposed clothing cutout"
                    style={{ transform: flipped ? 'scaleX(-1)' : undefined }} />
                </figure>
              )}
            </div>
            {error && <p className="share-error" role="alert">{error}</p>}
            <div className="cleanup-options">
              {!outfitDetected && <Button type="button" size="sm" color="neutral" variant="outline" aria-pressed={flipped}
                disabled={busy || saving} onClick={() => setFlipped(!flipped)}>
                <FlipHorizontal2 size={16} aria-hidden="true" /> Flip horizontally
              </Button>}
              <input hidden ref={picker} type="file" accept="image/png,image/webp" aria-label="Replacement cutout"
                onChange={event => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ''
                  if (file) void choose(file)
                }} />
              <Button type="button" size="sm" color="neutral" variant="outline" disabled={busy || saving} onClick={() => picker.current?.click()}>
                Choose replacement
              </Button>
            </div>
            {!outfitDetected && <details>
              <summary>More options</summary>
              <div className="cleanup-options">
                {!checkPerson && !changed && target.kind === 'draft' && !target.shoulderRepaired && <Button type="button" size="sm" color="neutral" variant="outline"
                  disabled={busy || saving} onClick={() => { setError(''); setBusy(true); setCheckPerson(true) }}>
                  Remove person
                </Button>}
                <Button type="button" size="sm" color="neutral" variant="outline" disabled={busy || saving} onClick={repair}>
                  {beforeRepair ? 'Undo repair' : 'Fill gaps'}
                </Button>
              </div>
            </details>}
            {repairNote && <p className="share-message" role="status">{repairNote}</p>}
            {saved && changed && <p className="share-dialog__description">
              This replaces the saved image in your wardrobe, outfits and shared views. It can’t be undone.
            </p>}
          </div>
          <div className="share-dialog__footer">
            <Button type="button" size="sm" color="neutral" variant="outline" disabled={saving} onClick={onClose}>
              {changed || busy ? 'Cancel' : 'Close'}
            </Button>
            {changed && <Button type="button" size="sm" disabled={Boolean(preview && !url) || busy || saving} onClick={apply}>
              {saving ? 'Applying…' : saved ? 'Replace cutout' : 'Apply changes'}
            </Button>}
          </div>
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  )
}
