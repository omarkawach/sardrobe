import { ClosetIcon, navIconName } from '../../components/closet/ClosetIcon'
import { UserMenu } from '../../components/UserMenu'
import { mobileNavItems, primaryNavItems, type ClosetSection } from './navigation'
import type { AiSetting } from '../local-ai/models'
import type { LocalAiStatus } from '../local-ai/types'

export type WorkspaceUser = {
  name: string | null
  email: string | null
  image: string | null
}

type WorkspaceNavigationProps = {
  pendingComments: number
  activeFilterCount: number
  activeSection: ClosetSection
  isSidebarCollapsed: boolean
  mobileSearchOpen: boolean
  localAiStatus: LocalAiStatus
  localAiAvailableOnDevice: boolean
  aiSetting: AiSetting
  onAiSettingChange: (setting: AiSetting) => void
  onMobileFiltersOpen: () => void
  onMobileSearchToggle: () => void
  onShareWardrobe: () => void
  onSectionChange: (section: ClosetSection) => void
  onSidebarCollapsedChange: (collapsed: boolean) => void
  user: WorkspaceUser
}

// Keep the label and badge separate words in both the visual and accessible names.
function CommentsBadge({ count }: { count: number }) {
  return count > 0 ? <span className="owner-comments-count" aria-hidden="true">{` ${count}`}</span> : null
}

export function WorkspaceSidebar({
  onShareWardrobe,
  pendingComments,
  activeSection,
  isSidebarCollapsed,
  onSectionChange,
  onSidebarCollapsedChange,
  localAiStatus,
  localAiAvailableOnDevice,
  aiSetting,
  onAiSettingChange,
  user,
}: Pick<
  WorkspaceNavigationProps,
  'onShareWardrobe' | 'pendingComments' | 'activeSection' | 'isSidebarCollapsed' | 'localAiAvailableOnDevice' | 'localAiStatus' | 'onAiSettingChange' | 'onSectionChange' | 'onSidebarCollapsedChange' | 'aiSetting' | 'user'
>) {
  const accountName = user.name || 'Sardrobe user'
  const accountEmail = user.email || ''
  const sidebarClassName = `closet-sidebar${isSidebarCollapsed ? ' closet-sidebar--collapsed' : ''}`

  return (
    <aside className={sidebarClassName} aria-label="Sardrobe navigation">
      <div className="closet-sidebar__brand">
        <a href="/" aria-label="Sardrobe home">
          {isSidebarCollapsed ? 'S' : 'Sardrobe'}
        </a>
        <button
          className="closet-sidebar__toggle"
          type="button"
          aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => onSidebarCollapsedChange(!isSidebarCollapsed)}
        >
          <ClosetIcon name={isSidebarCollapsed ? 'expandSidebar' : 'collapseSidebar'} />
        </button>
      </div>

      <nav className="closet-sidebar__nav" aria-label="Primary">
        {primaryNavItems.map((item, index) => (
          <button
            className={activeSection === item.section && !item.disabled ? 'closet-nav-item closet-nav-item--active' : 'closet-nav-item'}
            key={`${item.label}-${index}`}
            type="button"
            disabled={item.disabled}
            aria-current={activeSection === item.section && !item.disabled ? 'page' : undefined}
            aria-label={item.section === 'comments' && pendingComments ? 'Comments, ' + pendingComments + ' to review' : isSidebarCollapsed ? item.label : undefined}
            title={isSidebarCollapsed ? item.label : undefined}
            onClick={() => onSectionChange(item.section)}
          >
            <span aria-hidden="true">
              <ClosetIcon name={navIconName(item.label)} />
            </span>
            <span className="closet-nav-item__label">{item.label}</span>
            {item.section === 'comments' && <CommentsBadge count={pendingComments} />}
          </button>
        ))}
      </nav>

      <div className="closet-sidebar__account">
        <UserMenu
          name={accountName}
          email={accountEmail}
          image={user.image}
          compact={isSidebarCollapsed}
          variant={isSidebarCollapsed ? 'pill' : 'inline'}
          onShareWardrobe={onShareWardrobe}
          aiSetting={aiSetting}
          privateAiStatus={privateAiStatusLabel(localAiStatus)}
          onAiSettingChange={localAiAvailableOnDevice ? onAiSettingChange : undefined}
        />
      </div>
    </aside>
  )
}

