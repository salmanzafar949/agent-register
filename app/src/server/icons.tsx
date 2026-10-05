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
    <svg class="logo" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" focusable="false">
      <rect width="26" height="26" rx="7" class="logo-tile" />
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
