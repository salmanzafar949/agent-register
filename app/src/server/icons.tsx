// Small inline icons. They are drawn here and sent with the page: nothing is fetched.
// Each is decoration beside text, so it is hidden from screen readers.
import type { Child } from 'hono/jsx'

function Icon({ size = 16, children, class: cls }: { size?: number; children: Child; class?: string }) {
  return (
    <svg
      class={['icon', cls].filter(Boolean).join(' ')} width={size} height={size} viewBox="0 0 16 16" fill="none"
      stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"
    >
      {children}
    </svg>
  )
}

/** The mark: a register's rows, each at a different length. */
export function Logo() {
  return (
    <svg class="logo" width="24" height="24" viewBox="0 0 26 26" aria-hidden="true" focusable="false">
      <rect width="26" height="26" rx="6" class="logo-tile" />
      <rect x="6" y="6.5" width="14" height="3" rx="1.5" class="logo-row logo-row-a" />
      <rect x="6" y="11.5" width="9" height="3" rx="1.5" class="logo-row logo-row-b" />
      <rect x="6" y="16.5" width="12" height="3" rx="1.5" class="logo-row logo-row-c" />
    </svg>
  )
}

export const LockIcon = () => <Icon><rect x="3.5" y="7" width="9" height="6.5" rx="1.8" /><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" /></Icon>
export const SearchIcon = () => <Icon><circle cx="7" cy="7" r="4.2" /><path d="m10.4 10.4 3.1 3.1" /></Icon>
export const PlusIcon = () => <Icon><path d="M8 3.2v9.6M3.2 8h9.6" /></Icon>
export const ChevronIcon = () => <Icon class="chevron"><path d="m6 3.8 4.2 4.2L6 12.2" /></Icon>
export const SubtaskIcon = () => <Icon size={14}><path d="M4 2.5v5.2a2.3 2.3 0 0 0 2.3 2.3H12" /><path d="m9.6 7.6 2.4 2.4-2.4 2.4" /></Icon>
export const FlagIcon = () => <Icon size={14}><path d="M4 13.5v-11" /><path d="M4 3h7.2l-1.6 2.6 1.6 2.6H4" /></Icon>
export const ArrowLeftIcon = () => <Icon><path d="M13 8H3.2" /><path d="m7 4-4 4 4 4" /></Icon>
export const BoardIcon = () => <Icon><rect x="2.5" y="3" width="3.2" height="10" rx="1" /><rect x="6.4" y="3" width="3.2" height="6.5" rx="1" /><rect x="10.3" y="3" width="3.2" height="8" rx="1" /></Icon>
export const SprintIcon = () => <Icon><circle cx="8" cy="8" r="5.5" /><path d="M8 4.8V8l2.2 1.4" /></Icon>
export const TasksIcon = () => <Icon><path d="M5.5 4.5h8M5.5 8h8M5.5 11.5h8" /><path d="m2.2 4.6.7.7 1.2-1.4M2.2 8.1l.7.7 1.2-1.4M2.2 11.6l.7.7 1.2-1.4" /></Icon>
export const MemoryIcon = () => <Icon><path d="M4 2.5h6l2.5 2.5v8.5H4z" /><path d="M6.2 8h3.6M6.2 10.6h3.6" /></Icon>
export const MistakeIcon = () => <Icon><path d="M8 2.6 14 13H2z" /><path d="M8 6.8v3M8 11.6v.1" /></Icon>
export const LearningIcon = () => <Icon><path d="M8 4.2C6.6 3.2 4.6 3 2.5 3.4v8.4c2.1-.4 4.1-.2 5.5.8 1.4-1 3.4-1.2 5.5-.8V3.4C11.4 3 9.4 3.2 8 4.2z" /><path d="M8 4.2v8.4" /></Icon>
export const ArtifactIcon = () => <Icon><path d="M2.5 5.2V12a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V6.2a1 1 0 0 0-1-1H8L6.8 3.5H3.5a1 1 0 0 0-1 1z" /></Icon>
export const HealthIcon = () => <Icon><path d="M1.8 8.4h3l1.6-3.8 3 7.2 1.6-3.4h3.2" /></Icon>
export const WebhookIcon = () => <Icon><path d="M2.5 8h4M9.5 8h4M6.5 8l2-3.2M9.5 8l-2 3.2" /><circle cx="5" cy="8" r="1.6" /><circle cx="11" cy="8" r="1.6" /></Icon>
export const OverviewIcon = () => <Icon><rect x="2.5" y="2.5" width="4.6" height="4.6" rx="1" /><rect x="8.9" y="2.5" width="4.6" height="4.6" rx="1" /><rect x="2.5" y="8.9" width="4.6" height="4.6" rx="1" /><rect x="8.9" y="8.9" width="4.6" height="4.6" rx="1" /></Icon>
export const FolderIcon = () => <Icon><path d="M2.5 4.5v7.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.8 3.5H3.5a1 1 0 0 0-1 1z" /></Icon>
export const CheckIcon = () => <Icon><path d="m3.5 8.4 3 3 6-6.6" /></Icon>
export const MenuIcon = () => <Icon><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></Icon>
export const SelectorIcon = () => <Icon class="selector"><path d="m5 6.2 3-3 3 3M5 9.8l3 3 3-3" /></Icon>
export const FileIcon = () => <Icon size={28}><path d="M4 2h5.2L12.5 5.3V14H4z" /><path d="M9 2v3.5h3.5" /></Icon>
