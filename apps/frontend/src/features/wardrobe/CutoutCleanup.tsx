import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle } from '@sardrobe/react-components'
import { FlipHorizontal2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cleanCutout, readCutout, reconstructShirt, repairCutout, type CleanupTarget } from './cleanup'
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
  const [compare, setCompare] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [beforeRepair, setBeforeRepair] = useState<{ preview: Result | null; generated?: boolean } | null>(null)
  const [repairNote, setRepairNote] = useState('')
  const [hint, setHint] = useState('')
  const [outfitDetected, setOutfitDetected] = useState(false)
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const generating = useRef<AbortController | null>(null)
  const flatLay = target.kind === 'draft' && target.reconstruct
  const generated = Boolean(beforeRepair?.generated)
  const saved = target.kind === 'item'

  async function reconstruct(source: Result) {
    const controller = new AbortController()
    generating.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await reconstructShirt(source.file, controller.signal)
      if (controller.signal.aborted) return
      setBeforeRepair({ preview: source, generated: true })
      setPreview(result)
      setFlipped(true)
      setRepairNote('The opposite sleeve was mirrored and gaps were filled from nearby fabric. Check the trim, lettering and logos.')
    } catch {
      if (!controller.signal.aborted) {
        setError('Couldn’t reconstruct this shirt. The cutout is unchanged.')
      }
    } finally {
      if (!controller.signal.aborted) {
        generating.current = null
        setBusy(false)
      }
    }
  }

  useEffect(() => {
    if (target.kind === 'draft' && target.prepared && target.reconstruct) {
      void reconstruct(target.prepared)
      return () => generating.current?.abort()
    }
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
        setOutfitDetected(result.outfitDetected ?? false)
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
      generating.current?.abort()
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
    setCompare(false)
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
    setCompare(false)
    if (beforeRepair) {
      if (beforeRepair.generated) setFlipped(false)
      setPreview(beforeRepair.preview)
      setBeforeRepair(null)
      setRepairNote('')
      return
    }
    if (preview?.canReconstruct) return reconstruct(preview)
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
    if (!preview || saving || busy || compare) return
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
              <DialogTitle>{flatLay ? 'Reconstruct shirt' : 'Clean up cutout'}</DialogTitle>
              <div className="share-dialog__header-actions">
                <Button type="button" variant="ghost" color="neutral" size="icon" aria-label="Close cleanup" disabled={saving} onClick={onClose}>
                  <X size={18} aria-hidden="true" />
                </Button>
              </div>
            </div>
            <DialogDescription className="share-dialog__description">
              {generated ? 'Compare the reconstruction with your cutout before approving it.'
                : flatLay ? 'Rebuilding the shirt from the visible fabric on this device.'
                : hint || 'Check the edges and any details hidden by hands or a phone.'}
            </DialogDescription>
          </div>
          <div className="share-dialog__body">
            {flatLay && target.prepared ? (
              <div className="cleanup-comparison cleanup-comparison--shirt">
                <figure>
                  {busy || !url || compare
                    ? <img src={target.prepared.url} alt="Current clothing cutout" />
                    : <img src={url} alt="Proposed clothing cutout" style={{ transform: flipped ? 'scaleX(-1)' : undefined }} />}
                </figure>
                {busy && <p className="share-message" role="status">Reconstructing on this device…</p>}
                {preview && !busy && <div className="cleanup-options">
                  <Button type="button" size="sm" color="neutral" variant="outline" aria-pressed={compare}
                    disabled={saving} onClick={() => setCompare(!compare)}>
                    {compare ? 'Show preview' : 'Show cutout'}
                  </Button>
                  <Button type="button" size="sm" color="neutral" variant="outline" aria-pressed={flipped}
                    disabled={saving || compare} onClick={() => setFlipped(!flipped)}>
                    <FlipHorizontal2 size={16} aria-hidden="true" /> Mirror selfie
                  </Button>
                </div>}
                {error && !preview && <Button type="button" size="sm" color="neutral" variant="outline"
                  onClick={() => void reconstruct(target.prepared!)}>Try again</Button>}
              </div>
            ) : (
              <div className="cleanup-comparison">
                <figure>
                  <figcaption>{target.kind === 'draft' && target.prepared ? 'Before cleanup' : 'Current cutout'}</figcaption>
                  <img src={target.url} alt="Current clothing cutout" />
                </figure>
                <figure>
                  <figcaption>Preview</figcaption>
                  {busy ? <span role="status">Preparing preview…</span> : preview && url ? (
                    <img src={url} alt="Proposed clothing cutout" style={{ transform: flipped ? 'scaleX(-1)' : undefined }} />
                  ) : <span role="status">{error || outfitDetected ? 'No preview' : 'No wearer detected. Try a repair or choose a replacement.'}</span>}
                </figure>
              </div>
            )}
            {error && <p className="share-error" role="alert">{error}</p>}
            {!flatLay && <div className="cleanup-options">
              {!outfitDetected && <Button type="button" size="sm" color="neutral" variant="outline"
                disabled={busy || saving} onClick={repair}>
                {beforeRepair ? 'Undo repair' : preview?.canReconstruct ? 'Reconstruct shirt' : 'Try repair'}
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
              {preview && <Button type="button" size="sm" color="neutral" variant="outline" aria-pressed={flipped}
                disabled={busy || saving} onClick={() => setFlipped(!flipped)}>
                <FlipHorizontal2 size={16} aria-hidden="true" /> Flip horizontally
              </Button>}
            </div>}
            {repairNote && <p className="share-message" role="status">{repairNote}</p>}
            <p className="share-dialog__description">
              {saved ? 'This replaces the saved image in your wardrobe, outfits and shared views. It can’t be undone.' : 'Approval updates this draft. Save the item to add it to your wardrobe.'}
            </p>
          </div>
          <div className="share-dialog__footer">
            <Button type="button" size="sm" color="neutral" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="button" size="sm" disabled={!preview || !url || busy || saving || compare} onClick={apply}>
              {saving ? 'Applying…' : saved ? 'Replace cutout' : 'Approve cutout'}
            </Button>
          </div>
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  )
}