export function WorkspaceMobileHeader({
  onShareWardrobe,
  activeFilterCount,
  activeSection,
  mobileSearchOpen,
  localAiStatus,
  localAiAvailableOnDevice,
  aiSetting,
  onAiSettingChange,
  onMobileFiltersOpen,
  onMobileSearchToggle,
  user,
}: Pick<
  WorkspaceNavigationProps,
  'onShareWardrobe' | 'activeFilterCount' | 'activeSection' | 'localAiAvailableOnDevice' | 'localAiStatus' | 'mobileSearchOpen' | 'onMobileFiltersOpen' | 'onMobileSearchToggle' | 'onAiSettingChange' | 'aiSetting' | 'user'
>) {
  const accountName = user.name || 'Sardrobe user'
  const accountEmail = user.email || ''

  return (
    <header className="closet-mobile-header">
      <a href="/">Sardrobe</a>
      <div className="closet-mobile-header__actions">
        {activeSection === 'wardrobe' ? (
          <>
            <button
              type="button"
              aria-label={mobileSearchOpen ? 'Hide search' : 'Search wardrobe'}
              aria-pressed={mobileSearchOpen}
              className={mobileSearchOpen ? 'closet-mobile-header__icon closet-mobile-header__icon--active' : 'closet-mobile-header__icon'}
              onClick={onMobileSearchToggle}
            >
              <ClosetIcon name="search" />
            </button>
            <button
              type="button"
              aria-label={activeFilterCount > 0 ? `Open filters, ${activeFilterCount} active` : 'Open filters'}
              className="closet-mobile-header__icon"
              onClick={onMobileFiltersOpen}
            >
              <ClosetIcon name="filter" />
              {activeFilterCount > 0 ? <span className="closet-mobile-header__badge">{activeFilterCount}</span> : null}
            </button>
          </>
        ) : null}
        <UserMenu
          name={accountName}
          email={accountEmail}
          image={user.image}
          variant="pill"
          onShareWardrobe={onShareWardrobe}
          compact
          aiSetting={aiSetting}
          privateAiStatus={privateAiStatusLabel(localAiStatus)}
          onAiSettingChange={localAiAvailableOnDevice ? onAiSettingChange : undefined}
        />
      </div>
    </header>
  )
}

function privateAiStatusLabel(status: LocalAiStatus) {
  if (status.phase === 'idle') return ''
  if (status.phase === 'downloading') return `${status.progress ?? 0}% downloaded`
  if (status.phase === 'preparing') return 'Preparing on this device…'
  if (status.phase === 'running') return 'Working on this device…'
  if (status.phase === 'ready') return 'Ready on this device'
  return status.message
}

export function WorkspaceMobileNav({
  pendingComments,
  activeSection,
  onSectionChange,
}: Pick<WorkspaceNavigationProps, 'pendingComments' | 'activeSection' | 'onSectionChange'>) {
  return (
    <nav className="closet-mobile-nav" aria-label="Mobile primary">
      {mobileNavItems.map((item) => (
        <button
          className={activeSection === item.section && !item.disabled ? 'closet-mobile-nav__item closet-mobile-nav__item--active' : 'closet-mobile-nav__item'}
          key={item.label}
          aria-label={item.section === 'comments' && pendingComments ? 'Comments, ' + pendingComments + ' to review' : undefined}
          type="button"
          disabled={item.disabled}
          aria-current={activeSection === item.section && !item.disabled ? 'page' : undefined}
          onClick={() => onSectionChange(item.section)}
        >
          <span aria-hidden="true">
            <ClosetIcon name={navIconName(item.label)} />
          </span>
          <span className="closet-mobile-nav__label">{item.label}</span>
          {item.section === 'comments' && <CommentsBadge count={pendingComments} />}
        </button>
      ))}
    </nav>
  )
}
