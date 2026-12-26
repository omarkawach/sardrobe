import { useCallback, useEffect, useRef, useState } from 'react'
import { useOwnerSharingTools } from '../sharing/webmcp'
import { ShareDialog } from '../sharing/ShareButton'
import { OwnerCommentsView, usePendingCommentCount } from '../sharing/OwnerComments'
import { OutfitsView, type OutfitsAgentEvent } from '../outfits/OutfitsView'
import type { Outfit } from '../outfits/domain'
import { PackingView, type PackingAgentEvent } from '../packing/PackingView'
import type { PackingPlan } from '../packing/domain'
import { FiltersDrawer } from './FiltersDrawer'
import { ImportView } from './ImportView'
import { CutoutCleanup } from './CutoutCleanup'
import type { SavedCutout } from './cleanup'
import { replaceCutout } from './api'
import { canCheckClothing } from './photo-quality'
import { ItemDetailOverlay } from './ItemDetailOverlay'
import { WardrobeLibraryView } from './WardrobeLibraryView'
import { WorkspaceMobileHeader, WorkspaceMobileNav, WorkspaceSidebar, type WorkspaceUser } from './WorkspaceNavigation'
import { WARDROBE_ITEM_LIMIT, type WardrobeItem } from './domain'
import { sectionFromLocationHash, sectionToHash, type ClosetSection } from './navigation'
import { useClosetFilters } from './useClosetFilters'
import { useImportDrafts } from './useImportDrafts'
import { useItemDetail } from './useItemDetail'
import { StyleContext } from './styleContext'
import { StyleDialog } from './StyleDialog'
import { useWardrobeItems } from './useWardrobeItems'
import { useSardrobeWebMcpTools } from '../webmcp/useSardrobeWebMcpTools'
import { finishLocalAiLoad, getInterruptedLocalAiLoad } from '../local-ai/lifecycle'
import { isMobileOrTabletDevice } from '../local-ai/support'
import { readAiSetting, saveAiSetting, type AiSetting } from '../local-ai/models'
import { startLocalAi } from '../local-ai/engine'
import type { LocalAiStatus } from '../local-ai/types'

type WardrobeWorkspaceProps = {
  user: WorkspaceUser
}

