import { useEffect, useMemo, useRef, useState } from 'react'
import { persistWardrobeDraft } from './api'
import { ClothingDetector, clothingSample } from './cleanup'
import { finishDraftRepair, repairMessage } from './draft-repair'
import { canCheckClothing } from './photo-quality'
import {
  formFromFile,
  SUBCATEGORIES_BY_CATEGORY,
  type ImportDraft,
  type CutoutState,
  type CutoutAction,
  type ImportDraftFilter,
  type ImportMobileView,
  type ImportStatusTone,
  type WardrobeFormState,
} from './domain'
import {
  bitmapToWebp,
  blobToWebp,
  backgroundRemovalProgressLabel,
  canSubmitDraft,
  countDrafts,
  createDraftId,
  draftMatchesFilter,
  draftStatusTone,
  hasRequiredDraftDetails,
  decodeUpload,
  inspectBitmap,
  isSupportedImageFile,
  maxSourceFileBytes,
  nextAvailableDraftFilter,
  BackgroundRemover,
  revokeDraftUrls,
  summarizeDraftCounts,
} from './import-processing'

function withUrl(result: Omit<CutoutState, 'url'>): CutoutState {
  const { file, width, height, shoulderRepaired, sleeveRepaired, unflipped } = result
  return { file, width, height, shoulderRepaired, sleeveRepaired, unflipped, url: URL.createObjectURL(file) }
}

async function flipVersion(version: CutoutState): Promise<Omit<CutoutState, 'url'>> {
  const { file, width, height, unflipped, shoulderRepaired, sleeveRepaired } = version
  const flipped = unflipped ?? await blobToWebp(file, 'clothing', { flip: true })
  return {
    file: flipped.file, width: flipped.width, height: flipped.height,
    shoulderRepaired, sleeveRepaired,
    unflipped: unflipped ? undefined : { file, width, height },
  }
}

