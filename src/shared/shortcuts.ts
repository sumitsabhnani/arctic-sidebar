export type ShortcutKeyToken =
  | 'MOD'
  | 'ALT'
  | 'SHIFT'
  | 'BACKSPACE'
  | 'DELETE'
  | 'ENTER'
  | 'TAB'
  | 'ESC'
  | 'SPACE'
  | 'LEFT'
  | 'RIGHT'
  | 'UP'
  | 'DOWN'
  | 'PGUP'
  | 'PGDN'
  | 'HOME'
  | 'END'
  | string;

export interface ShortcutItem {
  id: string;
  label: string;
  description?: string;
  /** Each inner array is one key chord (e.g. ['MOD', 'SHIFT', 'T']). Multiple chords mean alternatives. */
  chords: readonly (readonly ShortcutKeyToken[])[];
  keywords?: readonly string[];
}

export interface ShortcutGroup {
  id: string;
  title: string;
  scopeBadge: string;
  description: string;
  items: readonly ShortcutItem[];
}

export function detectIsMacPlatform(
  nav?: Pick<Navigator, 'platform' | 'userAgent'> & {
    userAgentData?: { platform?: string };
  }
): boolean {
  const source =
    nav ??
    (typeof navigator !== 'undefined'
      ? (navigator as Navigator & { userAgentData?: { platform?: string } })
      : undefined);
  if (!source) return false;
  return /mac/i.test(
    source.userAgentData?.platform || source.platform || source.userAgent || ''
  );
}

export function formatShortcutToken(token: ShortcutKeyToken, isMac: boolean): string {
  switch (token) {
    case 'MOD':
      return isMac ? '⌘' : 'Ctrl';
    case 'ALT':
      return isMac ? '⌥' : 'Alt';
    case 'SHIFT':
      return isMac ? '⇧' : 'Shift';
    case 'BACKSPACE':
      return isMac ? '⌫' : 'Backspace';
    case 'DELETE':
      return isMac ? '⌦' : 'Del';
    case 'ENTER':
      return isMac ? '↵' : 'Enter';
    case 'TAB':
      return isMac ? '⇥' : 'Tab';
    case 'ESC':
      return 'Esc';
    case 'SPACE':
      return 'Space';
    case 'LEFT':
      return '←';
    case 'RIGHT':
      return '→';
    case 'UP':
      return '↑';
    case 'DOWN':
      return '↓';
    case 'PGUP':
      return 'PgUp';
    case 'PGDN':
      return 'PgDn';
    case 'HOME':
      return 'Home';
    case 'END':
      return 'End';
    default:
      return token;
  }
}