export function WardrobeWorkspace({ user }: WardrobeWorkspaceProps) {
  const [interruptedLocalAiLoad] = useState(() => getInterruptedLocalAiLoad())
  const [mobileOrTablet] = useState(() => (
    typeof window !== 'undefined' && isMobileOrTabletDevice(window.navigator)
  ))
  const { items, isLoading, refreshItems, applyItemUpdate, removeItem, stylePreference, setStylePreference } = useWardrobeItems()
  const [styleOpen, setStyleOpen] = useState(false)
  const pendingComments = usePendingCommentCount()
  const [sharingOpen, setSharingOpen] = useState(false)
  const agentEventSequenceRef = useRef(0)
  const [activeSection, setActiveSection] = useState<ClosetSection>(() => sectionFromLocationHash() ?? 'wardrobe')
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)
  const [isMobileViewport, setIsMobileViewport] = useState(false)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const [localAiStatus, setLocalAiStatus] = useState<LocalAiStatus>({
    phase: 'idle',
    message: 'AI runs on this device.',
    progress: null,
  })
  const [aiSetting, setAiSetting] = useState<AiSetting>(() =>
    mobileOrTablet || interruptedLocalAiLoad ? 'off' : readAiSetting())
  const privateAiEnabled = aiSetting !== 'off'
  const updatePlanningStatus = useCallback((status: LocalAiStatus) => {
    // A closing planner must not overwrite a new download or an Off selection.
    setLocalAiStatus(current => current.phase === 'ready' || current.phase === 'running' ? status : current)
  }, [])
  const [outfitAgentEvent, setOutfitAgentEvent] = useState<OutfitsAgentEvent | null>(null)
  const [packingAgentEvent, setPackingAgentEvent] = useState<PackingAgentEvent | null>(null)
  const filters = useClosetFilters(items)
  const imports = useImportDrafts(refreshItems, mobileOrTablet)
  const itemDetail = useItemDetail({ applyItemUpdate, removeItem })
  const [cleanup, setCleanup] = useState<(SavedCutout & { standalone: boolean }) | null>(null)
  const replacingCutout = useRef(false)
  const cleanupAvailable = !mobileOrTablet || canCheckClothing(navigator)

  function previewCleanup(id: string) {
    if (!cleanupAvailable || cleanup || replacingCutout.current) return false
    const { selectedItem, detailState, confirmingDelete } = itemDetail
    if (selectedItem && (selectedItem.id !== id || detailState !== 'idle' || confirmingDelete)) return false
    const item = selectedItem ?? items.find(entry => entry.id === id)
    if (!item?.media) return false
    if (!selectedItem) itemDetail.openPreview(item)
    setCleanup({ id, url: item.media.url, mediaId: item.media.id, standalone: !selectedItem })
    return true
  }

  function leaveItemCleanup() {
    if (replacingCutout.current) return
    setCleanup(null)
    if (cleanup?.standalone) itemDetail.closeItemDialog()
  }

  function nextAgentEventSequence() {
    agentEventSequenceRef.current += 1
    return agentEventSequenceRef.current
  }

  function revealAgentItemUpdate(item: WardrobeItem) {
    if (cleanup) {
      // An unrelated agent action must not displace a preview awaiting approval.
      applyItemUpdate(item)
      return
    }
    itemDetail.showAgentItemUpdate(item)
    setActiveSection('wardrobe')
    setMobileFiltersOpen(false)
  }

  function removeAgentDeletedItem(itemId: string) {
    itemDetail.removeAgentDeletedItem(itemId)
    setActiveSection('wardrobe')
    setMobileFiltersOpen(false)
  }

  function revealAgentImportDraft(draftId: string) {
    imports.revealAgentDraftUpdate(draftId)
    setActiveSection('import')
    setMobileFiltersOpen(false)
  }

  function revealAgentImportDraftList() {
    imports.revealAgentDraftList()
    setActiveSection('import')
    setMobileFiltersOpen(false)
  }

  function revealAgentOutfitUpdate(outfit: Outfit, mode: 'created' | 'updated') {
    setOutfitAgentEvent({ sequence: nextAgentEventSequence(), type: mode, outfit })
    setActiveSection('outfits')
    setMobileFiltersOpen(false)
  }

  function revealAgentOutfitDelete(outfitId: string) {
    setOutfitAgentEvent({ sequence: nextAgentEventSequence(), type: 'deleted', outfitId })
    setActiveSection('outfits')
    setMobileFiltersOpen(false)
  }

  function revealAgentPackingPlanUpdate(plan: PackingPlan, mode: 'created' | 'updated') {
    setPackingAgentEvent({ sequence: nextAgentEventSequence(), type: mode, plan })
    setActiveSection('packing')
    setMobileFiltersOpen(false)
  }

  function revealAgentPackingPlanDelete(planId: string) {
    setPackingAgentEvent({ sequence: nextAgentEventSequence(), type: 'deleted', planId })
    setActiveSection('packing')
    setMobileFiltersOpen(false)
  }

  function clearOutfitAgentEvent(sequence: number) {
    setOutfitAgentEvent((current) => (current?.sequence === sequence ? null : current))
  }

  function clearPackingAgentEvent(sequence: number) {
    setPackingAgentEvent((current) => (current?.sequence === sequence ? null : current))
  }

  useOwnerSharingTools()
  useSardrobeWebMcpTools({
    cleanupItemId: cleanup?.id,
    previewCleanup: mobileOrTablet ? undefined : previewCleanup,
    applyItemUpdate: revealAgentItemUpdate,
    getDrafts: imports.getDrafts,
    editDraftCutout: imports.editDraftCutout,
    revealImportDraft: revealAgentImportDraft,
    revealImportDraftList: revealAgentImportDraftList,
    revealOutfitDelete: revealAgentOutfitDelete,
    revealOutfitUpdate: revealAgentOutfitUpdate,
    revealPackingPlanDelete: revealAgentPackingPlanDelete,
    revealPackingPlanUpdate: revealAgentPackingPlanUpdate,
    refreshItems,
    removeDraft: imports.removeDraft,
    removeItem: removeAgentDeletedItem,
    saveDraftById: imports.saveDraftById,
    updateDraftForm: imports.updateDraftForm,
    user,
  })

  useEffect(() => {
    if (!interruptedLocalAiLoad || typeof window === 'undefined') return

    finishLocalAiLoad()
    saveAiSetting('off')
    if (mobileOrTablet) return

    setLocalAiStatus({
      phase: 'error',
      message: 'AI was turned off after an interrupted download. Choose a size to retry.',
      progress: interruptedLocalAiLoad.progress,
    })

    void import('@sentry/astro').then((Sentry) => {
      Sentry.withScope((scope) => {
        scope.setLevel('warning')
        scope.setTag('local_ai_load_interrupted', 'true')
        scope.setContext('local_ai_load', {
          progress: interruptedLocalAiLoad.progress,
          elapsedMilliseconds: Date.now() - interruptedLocalAiLoad.startedAt,
        })
        Sentry.captureMessage('On-device planning AI model load was interrupted before completion')
      })
    }).catch(() => undefined)
  }, [interruptedLocalAiLoad, mobileOrTablet])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    const mediaQuery = window.matchMedia('(max-width: 62rem)')
    const syncViewport = () => setIsMobileViewport(mediaQuery.matches)

    syncViewport()
    mediaQuery.addEventListener('change', syncViewport)

    return () => {
      mediaQuery.removeEventListener('change', syncViewport)
    }
  }, [])

  useEffect(() => {
    if (aiSetting === 'off') return
    return startLocalAi(aiSetting, setLocalAiStatus)
  }, [aiSetting])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    const desiredHash = `#${sectionToHash[activeSection]}`

    if (window.location.hash !== desiredHash) {
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${window.location.search}${desiredHash}`,
      )
    }
  }, [activeSection])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    const syncFromHash = () => {
      const next = sectionFromLocationHash()
      if (next) setActiveSection(next)
    }

    window.addEventListener('hashchange', syncFromHash)

    return () => {
      window.removeEventListener('hashchange', syncFromHash)
    }
  }, [])

  function navigateToSection(section: ClosetSection) {
    setActiveSection(section)
    setMobileFiltersOpen(false)
  }

  function updateAiSetting(setting: AiSetting) {
    if (mobileOrTablet || setting === aiSetting) return
    saveAiSetting(setting)
    setAiSetting(setting)
    setLocalAiStatus(setting === 'off'
      ? { phase: 'idle', message: 'AI is off.', progress: null }
      : { phase: 'preparing', message: 'Preparing AI…', progress: null })
  }

  // Block uploads once the wardrobe is full. Gate on !isLoading so the upload UI
  // isn't disabled before we know the real count.
  const atLimit = !isLoading && items.length >= WARDROBE_ITEM_LIMIT

  const workspaceClassName = `closet-workspace closet-workspace--${activeSection}${isSidebarCollapsed ? ' closet-workspace--sidebar-collapsed' : ''}`
  const workspace = (
    <main id="main-content" className={workspaceClassName}>
      <WorkspaceSidebar
        onShareWardrobe={() => setSharingOpen(true)}
        pendingComments={pendingComments}
        activeSection={activeSection}
        isSidebarCollapsed={isSidebarCollapsed}
        localAiStatus={localAiStatus}
        localAiAvailableOnDevice={!mobileOrTablet}
        aiSetting={aiSetting}
        onAiSettingChange={updateAiSetting}
        onSectionChange={navigateToSection}
        onSidebarCollapsedChange={setIsSidebarCollapsed}
        user={user}
      />

      <section className="closet-app" aria-label="Sardrobe workspace">
        <WorkspaceMobileHeader
          onShareWardrobe={() => setSharingOpen(true)}
          activeFilterCount={filters.activeFilterCount}
          activeSection={activeSection}
          mobileSearchOpen={mobileSearchOpen}
          localAiStatus={localAiStatus}
          localAiAvailableOnDevice={!mobileOrTablet}
          aiSetting={aiSetting}
          onAiSettingChange={updateAiSetting}
          onMobileFiltersOpen={() => setMobileFiltersOpen(true)}
          onMobileSearchToggle={() => setMobileSearchOpen((open) => !open)}
          user={user}
        />

        {activeSection === 'import' ? (
          <ImportView
            {...imports}
            showPhotoTip={mobileOrTablet || isMobileViewport}
            labelStatus={privateAiEnabled ? localAiStatus : undefined}
            atLimit={atLimit}
            itemCount={items.length}
            limit={WARDROBE_ITEM_LIMIT}
          />
        ) : activeSection === 'outfits' ? (
          <OutfitsView
            agentEvent={outfitAgentEvent}
            items={items}
            isMobileViewport={isMobileViewport}
            localAiStatus={localAiStatus}
            onAgentEventHandled={clearOutfitAgentEvent}
            onLocalAiStatusChange={updatePlanningStatus}
            onNavigateToUpload={() => setActiveSection('import')}
            privateAiEnabled={privateAiEnabled}
          />
        ) : activeSection === 'comments' ? (
          <OwnerCommentsView />
        ) : activeSection === 'packing' ? (
          <PackingView
            agentEvent={packingAgentEvent}
            items={items}
            isMobileViewport={isMobileViewport}
            localAiStatus={localAiStatus}
            onAgentEventHandled={clearPackingAgentEvent}
            onLocalAiStatusChange={updatePlanningStatus}
            privateAiEnabled={privateAiEnabled}
          />
        ) : (
          <WardrobeLibraryView
            activeFilterCount={filters.activeFilterCount}
            closetGroups={filters.closetGroups}
            closetSummaryLabel={filters.closetSummaryLabel}
            items={items}
            mobileFiltersOpen={mobileFiltersOpen}
            mobileSearchOpen={mobileSearchOpen}
            onNavigateToImport={() => setActiveSection('import')}
            onOpenFilters={() => setMobileFiltersOpen(true)}
            onOpenItem={(item) => void itemDetail.openItem(item)}
            searchQuery={filters.searchQuery}
            setSearchQuery={filters.setSearchQuery}
          />
        )}
      </section>

      <ShareDialog scope="closet" open={sharingOpen} onOpenChange={setSharingOpen} />

      <FiltersDrawer
        activeFilterCount={filters.activeFilterCount}
        clearClosetFilters={filters.clearClosetFilters}
        closetFacetFilters={filters.closetFacetFilters}
        closetFacetOptions={filters.closetFacetOptions}
        closetGroupBy={filters.closetGroupBy}
        isMobileViewport={isMobileViewport}
        mobileFiltersOpen={mobileFiltersOpen}
        setClosetFacet={filters.setClosetFacet}
        setClosetGroupBy={filters.setClosetGroupBy}
        setMobileFiltersOpen={setMobileFiltersOpen}
      />

      <WorkspaceMobileNav
        pendingComments={pendingComments}
        activeSection={activeSection}
        onSectionChange={navigateToSection}
      />

      <ItemDetailOverlay
        onCleanup={cleanupAvailable ? item => previewCleanup(item.id) : undefined}
        labelStatus={privateAiEnabled ? localAiStatus : undefined}
        closeItemDialog={cleanup ? leaveItemCleanup : itemDetail.closeItemDialog}
        cutoutEditor={cleanup && cleanup.id === itemDetail.selectedItem?.id ? (
          <CutoutCleanup target={cleanup} onClose={leaveItemCleanup} onApply={async result => {
            replacingCutout.current = true
            try {
              itemDetail.applyCutout(await replaceCutout(cleanup.id, cleanup.mediaId, result.file))
            } finally {
              replacingCutout.current = false
            }
          }} />
        ) : null}
        confirmingDelete={itemDetail.confirmingDelete}
        deleteSelectedItem={() => void itemDetail.deleteSelectedItem()}
        detailMessage={itemDetail.detailMessage}
        detailState={itemDetail.detailState}
        editForm={itemDetail.editForm}
        isMobileViewport={isMobileViewport}
        saveSelectedItem={() => void itemDetail.saveSelectedItem()}
        selectedCreatedDate={itemDetail.selectedCreatedDate}
        selectedItem={itemDetail.selectedItem}
        selectedUpdatedDate={itemDetail.selectedUpdatedDate}
        setConfirmingDelete={itemDetail.setConfirmingDelete}
        setDetailMessage={itemDetail.setDetailMessage}
        updateEditForm={itemDetail.updateEditForm}
      />
    </main>
  )

  return (
    <StyleContext.Provider value={{ preference: stylePreference, edit: () => setStyleOpen(true) }}>
      {workspace}
      {styleOpen && stylePreference !== undefined && (
        <StyleDialog value={stylePreference} onSave={setStylePreference} onClose={() => setStyleOpen(false)} />
      )}
    </StyleContext.Provider>
  )
}