export function useImportDrafts(refreshItems: () => Promise<void>, mobile: boolean) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const draftsRef = useRef<ImportDraft[]>([])
  const processingQueueRef = useRef<Promise<void>>(Promise.resolve())
  const detectorRef = useRef<ClothingDetector | null>(null)
  const checking = useRef<{ id: string; controller: AbortController } | null>(null)
  const [drafts, setDrafts] = useState<ImportDraft[]>([])
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null)
  const [draftFilter, setDraftFilter] = useState<ImportDraftFilter>('ready')
  const [importMobileView, setImportMobileView] = useState<ImportMobileView>('gallery')
  const [importMessage, setImportMessage] = useState('')
  const [importMessageTone, setImportMessageTone] = useState<ImportStatusTone>('idle')

  const selectedDraft = useMemo(
    () => drafts.find((draft) => draft.id === selectedDraftId) ?? null,
    [drafts, selectedDraftId],
  )
  const draftCounts = useMemo(() => countDrafts(drafts), [drafts])
  const importSummaryLabel = useMemo(() => summarizeDraftCounts(draftCounts), [draftCounts])
  const importProgressValue =
    drafts.length > 0
      ? Math.round(
          (drafts.reduce((total, draft) => total + draft.progress, 0) / drafts.length) * 100,
        )
      : null
  const importBusy = drafts.some((draft) => draft.status === 'queued' || draft.status === 'processing' || draft.status === 'saving')
  const filteredDrafts = useMemo(() => drafts.filter((draft) => draftMatchesFilter(draft, draftFilter)), [draftFilter, drafts])
  const draftGalleryShouldScroll = filteredDrafts.length > 0
  const selectedDraftCanSubmit = selectedDraft ? canSubmitDraft(selectedDraft) : false
  const selectedDraftHint = getSelectedDraftHint(selectedDraft)
  const selectedDraftTone = selectedDraft ? draftStatusTone(selectedDraft) : 'idle'
  const selectedDraftSubmitLabel =
    selectedDraft?.status === 'saving'
      ? 'Saving...'
      : selectedDraft?.status === 'failed' && selectedDraft.failureStage === 'saving'
        ? 'Retry save'
        : 'Save selected'
  const draftFilters: { value: ImportDraftFilter; label: string; count: number }[] = [
    { value: 'processing', label: 'Processing', count: draftCounts.processing + draftCounts.saving },
    { value: 'ready', label: 'Review', count: draftCounts.ready },
    { value: 'failed', label: 'Failed', count: draftCounts.failed },
  ]

  useEffect(() => {
    if (drafts.length === 0) {
      setSelectedDraftId(null)
      setImportMobileView('gallery')
      return
    }

    const nextFilter = nextAvailableDraftFilter(drafts, draftFilter)

    if (nextFilter !== draftFilter) {
      setDraftFilter(nextFilter)
      return
    }

    const selectedStillExists = selectedDraftId ? drafts.some((draft) => draft.id === selectedDraftId) : false

    if (drafts.length > 0 && !selectedStillExists) {
      setSelectedDraftId(drafts.find((draft) => draftMatchesFilter(draft, nextFilter))?.id ?? drafts[0].id)
    }
  }, [draftFilter, drafts, selectedDraftId])

  useEffect(
    () => () => {
      checking.current?.controller.abort()
      detectorRef.current?.close()
      draftsRef.current.forEach(revokeDraftUrls)
      draftsRef.current = []
    },
    [],
  )

  function updateDrafts(updater: (current: ImportDraft[]) => ImportDraft[]) {
    const nextDrafts = updater(draftsRef.current)
    draftsRef.current = nextDrafts
    setDrafts(nextDrafts)
  }

  // UI and WebMCP use the same draft history. Read the live ref so consecutive
  // tool calls cannot toggle a stale version between React renders.
  async function editDraftCutout(id: string, action: CutoutAction, signal: AbortSignal, revision?: number) {
    signal.throwIfAborted()
    const draft = draftsRef.current.find(candidate => candidate.id === id)
    if (draft?.status !== 'ready' || !draft.cutout || draft.outfitDetected || draft.editingCutout) return null
    const currentRevision = draft.cutoutRevision ?? 0
    if (revision !== undefined && revision !== currentRevision) return null
    function update(changes: Partial<ImportDraft>) {
      updateDrafts(current => current.map(entry => entry.id === id ? { ...entry, ...changes } : entry))
      return draftsRef.current.find(entry => entry.id === id) ?? null
    }
    const cutoutRevision = currentRevision + 1
    if (action !== 'flip') {
      const redo = action === 'redo_repair'
      if (!draft.repair || draft.repair.applied === redo) return null
      return update({
        cutout: draft.repair.alternate,
        cutoutRevision,
        repair: { applied: redo, alternate: draft.cutout },
        message: redo ? repairMessage : 'Repair undone.',
      })
    }

    // Flip both versions together. Undo always switches repairs, never orientation.
    const other = draft.repair?.alternate
    update({ editingCutout: true })
    try {
      const flipped = await flipVersion(draft.cutout)
      signal.throwIfAborted()
      // Decode one at a time to limit memory on mobile.
      const alternate = other ? await flipVersion(other) : undefined
      signal.throwIfAborted()
      const latest = draftsRef.current.find(candidate => candidate.id === id)
      if (latest?.status !== 'ready' || latest.cutout !== draft.cutout) return null
      const cutout = withUrl(flipped)
      const result = update({
        cutout, cutoutRevision, editingCutout: false,
        repair: draft.repair && alternate ? { ...draft.repair, alternate: withUrl(alternate) } : undefined,
      })
      URL.revokeObjectURL(draft.cutout.url)
      if (other) URL.revokeObjectURL(other.url)
      return result
    } finally {
      if (draftsRef.current.some(entry => entry.id === id && entry.editingCutout)) update({ editingCutout: false })
    }
  }

  function updateDraftForm(draftId: string, key: keyof WardrobeFormState, value: string) {
    updateDrafts((current) =>
      current.map((draft) => {
        if (draft.id !== draftId) return draft
        const nextForm = { ...draft.form, [key]: value }
        if (key === 'category') {
          const allowed = SUBCATEGORIES_BY_CATEGORY[value] ?? []
          if (nextForm.subcategory && !allowed.includes(nextForm.subcategory)) {
            nextForm.subcategory = ''
          }
        }
        return { ...draft, form: nextForm }
      }),
    )
  }

  function handleFilesSelected(fileList: FileList | null) {
    const files = Array.from(fileList ?? [])

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }

    if (files.length === 0) {
      return
    }

    const acceptedDrafts: ImportDraft[] = []
    const rejectedMessages: string[] = []

    for (const file of files) {
      if (!isSupportedImageFile(file)) {
        rejectedMessages.push(`${file.name} is not a supported image.`)
        continue
      }

      if (file.size <= 0) {
        rejectedMessages.push(`${file.name} is empty.`)
        continue
      }

      if (file.size > maxSourceFileBytes) {
        rejectedMessages.push(`${file.name} is over 12 MB.`)
        continue
      }

      acceptedDrafts.push({
        id: createDraftId(),
        file,
        fileName: file.name,
        fileSize: file.size,
        originalUrl: URL.createObjectURL(file),
        cutout: null,
        form: formFromFile(file),
        status: 'queued',
        progress: 0,
        failureStage: null,
        message: 'Pending.',
        error: null,
      })
    }

    if (acceptedDrafts.length > 0) {
      updateDrafts((current) => [...acceptedDrafts, ...current])
      setDraftFilter('processing')
      setSelectedDraftId(acceptedDrafts[0].id)
      setImportMobileView(acceptedDrafts.length === 1 ? 'review' : 'gallery')
      enqueueDraftProcessing(acceptedDrafts)
    }

    const addedText = acceptedDrafts.length
      ? `${acceptedDrafts.length} ${acceptedDrafts.length === 1 ? 'photo' : 'photos'} queued.`
      : ''
    const rejectedText = rejectedMessages.length
      ? `${rejectedMessages.length} skipped: ${rejectedMessages.slice(0, 2).join(' ')}`
      : ''

    setImportMessage([addedText, rejectedText].filter(Boolean).join(' '))
    setImportMessageTone(rejectedMessages.length && !acceptedDrafts.length ? 'error' : 'processing')
  }

  function enqueueDraftProcessing(draftsToProcess: ImportDraft[]) {
    processingQueueRef.current = processingQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        let detector = canCheckClothing(navigator) ? (detectorRef.current ??= new ClothingDetector()) : null
        const remover = new BackgroundRemover()
        try {
          for (const draft of draftsToProcess) {
            const latestDraft = draftsRef.current.find((candidate) => candidate.id === draft.id)
            if (latestDraft?.status !== 'queued') continue
            await processDraftFile(draft.id, draft.file, remover, detector, () => {
              detector?.close()
              detector = null
            })
          }
        } finally {
          remover.close()
        }

        const currentDrafts = draftsRef.current
        const hasBusyDraft = currentDrafts.some(
          (draft) => draft.status === 'queued' || draft.status === 'processing' || draft.status === 'saving',
        )

        if (!hasBusyDraft) {
          setImportMessage(currentDrafts.length > 0 ? summarizeDraftCounts(countDrafts(currentDrafts)) : '')
          setImportMessageTone(currentDrafts.some((draft) => draft.status === 'failed') ? 'error' : 'ready')
        }
      })
      .finally(() => detectorRef.current?.closeWhenIdle())
  }

  async function processDraftFile(draftId: string, file: File, remover: BackgroundRemover, detector: ClothingDetector | null, skipChecks: () => void) {
    updateDrafts((current) =>
      current.map((draft) =>
        draft.id === draftId
          ? {
              ...draft,
              status: 'processing',
              progress: 0.01,
              failureStage: null,
              error: null,
              message: 'Preparing cutout...',
            }
          : draft,
      ),
    )
    setImportMessage(`Processing ${file.name}...`)
    setImportMessageTone('processing')

    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await decodeUpload(file, mobile)
      const { precut: hasPrecutAlpha, transparentSample, hint, clothing } = inspectBitmap(bitmap, detector ? clothingSample : undefined)

      if (!draftsRef.current.some((draft) => draft.id === draftId)) {
        return
      }

      const controller = new AbortController()
      checking.current = { id: draftId, controller }
      if (mobile && !hasPrecutAlpha) detector?.close()
      const removal = hasPrecutAlpha
        ? null
        : await remover.remove(bitmap, file.name, mobile, controller.signal, progress => {
          updateDrafts(current => current.map(draft => draft.id === draftId ? {
            ...draft,
            progress: Math.max(draft.progress, progress.ratio * 0.95),
            message: backgroundRemovalProgressLabel(progress),
          } : draft))
        })
      const webp = removal ?? await bitmapToWebp(bitmap, file.name)
      let cleaned = null
      if (detector && clothing && draftsRef.current.some(draft => draft.id === draftId)) {
        updateDrafts(current => current.map(draft => draft.id === draftId
          ? { ...draft, message: 'Checking clothing…', progress: 0.96 } : draft))
        // Timing out the optional detector should not cancel the upload.
        const check = new AbortController()
        const cancel = () => check.abort()
        controller.signal.addEventListener('abort', cancel, { once: true })
        const timeout = setTimeout(cancel, 45000)
        try {
          const useOriginal = hasPrecutAlpha || webp.touchesSide || webp.touchesTopAndBottom
          cleaned = await detector.assess(clothing, file, webp.file, check.signal, useOriginal, transparentSample)
        } catch {
          // Optional inference must never prevent saving the normal cutout.
          cleaned = { result: null, hint: 'Clothing check unavailable. Review the original cutout before saving.' }
          if (draftsRef.current.some(draft => draft.id === draftId)) skipChecks()
          else detector.close()
        } finally {
          clearTimeout(timeout)
          controller.signal.removeEventListener('abort', cancel)
        }
      }
      if (!draftsRef.current.some(draft => draft.id === draftId)) return
      const isolated = cleaned?.result ?? undefined
      if (isolated?.canReconstruct) {
        updateDrafts(current => current.map(draft => draft.id === draftId
          ? { ...draft, message: 'Filling in the missing sleeve…', progress: 0.98 } : draft))
      }
      const { result, previous, message } = await finishDraftRepair({
        base: webp,
        isolated,
        overlay: cleaned ? undefined : removal?.repair,
        mirror: cleaned?.mirror,
        allowFill: (!cleaned || Boolean(isolated)) && !webp.tinySubjectWarning,
        message: cleaned?.hint || (webp.tinySubjectWarning ? 'Tiny subject detected. Try a closer photo.'
          : hint || 'Cutout ready.'),
      }, controller.signal)
      if (!draftsRef.current.some(draft => draft.id === draftId)) return
      const cutout = withUrl(result)
      const repair = previous ? { applied: true, alternate: withUrl(previous) } : undefined

      updateDrafts((current) =>
        current.map((draft) =>
          draft.id === draftId
            ? {
                ...draft,
                cutout,
                outfitDetected: cleaned?.outfitDetected ?? false,
                repair,
                status: 'ready',
                progress: 1,
                failureStage: null,
                error: null,
                message,
              }
            : draft,
        ),
      )
      setImportMessage(`${file.name} is ready.`)
      setImportMessageTone('ready')
    } catch (error) {
      if (!draftsRef.current.some((draft) => draft.id === draftId)) {
        return
      }

      const reason = error instanceof Error ? error.message : 'Background removal failed.'
      updateDrafts((current) =>
        current.map((draft) =>
          draft.id === draftId
            ? {
                ...draft,
                status: 'failed',
                progress: 1,
                failureStage: 'processing',
                error: reason,
                message: reason,
              }
            : draft,
        ),
      )
      setImportMessage(`${file.name} failed. Retry or remove it.`)
      setImportMessageTone('error')
    } finally {
      bitmap?.close()
      checking.current = null
    }
  }

  function retryDraft(draftId: string) {
    const draft = draftsRef.current.find((candidate) => candidate.id === draftId)

    if (!draft) {
      return
    }

    if (draft.failureStage === 'saving' && draft.cutout) {
      void saveDraftById(draftId)
      return
    }

    if (draft.cutout) URL.revokeObjectURL(draft.cutout.url)
    if (draft.repair) URL.revokeObjectURL(draft.repair.alternate.url)

    updateDrafts((current) =>
      current.map((candidate) =>
        candidate.id === draftId
          ? {
              ...candidate,
              cutout: null,
              repair: undefined,
              status: 'queued',
              progress: 0,
              failureStage: null,
              error: null,
              message: 'Pending retry.',
            }
          : candidate,
      ),
    )
    setSelectedDraftId(draftId)
    setImportMessage(`${draft.fileName} queued again.`)
    setImportMessageTone('processing')
    enqueueDraftProcessing([draft])
  }

  function removeDraft(draftId: string) {
    const draft = draftsRef.current.find((candidate) => candidate.id === draftId)

    if (!draft || draft.status === 'saving') {
      return
    }

    if (checking.current?.id === draftId) checking.current.controller.abort()
    revokeDraftUrls(draft)

    const remainingDrafts = draftsRef.current.filter((candidate) => candidate.id !== draftId)
    updateDrafts(() => remainingDrafts)
    setSelectedDraftId(remainingDrafts[0]?.id ?? null)
    setImportMessage(remainingDrafts.length > 0 ? `${draft.fileName} removed.` : '')
    setImportMessageTone(remainingDrafts.some((candidate) => candidate.status === 'failed') ? 'error' : 'ready')
  }

  function changeDraftFilter(nextFilter: ImportDraftFilter) {
    if (!draftsRef.current.some((draft) => draftMatchesFilter(draft, nextFilter))) {
      return
    }

    setDraftFilter(nextFilter)

    const nextSelectedDraft = draftsRef.current.find((draft) => draftMatchesFilter(draft, nextFilter))
    setSelectedDraftId(nextSelectedDraft?.id ?? null)
  }

  function revealAgentDraftUpdate(draftId: string) {
    const draft = draftsRef.current.find((candidate) => candidate.id === draftId)
    if (!draft) return

    const nextFilter: ImportDraftFilter =
      draft.status === 'failed'
        ? 'failed'
        : draft.status === 'ready'
          ? 'ready'
          : 'processing'

    setDraftFilter(nextFilter)
    setSelectedDraftId(draftId)
    setImportMobileView('review')
    setImportMessage('Draft updated by agent.')
    setImportMessageTone(draft.status === 'failed' ? 'error' : 'ready')
  }

  function revealAgentDraftList() {
    setImportMobileView('gallery')
    setImportMessage('Draft changed by agent.')
    setImportMessageTone(draftsRef.current.some((draft) => draft.status === 'failed') ? 'error' : 'ready')
  }

  async function saveDraftById(draftId: string, options: { refresh?: boolean; quiet?: boolean } = {}) {
    const draft = draftsRef.current.find((candidate) => candidate.id === draftId)

    if (!draft) {
      return null
    }

    if (!canSubmitDraft(draft)) {
      setSelectedDraftId(draftId)
      updateDrafts((current) =>
        current.map((candidate) =>
          candidate.id === draftId
            ? {
                ...candidate,
                message: 'Name and category are required.',
              }
            : candidate,
        ),
      )
      setImportMessage('Name and category are required.')
      setImportMessageTone('error')
      return null
    }

    updateDrafts((current) =>
      current.map((candidate) =>
        candidate.id === draftId
          ? {
              ...candidate,
              status: 'saving',
              failureStage: null,
              error: null,
              message: 'Saving to wardrobe...',
            }
          : candidate,
      ),
    )

    if (!options.quiet) {
      setImportMessage(`Saving ${draft.form.name || draft.fileName}...`)
      setImportMessageTone('saving')
    }

    try {
      const created = await persistWardrobeDraft({ cutout: draft.cutout!, form: draft.form })
      const latestDraft = draftsRef.current.find((candidate) => candidate.id === draftId)

      if (!latestDraft) {
        return null
      }

      revokeDraftUrls(latestDraft)
      const remainingDrafts = draftsRef.current.filter((candidate) => candidate.id !== draftId)
      updateDrafts(() => remainingDrafts)

      const nextDraft = remainingDrafts.find(
        (candidate) => candidate.status === 'ready' || candidate.status === 'processing',
      )
      setSelectedDraftId(nextDraft?.id ?? remainingDrafts[0]?.id ?? null)

      if (!options.quiet) {
        setImportMessage(`${draft.form.name || draft.fileName} saved.`)
        setImportMessageTone('ready')
      }

      if (options.refresh !== false) {
        await refreshItems()
      }

      return created.item
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Could not save this item.'
      updateDrafts((current) =>
        current.map((candidate) =>
          candidate.id === draftId
            ? {
                ...candidate,
                status: 'failed',
                failureStage: 'saving',
                error: reason,
                message: reason,
              }
            : candidate,
        ),
      )

      if (!options.quiet) {
        setImportMessage(`${draft.form.name || draft.fileName} could not be saved.`)
        setImportMessageTone('error')
      }

      return null
    }
  }

  return {
    changeDraftFilter,
    draftFilter,
    draftFilters,
    draftGalleryShouldScroll,
    drafts,
    fileInputRef,
    filteredDrafts,
    handleFilesSelected,
    importBusy,
    importMessage,
    importMessageTone,
    importMobileView,
    importProgressValue,
    importSummaryLabel,
    removeDraft,
    editDraftCutout,
    getDrafts: () => draftsRef.current,
    revealAgentDraftList,
    revealAgentDraftUpdate,
    retryDraft,
    saveDraftById,
    selectedDraft,
    selectedDraftCanSubmit,
    selectedDraftHint,
    selectedDraftSubmitLabel,
    selectedDraftTone,
    setImportMobileView,
    setSelectedDraftId,
    updateDraftForm,
  }
}

function getSelectedDraftHint(draft: ImportDraft | null) {
  if (!draft) return ''
  if (draft.status === 'saving') return 'Saving to wardrobe.'
  if (draft.status === 'queued' || draft.status === 'processing') return 'Details can be edited while the cutout is prepared.'
  if (draft.status === 'failed' && draft.failureStage === 'processing') return 'Retry processing or remove this draft.'
  if (!hasRequiredDraftDetails(draft)) return 'Name and category are required.'
  if (draft.status === 'failed' && draft.failureStage === 'saving') return 'The cutout is ready. Retry save when ready.'
  return ''
}