export const ARCTIC_SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: 'sidebar-tabs',
    title: 'Tabs & Navigation',
    scopeBadge: 'Sidebar focused',
    description: 'Manage tabs and active page navigation directly from the Arctic Sidebar.',
    items: [
      {
        id: 'new-tab',
        label: 'Open new tab in current Space',
        chords: [['MOD', 'T']],
        keywords: ['create', 'tab', 'command']
      },
      {
        id: 'reopen-closed-tab',
        label: 'Reopen last closed tab',
        chords: [['MOD', 'SHIFT', 'T']],
        keywords: ['undo', 'restore', 'session']
      },
      {
        id: 'close-tab',
        label: 'Close active tab (or selected tabs)',
        description: 'Closes tabs without closing the Side Panel.',
        chords: [['MOD', 'W']],
        keywords: ['remove', 'close']
      },
      {
        id: 'reload-tab',
        label: 'Reload active tab',
        chords: [['MOD', 'R']],
        keywords: ['refresh']
      },
      {
        id: 'hard-reload-tab',
        label: 'Hard reload active tab (bypass cache)',
        chords: [['MOD', 'SHIFT', 'R']],
        keywords: ['refresh', 'cache']
      },
      {
        id: 'url-editor',
        label: 'Open Hybrid URL Editor',
        description: 'Inspect or edit the full URL and query parameters.',
        chords: [['MOD', 'L']],
        keywords: ['address', 'bar', 'location', 'query']
      },
      {
        id: 'copy-url',
        label: 'Copy active tab URL',
        description: 'Copies the highlighted quote link when viewing a saved highlight.',
        chords: [['MOD', 'SHIFT', 'C']],
        keywords: ['clipboard', 'share', 'link']
      },
      {
        id: 'duplicate-tab',
        label: 'Duplicate active tab',
        chords: [['MOD', 'SHIFT', 'K']],
        keywords: ['clone', 'copy']
      },
      {
        id: 'pin-to-space',
        label: 'Pin active tab to Space',
        description: 'Pins an open tab or bookmarks the current page in your active Space.',
        chords: [['MOD', 'D']],
        keywords: ['bookmark', 'save']
      },
      {
        id: 'mute-tab',
        label: 'Mute or unmute active tab',
        chords: [['MOD', 'M']],
        keywords: ['audio', 'sound', 'speaker']
      },
      {
        id: 'history-back',
        label: 'Go back in active tab',
        chords: [
          ['MOD', '['],
          ['ALT', 'LEFT']
        ],
        keywords: ['history', 'previous']
      },
      {
        id: 'history-forward',
        label: 'Go forward in active tab',
        chords: [
          ['MOD', ']'],
          ['ALT', 'RIGHT']
        ],
        keywords: ['history', 'next']
      }
    ]
  },
  {
    id: 'sidebar-spaces-panels',
    title: 'Quick Access, Spaces & Panels',
    scopeBadge: 'Sidebar focused',
    description: 'Jump between favorites, Spaces, Scratchpad, and Settings.',
    items: [
      {
        id: 'quick-access-slots',
        label: 'Open Quick Access tiles 1–8',
        chords: [['MOD', '1–8']],
        keywords: ['favorites', 'pinned', 'grid']
      },
      {
        id: 'last-tab',
        label: 'Jump to last open tab',
        chords: [['MOD', '9']],
        keywords: ['today', 'end']
      },
      {
        id: 'switch-space',
        label: 'Switch to previous / next Space',
        chords: [
          ['MOD', 'ALT', 'LEFT'],
          ['MOD', 'ALT', 'RIGHT']
        ],
        keywords: ['workspace', 'cycle']
      },
      {
        id: 'toggle-scratchpad',
        label: 'Toggle Scratchpad drawer',
        chords: [
          ['MOD', 'J'],
          ['MOD', '.']
        ],
        keywords: ['notes', 'drawer', 'sync']
      },
      {
        id: 'open-settings',
        label: 'Open Arctic Settings',
        chords: [['MOD', ',']],
        keywords: ['preferences', 'options', 'config']
      }
    ]
  },
  {
    id: 'sidebar-selection',
    title: 'List Navigation, Multi-Select & Mouse',
    scopeBadge: 'Sidebar focused',
    description: 'Select, organize, and rename tabs, bookmarks, and folders quickly.',
    items: [
      {
        id: 'navigate-rows',
        label: 'Move focus up / down through sidebar rows',
        chords: [['UP'], ['DOWN']],
        keywords: ['arrow', 'list', 'focus']
      },
      {
        id: 'rename-item',
        label: 'Rename focused or selected tab, bookmark, or folder',
        chords: [['F2']],
        keywords: ['edit', 'title']
      },
      {
        id: 'select-all-tabs',
        label: "Select all Today's Tabs",
        chords: [['MOD', 'A']],
        keywords: ['multi-select', 'batch']
      },
      {
        id: 'delete-selection',
        label: 'Close selected tabs or delete selected bookmarks',
        chords: [['DELETE'], ['BACKSPACE']],
        keywords: ['remove', 'batch']
      },
      {
        id: 'clear-selection',
        label: 'Clear multi-selection or dismiss popovers',
        chords: [['ESC']],
        keywords: ['cancel', 'deselect']
      },
      {
        id: 'multi-select-click',
        label: 'Toggle individual item in multi-selection',
        chords: [['MOD', 'Click']],
        keywords: ['mouse', 'select']
      },
      {
        id: 'range-select-click',
        label: 'Range-select contiguous items',
        chords: [['SHIFT', 'Click']],
        keywords: ['mouse', 'select']
      },
      {
        id: 'middle-click',
        label: 'Close open tab or open bookmark in background tab',
        chords: [['Middle-click']],
        keywords: ['mouse', 'background', 'close']
      }
    ]
  },
  {
    id: 'command-bar',
    title: 'Arctic Command Bar (New Tab)',
    scopeBadge: 'New Tab',
    description: 'Search tabs, bookmarks, history, site engines, and run instant commands.',
    items: [
      {
        id: 'command-mode',
        label: 'Open Action Commands palette',
        description: 'Run commands like Settings, Theme switch, Hibernate tabs, or Switch Space.',
        chords: [['>']],
        keywords: ['actions', 'palette', 'commands']
      },
      {
        id: 'site-search-tab',
        label: 'Activate Site Search or autocomplete suggestion',
        description: 'Type a site name (e.g. youtube, github, reddit) then press Tab.',
        chords: [['TAB']],
        keywords: ['engine', 'search', 'complete']
      },
      {
        id: 'accept-ghost',
        label: 'Accept inline ghost URL autocomplete',
        chords: [['RIGHT']],
        keywords: ['autofill', 'suggestion']
      },
      {
        id: 'navigate-suggestions',
        label: 'Navigate Command Bar results',
        chords: [['UP'], ['DOWN']],
        keywords: ['list', 'select']
      },
      {
        id: 'submit-command',
        label: 'Open highlighted result or run command',
        chords: [['ENTER']],
        keywords: ['go', 'open']
      },
      {
        id: 'force-web-search',
        label: 'Force web search for typed text',
        chords: [['SHIFT', 'ENTER']],
        keywords: ['google', 'query']
      },
      {
        id: 'command-escape',
        label: 'Exit active Site Search or clear input',
        chords: [['ESC']],
        keywords: ['reset', 'clear']
      }
    ]
  },
  {
    id: 'page-focus-bridge',
    title: 'Page Focus & Media Key Forwarding',
    scopeBadge: 'Optional feature',
    description:
      'When "Page Focus & Media Keys on Tab Switch" is enabled, pressing these keys in an idle sidebar forwards them straight to the active webpage.',
    items: [
      {
        id: 'bridge-space',
        label: 'Play / pause video or scroll page',
        chords: [['SPACE']],
        keywords: ['youtube', 'media', 'video']
      },
      {
        id: 'bridge-arrows',
        label: 'Scroll page or seek video',
        chords: [['LEFT'], ['RIGHT'], ['UP'], ['DOWN']],
        keywords: ['scroll', 'seek']
      },
      {
        id: 'bridge-paging',
        label: 'Page scrolling & jump to top / bottom',
        chords: [['PGUP'], ['PGDN'], ['HOME'], ['END']],
        keywords: ['scroll']
      },
      {
        id: 'bridge-player',
        label: 'YouTube & media player controls (rewind, pause, forward, mute)',
        chords: [['J'], ['K'], ['L'], ['M']],
        keywords: ['youtube', 'media', 'mute', 'seek']
      }
    ]
  }
];
