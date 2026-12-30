import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bookmark,
  Check,
  Clock,
  Coffee,
  Copy,
  ExternalLink,
  FolderTree,
  Heart,
  Info,
  Keyboard,
  Languages,
  LayoutGrid,
  Link2,
  Loader2,
  Monitor,
  Moon,
  Palette,
  PanelLeft,
  PanelLeftClose,
  Quote,
  RotateCcw,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Sunset,
  X
} from 'lucide-react';
import type {
  ColorThemeId,
  EdgeTriggerMode,
  HighlightPillActionKey,
  HighlightPillActions,
  LocalSettings,
  ThemeMode
} from '../types';
import {
  DEFAULT_HIGHLIGHT_PILL_ACTIONS,
  normalizeHighlightPillActions
} from '../sidepanel/utils/highlight';
import {
  applyThemeToDocument,
  COLOR_THEMES,
  isComfortColorTheme,
  isValidColorTheme,
  isValidThemeMode,
  persistThemeBootstrap,
  readThemeBootstrap
} from '../sidepanel/utils/theme';
import { useBookmarks } from '../sidepanel/hooks/useBookmarks';
import {
  isValidSettingsSection,
  type SettingsSectionId
} from '../shared/openSettings';
import {
  ARCTIC_RELEASES,
  LATEST_WHATS_NEW_VERSION,
  WHATS_NEW_LAST_SEEN_KEY,
  WHATS_NEW_UNREAD_VERSION_KEY,
  markWhatsNewAsSeen,
  normalizeUnreadWhatsNewVersion,
  type ReleaseChangeKind
} from '../shared/whatsNew';
import {
  ARCTIC_SHORTCUT_GROUPS,
  detectIsMacPlatform,
  formatShortcutToken,
  type ShortcutGroup,
  type ShortcutKeyToken
} from '../shared/shortcuts';

const EDGE_TRIGGER_ORIGINS = ['http://*/*', 'https://*/*'];

const HIGHLIGHT_PILL_ACTION_ITEMS: ReadonlyArray<{
  key: HighlightPillActionKey;
  label: string;
  hint: string;
  Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
}> = [
  {
    key: 'copyText',
    label: 'Copy Text',
    hint: 'Plain selected text',
    Icon: Copy
  },
  {
    key: 'copyLink',
    label: 'Copy Link',
    hint: 'Deep quote link',
    Icon: Link2
  },
  {
    key: 'searchOrOpenLink',
    label: 'Search Web',
    hint: 'Web search or open URL',
    Icon: Search
  },
  {
    key: 'saveHighlight',
    label: 'Save Highlight',
    hint: 'Save quote to Space',
    Icon: Bookmark
  },
  {
    key: 'translate',
    label: 'Translate',
    hint: 'Google Translate popup',
    Icon: Languages
  }
];

interface SettingsNavItem {
  id: SettingsSectionId;
  label: string;
  description: string;
  Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
}

const SETTINGS_NAV_ITEMS: readonly SettingsNavItem[] = [
  {
    id: 'appearance',
    label: 'Appearance',
    description: 'Theme mode, color palettes, density & sidebar dock side',
    Icon: Palette
  },
  {
    id: 'browsing',
    label: 'Browsing & Overlays',
    description: 'Edge Trigger stripe, Page Focus keys & Highlight Pill',
    Icon: Sliders
  },
  {
    id: 'tabs',
    label: 'Tabs & Memory',
    description: 'Memory Saver bar, tab hibernation & auto-archive',
    Icon: Activity
  },
  {
    id: 'folders',
    label: 'Folders & Spaces',
    description: 'Quick Access and Active Space bookmark folder mappings',
    Icon: FolderTree
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    description: 'Global toggle, sidebar actions, Command Bar & media keys',
    Icon: Keyboard
  },
  {
    id: 'whats-new',
    label: "What's New",
    description: 'Recently shipped features, keyboard workflows & stability improvements',
    Icon: Sparkles
  },
  {
    id: 'about',
    label: 'About & Support',
    description: 'Version details, privacy info & supporting Arctic',
    Icon: Info
  }
];

const RELEASE_BADGE_STYLES: Record<
  ReleaseChangeKind,
  { label: string; className: string }
> = {
  new: {
    label: 'New',
    className:
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  },
  improved: {
    label: 'Improved',
    className: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300'
  },
  fixed: {
    label: 'Fixed',
    className: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
  }
};

type SettingCardKey =
  | 'theme-mode'
  | 'palettes'
  | 'density'
  | 'sidebar-position'
  | 'edge-trigger'
  | 'page-focus'
  | 'highlight-pill'
  | 'memory-bar'
  | 'hibernate-now'
  | 'auto-archive'
  | 'folder-mapping'
  | 'global-shortcut'
  | 'whats-new'
  | 'support';

const SETTING_SEARCH_INDEX: Record<SettingCardKey, string> = {
  'theme-mode': 'theme mode light soft dark system appearance glare color scheme',
  palettes:
    'color palette comfort mid-tones classic nordic dusk everforest mist velvet frappe warm oatmeal crystal aqua lagoon arctic aurora coral breeze glacier blue midnight amethyst forest sage terracotta monochrome slate grey',
  density: 'quick access density tabs density relaxed compact icon tiles rows layout',
  'sidebar-position': 'sidebar position left right dock side panel chrome appearance settings',
  'edge-trigger':
    'edge trigger when hidden stripe push page auto-hide hover slim vertical overlay rail',
  'page-focus':
    'page focus media keys tab switch youtube video player scroll space arrows j k l m',
  'highlight-pill':
    'on-page highlight pill share save quotes floating toolbar copy text copy link search web save highlight translate google',
  'memory-bar': 'memory saver status bar ram freed sleeping tabs bottom footer',
  'hibernate-now': 'sleep background tabs now hibernate free ram discard inactive tabs',
  'auto-archive': 'auto-archive inactive unpinned tabs 12 hours 24 hours 7 days never clear',
  'folder-mapping':
    'folder mapping quick access folder active space folder bookmarks reset defaults spaces',
  'global-shortcut':
    'sidebar toggle shortcut global chrome extensions shortcuts keybinding alt shift s command',
  'whats-new':
    "what's new whats new changelog release notes updates version history recently shipped v2.9.0 v2.8.1 v2.8.0 v2.7.0 v2.6.0 v2.5.0 v2.4.0 v2.3.0",
  support: 'about support arctic version privacy local buy me a coffee github sponsor'
};

function readInitialSectionFromHash(): SettingsSectionId {
  if (typeof window === 'undefined') return 'appearance';
  const raw = window.location.hash.replace(/^#/, '').trim().toLowerCase();
  return isValidSettingsSection(raw) ? raw : 'appearance';
}

function getExtensionVersion(): string {
  try {
    const manifest = chrome?.runtime?.getManifest?.();
    if (manifest && typeof manifest.version === 'string' && manifest.version.trim()) {
      return manifest.version.trim();
    }
  } catch {
    // ignore in non-extension contexts
  }
  return '2.9.0';
}

function sendRuntimeMessageSafely(message: Record<string, unknown>): void {
  try {
    const maybePromise = chrome?.runtime?.sendMessage?.(message);
    if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
      void (maybePromise as Promise<unknown>).catch(() => {});
    }
  } catch {
    // ignore synchronous runtime errors
  }
}

function matchesSearchQuery(haystack: string, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const lower = haystack.toLowerCase();
  return normalizedQuery
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => lower.includes(term));
}

function matchesShortcutGroup(group: ShortcutGroup, normalizedQuery: string, isMac: boolean) {
  if (!normalizedQuery) return group.items;
  return group.items.filter((item) => {
    const chordText = item.chords
      .map((chord) => chord.map((t) => formatShortcutToken(t, isMac)).join(' '))
      .join(' ');
    const combined = [
      group.title,
      group.scopeBadge,
      item.label,
      item.description || '',
      ...(item.keywords || []),
      chordText
    ].join(' ');
    return matchesSearchQuery(combined, normalizedQuery);
  });
}

interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  ariaLabel: string;
  ariaDescribedBy?: string;
  onChange: (nextChecked: boolean) => void;
}

const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  id,
  checked,
  ariaLabel,
  ariaDescribedBy,
  onChange
}) => (
  <button
    id={id}
    type="button"
    role="switch"
    aria-label={ariaLabel}
    aria-describedby={ariaDescribedBy}
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-accent)] ${
      checked ? 'theme-accent-bg' : 'bg-zinc-300 dark:bg-zinc-700'
    }`}
  >
    <span
      aria-hidden="true"
      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
        checked ? 'translate-x-5' : 'translate-x-0'
      }`}
    />
  </button>
);

interface KeyChordBadgesProps {
  chords: readonly (readonly ShortcutKeyToken[])[];
  isMac: boolean;
}

const KeyChordBadges: React.FC<KeyChordBadgesProps> = ({ chords, isMac }) => (
  <div className="flex flex-wrap items-center justify-end gap-1.5">
    {chords.map((chord, chordIdx) => (
      <React.Fragment key={chordIdx}>
        {chordIdx > 0 && (
          <span className="text-[11px] text-zinc-400 dark:text-zinc-500 px-0.5">or</span>
        )}
        <span className="inline-flex items-center gap-0.5">
          {chord.map((token, tokenIdx) => (
            <React.Fragment key={tokenIdx}>
              {tokenIdx > 0 && !isMac && (
                <span className="text-[10px] text-zinc-400 dark:text-zinc-500 mx-0.5">+</span>
              )}
              <kbd className="inline-flex min-w-[24px] items-center justify-center rounded-md border border-black/15 dark:border-white/15 bg-black/[0.04] dark:bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-zinc-800 dark:text-zinc-100 shadow-[0_1px_0_rgba(0,0,0,0.08)] dark:shadow-[0_1px_0_rgba(0,0,0,0.35)]">
                {formatShortcutToken(token, isMac)}
              </kbd>
            </React.Fragment>
          ))}
        </span>
      </React.Fragment>
    ))}
  </div>
);

export const SettingsApp: React.FC = () => {
  const initialThemeSnapshot = useMemo(() => readThemeBootstrap(), []);
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(readInitialSectionFromHash);
  const [searchQuery, setSearchQuery] = useState('');
  const [shortcutPlatform, setShortcutPlatform] = useState<'mac' | 'other'>(() =>
    detectIsMacPlatform() ? 'mac' : 'other'
  );

  // Visual & behavior settings
  const [theme, setTheme] = useState<ThemeMode>(initialThemeSnapshot.theme);
  const [colorTheme, setColorTheme] = useState<ColorThemeId>(initialThemeSnapshot.colorTheme);
  const [quickAccessDensity, setQuickAccessDensity] = useState<'relaxed' | 'compact'>('relaxed');
  const [tabsDensity, setTabsDensity] = useState<'relaxed' | 'compact'>('compact');
  const [showMemorySaverBar, setShowMemorySaverBar] = useState<boolean>(false);
  const [edgeTriggerEnabled, setEdgeTriggerEnabled] = useState<boolean>(false);
  const [edgeTriggerMode, setEdgeTriggerMode] = useState<EdgeTriggerMode>('push');
  const [tabPageFocusEnabled, setTabPageFocusEnabled] = useState<boolean>(true);
  const [highlightPillEnabled, setHighlightPillEnabled] = useState<boolean>(true);
  const [highlightPillActions, setHighlightPillActions] = useState<HighlightPillActions>(() => ({
    ...DEFAULT_HIGHLIGHT_PILL_ACTIONS
  }));
  const [autoArchiveInterval, setAutoArchiveIntervalState] = useState<
    'never' | '12h' | '24h' | '7d'
  >('24h');
  const [hasEdgeHostPermission, setHasEdgeHostPermission] = useState<boolean>(false);

  // Live Chrome command shortcut & async UI feedback
  const [sidebarShortcut, setSidebarShortcut] = useState<string>('');
  const [isHibernating, setIsHibernating] = useState(false);
  const [hibernateFeedback, setHibernateFeedback] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const [folderResetNotice, setFolderResetNotice] = useState<string | null>(null);
  const [unreadWhatsNewVersion, setUnreadWhatsNewVersion] = useState<string | null>(null);

  const isMountedRef = useRef<boolean>(true);
  const hasMarkedWhatsNewSeenRef = useRef<boolean>(false);
  const dirtySettingsKeysRef = useRef<Set<keyof LocalSettings>>(new Set());
  const hibernateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const folderResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const pillFieldsetId = useId();
  const quickAccessSelectId = useId();
  const workspaceSelectId = useId();
  const autoArchiveSelectId = useId();
  const activeSpaceSelectId = useId();

  const {
    allFolders,
    activeFolderIds,
    spaces,
    activeSpaceId,
    selectSpace,
    setQuickAccessFolderId,
    setWorkspaceFolderId,
    resetToDefaultFolders
  } = useBookmarks();

  const extensionVersion = useMemo(() => getExtensionVersion(), []);
  const isMacShortcuts = shortcutPlatform === 'mac';
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isSearching = normalizedSearch.length > 0;

  const resolvedPillActions = normalizeHighlightPillActions(highlightPillActions);
  const enabledPillActionCount = HIGHLIGHT_PILL_ACTION_ITEMS.reduce(
    (acc, item) => acc + (resolvedPillActions[item.key] ? 1 : 0),
    0
  );
  const allPillActionsEnabled = enabledPillActionCount === HIGHLIGHT_PILL_ACTION_ITEMS.length;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (hibernateTimerRef.current) {
        clearTimeout(hibernateTimerRef.current);
        hibernateTimerRef.current = null;
      }
      if (folderResetTimerRef.current) {
        clearTimeout(folderResetTimerRef.current);
        folderResetTimerRef.current = null;
      }
    };
  }, []);

  // Update page title & URL hash when switching sections
  useEffect(() => {
    const activeItem = SETTINGS_NAV_ITEMS.find((item) => item.id === activeSection);
    if (typeof document !== 'undefined') {
      document.title = activeItem ? `${activeItem.label} — Arctic Settings` : 'Arctic Settings';
    }
  }, [activeSection]);

  useEffect(() => {
    const handleHashChange = () => {
      const next = readInitialSectionFromHash();
      setActiveSection(next);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Press "/" anywhere outside editable controls to jump straight to search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target?.tagName === 'INPUT' &&
        (target as HTMLInputElement).type !== 'checkbox' &&
        (target as HTMLInputElement).type !== 'radio' &&
        (target as HTMLInputElement).type !== 'button';
      const isEditable =
        Boolean(target) &&
        (isTextInput ||
          target!.tagName === 'TEXTAREA' ||
          target!.tagName === 'SELECT' ||
          target!.isContentEditable);
      if (e.key === '/' && !isEditable) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Apply theme to document & follow system changes
  useEffect(() => {
    applyThemeToDocument(theme, colorTheme);
    if (theme === 'system' && typeof window.matchMedia === 'function') {
      try {
        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        if (!mediaQuery) return;
        const handleMediaChange = () => {
          applyThemeToDocument('system', colorTheme);
        };
        if (typeof mediaQuery.addEventListener === 'function') {
          mediaQuery.addEventListener('change', handleMediaChange);
          return () => mediaQuery.removeEventListener('change', handleMediaChange);
        }
        if (typeof mediaQuery.addListener === 'function') {
          mediaQuery.addListener(handleMediaChange);
          return () => mediaQuery.removeListener(handleMediaChange);
        }
      } catch {
        // ignore matchMedia errors in restricted environments
      }
    }
  }, [theme, colorTheme]);

  // Check optional host permissions & subscribe to permission changes
  const refreshHostPermission = useCallback(async () => {
    try {
      if (!chrome?.permissions?.contains) return;
      const granted = await chrome.permissions.contains({ origins: EDGE_TRIGGER_ORIGINS });
      if (isMountedRef.current) {
        setHasEdgeHostPermission(Boolean(granted));
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshHostPermission();

    const handlePermissionsChanged = () => {
      void refreshHostPermission();
    };
    chrome?.permissions?.onAdded?.addListener(handlePermissionsChanged);
    chrome?.permissions?.onRemoved?.addListener(handlePermissionsChanged);
    return () => {
      chrome?.permissions?.onAdded?.removeListener(handlePermissionsChanged);
      chrome?.permissions?.onRemoved?.removeListener(handlePermissionsChanged);
    };
  }, [refreshHostPermission]);

  // Load initial settings & subscribe to live cross-context storage sync
  useEffect(() => {
    let cancelled = false;

    const loadSettings = async () => {
      try {
        if (!chrome?.storage?.local?.get) return;
        const res = (await chrome.storage.local.get([
          'theme',
          'colorTheme',
          'quickAccessDensity',
          'tabsDensity',
          'densityMode',
          'showMemorySaverBar',
          'edgeTriggerEnabled',
          'edgeTriggerMode',
          'tabPageFocusEnabled',
          'highlightPillEnabled',
          'highlightPillActions',
          'autoArchiveInterval',
          WHATS_NEW_LAST_SEEN_KEY,
          WHATS_NEW_UNREAD_VERSION_KEY
        ])) as LocalSettings;

        if (cancelled || !isMountedRef.current) return;
        const dirty = dirtySettingsKeysRef.current;

        if (!dirty.has('theme') && isValidThemeMode(res.theme)) {
          setTheme(res.theme);
          persistThemeBootstrap({ theme: res.theme });
        }
        if (!dirty.has('colorTheme') && isValidColorTheme(res.colorTheme)) {
          setColorTheme(res.colorTheme);
          persistThemeBootstrap({ colorTheme: res.colorTheme });
        }
        if (!dirty.has('quickAccessDensity')) {
          if (res.quickAccessDensity === 'relaxed' || res.quickAccessDensity === 'compact') {
            setQuickAccessDensity(res.quickAccessDensity);
          } else if (res.densityMode === 'relaxed' || res.densityMode === 'compact') {
            setQuickAccessDensity(res.densityMode);
          }
        }
        if (
          !dirty.has('tabsDensity') &&
          (res.tabsDensity === 'relaxed' || res.tabsDensity === 'compact')
        ) {
          setTabsDensity(res.tabsDensity);
        }
        if (
          !dirty.has('showMemorySaverBar') &&
          typeof res.showMemorySaverBar === 'boolean'
        ) {
          setShowMemorySaverBar(res.showMemorySaverBar);
        }
        if (
          !dirty.has('edgeTriggerEnabled') &&
          typeof res.edgeTriggerEnabled === 'boolean'
        ) {
          setEdgeTriggerEnabled(res.edgeTriggerEnabled);
        }
        if (
          !dirty.has('edgeTriggerMode') &&
          (res.edgeTriggerMode === 'push' || res.edgeTriggerMode === 'hover')
        ) {
          setEdgeTriggerMode(res.edgeTriggerMode);
        }
        if (
          !dirty.has('tabPageFocusEnabled') &&
          typeof res.tabPageFocusEnabled === 'boolean'
        ) {
          setTabPageFocusEnabled(res.tabPageFocusEnabled);
        }
        if (
          !dirty.has('highlightPillEnabled') &&
          typeof res.highlightPillEnabled === 'boolean'
        ) {
          setHighlightPillEnabled(res.highlightPillEnabled);
        }
        if (!dirty.has('highlightPillActions') && res.highlightPillActions !== undefined) {
          setHighlightPillActions(normalizeHighlightPillActions(res.highlightPillActions));
        }
        if (
          !dirty.has('autoArchiveInterval') &&
          (res.autoArchiveInterval === 'never' ||
            res.autoArchiveInterval === '12h' ||
            res.autoArchiveInterval === '24h' ||
            res.autoArchiveInterval === '7d')
        ) {
          setAutoArchiveIntervalState(res.autoArchiveInterval);
        }
        if (!hasMarkedWhatsNewSeenRef.current) {
          setUnreadWhatsNewVersion(
            normalizeUnreadWhatsNewVersion(
              res.whatsNewUnreadVersion,
              res.lastSeenWhatsNewVersion
            )
          );
        }
      } catch {
        // ignore storage errors
      }
    };

    void loadSettings();

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName !== 'local' || !isMountedRef.current) return;
      const dirty = dirtySettingsKeysRef.current;

      if (changes.theme && isValidThemeMode(changes.theme.newValue)) {
        dirty.add('theme');
        setTheme(changes.theme.newValue);
        persistThemeBootstrap({ theme: changes.theme.newValue });
      }
      if (changes.colorTheme && isValidColorTheme(changes.colorTheme.newValue)) {
        dirty.add('colorTheme');
        setColorTheme(changes.colorTheme.newValue);
        persistThemeBootstrap({ colorTheme: changes.colorTheme.newValue });
      }
      if (
        changes.quickAccessDensity &&
        (changes.quickAccessDensity.newValue === 'relaxed' ||
          changes.quickAccessDensity.newValue === 'compact')
      ) {
        dirty.add('quickAccessDensity');
        setQuickAccessDensity(changes.quickAccessDensity.newValue);
      }
      if (
        changes.tabsDensity &&
        (changes.tabsDensity.newValue === 'relaxed' ||
          changes.tabsDensity.newValue === 'compact')
      ) {
        dirty.add('tabsDensity');
        setTabsDensity(changes.tabsDensity.newValue);
      }
      if (
        changes.showMemorySaverBar &&
        typeof changes.showMemorySaverBar.newValue === 'boolean'
      ) {
        dirty.add('showMemorySaverBar');
        setShowMemorySaverBar(changes.showMemorySaverBar.newValue);
      }
      if (
        changes.edgeTriggerEnabled &&
        typeof changes.edgeTriggerEnabled.newValue === 'boolean'
      ) {
        dirty.add('edgeTriggerEnabled');
        setEdgeTriggerEnabled(changes.edgeTriggerEnabled.newValue);
        if (changes.edgeTriggerEnabled.newValue) {
          void refreshHostPermission();
        }
      }
      if (
        changes.edgeTriggerMode &&
        (changes.edgeTriggerMode.newValue === 'push' ||
          changes.edgeTriggerMode.newValue === 'hover')
      ) {
        dirty.add('edgeTriggerMode');
        setEdgeTriggerMode(changes.edgeTriggerMode.newValue);
      }
      if (
        changes.tabPageFocusEnabled &&
        typeof changes.tabPageFocusEnabled.newValue === 'boolean'
      ) {
        dirty.add('tabPageFocusEnabled');
        setTabPageFocusEnabled(changes.tabPageFocusEnabled.newValue);
        if (changes.tabPageFocusEnabled.newValue) {
          void refreshHostPermission();
        }
      }
      if (
        changes.highlightPillEnabled &&
        typeof changes.highlightPillEnabled.newValue === 'boolean'
      ) {
        dirty.add('highlightPillEnabled');
        setHighlightPillEnabled(changes.highlightPillEnabled.newValue);
        if (changes.highlightPillEnabled.newValue) {
          void refreshHostPermission();
        }
      }
      if (changes.highlightPillActions !== undefined) {
        dirty.add('highlightPillActions');
        setHighlightPillActions(
          normalizeHighlightPillActions(changes.highlightPillActions.newValue)
        );
      }
      if (
        changes.autoArchiveInterval &&
        (changes.autoArchiveInterval.newValue === 'never' ||
          changes.autoArchiveInterval.newValue === '12h' ||
          changes.autoArchiveInterval.newValue === '24h' ||
          changes.autoArchiveInterval.newValue === '7d')
      ) {
        dirty.add('autoArchiveInterval');
        setAutoArchiveIntervalState(changes.autoArchiveInterval.newValue);
      }
      if (
        changes[WHATS_NEW_UNREAD_VERSION_KEY] !== undefined ||
        changes[WHATS_NEW_LAST_SEEN_KEY] !== undefined
      ) {
        if (changes[WHATS_NEW_UNREAD_VERSION_KEY] !== undefined) {
          const nextUnread = normalizeUnreadWhatsNewVersion(
            changes[WHATS_NEW_UNREAD_VERSION_KEY].newValue,
            changes[WHATS_NEW_LAST_SEEN_KEY]?.newValue
          );
          setUnreadWhatsNewVersion(hasMarkedWhatsNewSeenRef.current ? null : nextUnread);
        } else if (changes[WHATS_NEW_LAST_SEEN_KEY]?.newValue) {
          const nextLastSeen = changes[WHATS_NEW_LAST_SEEN_KEY].newValue;
          setUnreadWhatsNewVersion((prev) =>
            normalizeUnreadWhatsNewVersion(prev, nextLastSeen)
          );
        }
      }
    };

    chrome?.storage?.onChanged?.addListener(handleStorageChange);
    return () => {
      cancelled = true;
      chrome?.storage?.onChanged?.removeListener(handleStorageChange);
    };
  }, [refreshHostPermission]);

  // Live Sidebar Toggle Shortcut via chrome.commands.getAll()
  const refreshSidebarShortcut = useCallback(async () => {
    try {
      if (!chrome?.commands?.getAll) return;
      const commands = await chrome.commands.getAll();
      if (!isMountedRef.current || !Array.isArray(commands)) return;
      const toggleCmd = commands.find((c) => c.name === '_execute_action');
      const nextShortcut = (toggleCmd?.shortcut || '').trim();
      setSidebarShortcut((prev) => (prev === nextShortcut ? prev : nextShortcut));
    } catch {
      // ignore
    }
  }, []);

  const showGlobalShortcutCard = isSearching
    ? matchesSearchQuery(
        `${SETTING_SEARCH_INDEX['global-shortcut']} ${sidebarShortcut}`,
        normalizedSearch
      )
    : activeSection === 'shortcuts';

  useEffect(() => {
    void refreshSidebarShortcut();

    const handleFocus = () => {
      void refreshSidebarShortcut();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshSidebarShortcut();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshSidebarShortcut]);

  useEffect(() => {
    if (!showGlobalShortcutCard) return;
    void refreshSidebarShortcut();
    const pollId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void refreshSidebarShortcut();
      }
    }, 1500);

    return () => {
      clearInterval(pollId);
    };
  }, [showGlobalShortcutCard, refreshSidebarShortcut]);

  const handleSelectSection = useCallback((sectionId: SettingsSectionId) => {
    setActiveSection(sectionId);
    setSearchQuery('');
    if (typeof window !== 'undefined') {
      if (window.history?.replaceState) {
        try {
          window.history.replaceState(null, '', `#${sectionId}`);
        } catch {
          // ignore history API errors in restricted environments
        }
      }
      if (typeof window.scrollTo === 'function') {
        try {
          window.scrollTo({ top: 0, behavior: 'auto' });
        } catch {
          // ignore scrollTo errors in jsdom
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!isSearching && activeSection === 'whats-new') {
      hasMarkedWhatsNewSeenRef.current = true;
      setUnreadWhatsNewVersion(null);
      void markWhatsNewAsSeen(LATEST_WHATS_NEW_VERSION);
    }
  }, [activeSection, isSearching]);

  // Handlers for all settings
  const handleSelectThemeMode = useCallback((mode: ThemeMode) => {
    dirtySettingsKeysRef.current.add('theme');
    setTheme(mode);
    persistThemeBootstrap({ theme: mode });
    void chrome?.storage?.local?.set?.({ theme: mode } as LocalSettings);
  }, []);

  const handleSelectColorTheme = useCallback((newTheme: ColorThemeId) => {
    dirtySettingsKeysRef.current.add('colorTheme');
    setColorTheme(newTheme);
    if (isComfortColorTheme(newTheme)) {
      dirtySettingsKeysRef.current.add('theme');
      setTheme('soft');
      persistThemeBootstrap({ theme: 'soft', colorTheme: newTheme });
      void chrome?.storage?.local?.set?.({ theme: 'soft', colorTheme: newTheme } as LocalSettings);
    } else {
      persistThemeBootstrap({ colorTheme: newTheme });
      void chrome?.storage?.local?.set?.({ colorTheme: newTheme } as LocalSettings);
    }
  }, []);

  const handleToggleQuickAccessDensity = useCallback((mode: 'relaxed' | 'compact') => {
    dirtySettingsKeysRef.current.add('quickAccessDensity');
    setQuickAccessDensity(mode);
    void chrome?.storage?.local?.set?.({ quickAccessDensity: mode } as LocalSettings);
  }, []);

  const handleToggleTabsDensity = useCallback((mode: 'relaxed' | 'compact') => {
    dirtySettingsKeysRef.current.add('tabsDensity');
    setTabsDensity(mode);
    void chrome?.storage?.local?.set?.({ tabsDensity: mode } as LocalSettings);
  }, []);

  const handleToggleMemorySaverBar = useCallback((show: boolean) => {
    dirtySettingsKeysRef.current.add('showMemorySaverBar');
    setShowMemorySaverBar(show);
    void chrome?.storage?.local?.set?.({ showMemorySaverBar: show } as LocalSettings);
  }, []);

  const handleSetAutoArchiveInterval = useCallback((val: 'never' | '12h' | '24h' | '7d') => {
    dirtySettingsKeysRef.current.add('autoArchiveInterval');
    setAutoArchiveIntervalState(val);
    void chrome?.storage?.local?.set?.({ autoArchiveInterval: val } as LocalSettings);
  }, []);

  const handleToggleEdgeTrigger = useCallback(
    async (enabled: boolean) => {
      if (!enabled) {
        dirtySettingsKeysRef.current.add('edgeTriggerEnabled');
        setEdgeTriggerEnabled(false);
        await chrome?.storage?.local?.set?.({ edgeTriggerEnabled: false } as LocalSettings);
        sendRuntimeMessageSafely({ type: 'SYNC_EDGE_TRIGGER', injectIntoOpenTabs: false });
        return;
      }

      if (!hasEdgeHostPermission && chrome?.permissions?.request) {
        try {
          const granted = await chrome.permissions.request({ origins: EDGE_TRIGGER_ORIGINS });
          if (!granted || !isMountedRef.current) return;
        } catch {
          return;
        }
      }

      dirtySettingsKeysRef.current.add('edgeTriggerEnabled');
      setHasEdgeHostPermission(true);
      setEdgeTriggerEnabled(true);
      await chrome?.storage?.local?.set?.({ edgeTriggerEnabled: true } as LocalSettings);
      sendRuntimeMessageSafely({ type: 'SYNC_EDGE_TRIGGER', injectIntoOpenTabs: true });
    },
    [hasEdgeHostPermission]
  );

  const handleChangeEdgeTriggerMode = useCallback((nextMode: EdgeTriggerMode) => {
    dirtySettingsKeysRef.current.add('edgeTriggerMode');
    setEdgeTriggerMode(nextMode);
    void chrome?.storage?.local?.set?.({ edgeTriggerMode: nextMode } as LocalSettings);
  }, []);

  const handleToggleTabPageFocus = useCallback(
    async (enabled: boolean) => {
      if (!enabled) {
        dirtySettingsKeysRef.current.add('tabPageFocusEnabled');
        setTabPageFocusEnabled(false);
        await chrome?.storage?.local?.set?.({ tabPageFocusEnabled: false } as LocalSettings);
        return;
      }

      if (!hasEdgeHostPermission && chrome?.permissions?.request) {
        try {
          const granted = await chrome.permissions.request({ origins: EDGE_TRIGGER_ORIGINS });
          if (!granted || !isMountedRef.current) return;
        } catch {
          return;
        }
      }

      dirtySettingsKeysRef.current.add('tabPageFocusEnabled');
      setHasEdgeHostPermission(true);
      setTabPageFocusEnabled(true);
      await chrome?.storage?.local?.set?.({ tabPageFocusEnabled: true } as LocalSettings);
    },
    [hasEdgeHostPermission]
  );

  const handleToggleHighlightPill = useCallback(
    async (enabled: boolean) => {
      if (!enabled) {
        dirtySettingsKeysRef.current.add('highlightPillEnabled');
        setHighlightPillEnabled(false);
        await chrome?.storage?.local?.set?.({ highlightPillEnabled: false } as LocalSettings);
        sendRuntimeMessageSafely({
          type: 'SYNC_HIGHLIGHT_PILL',
          injectIntoOpenTabs: false
        });
        return;
      }

      if (!hasEdgeHostPermission && chrome?.permissions?.request) {
        try {
          const granted = await chrome.permissions.request({ origins: EDGE_TRIGGER_ORIGINS });
          if (!granted || !isMountedRef.current) return;
        } catch {
          return;
        }
      }

      dirtySettingsKeysRef.current.add('highlightPillEnabled');
      setHasEdgeHostPermission(true);
      setHighlightPillEnabled(true);
      await chrome?.storage?.local?.set?.({ highlightPillEnabled: true } as LocalSettings);
      sendRuntimeMessageSafely({
        type: 'SYNC_HIGHLIGHT_PILL',
        injectIntoOpenTabs: true
      });
    },
    [hasEdgeHostPermission]
  );

  const handleChangeHighlightPillActions = useCallback((nextActions: HighlightPillActions) => {
    dirtySettingsKeysRef.current.add('highlightPillActions');
    const normalized = normalizeHighlightPillActions(nextActions);
    setHighlightPillActions(normalized);
    void chrome?.storage?.local?.set?.({ highlightPillActions: normalized } as LocalSettings);
  }, []);

  const handleOpenChromeAppearance = useCallback(async () => {
    try {
      await chrome?.storage?.local?.set?.({ hasDismissedLeftSideTip: true } as LocalSettings);
    } catch {
      // ignore
    }
    try {
      await chrome?.tabs?.create?.({ url: 'chrome://settings/appearance' });
    } catch {
      // ignore
    }
  }, []);

  const handleOpenShortcutSettings = useCallback(async () => {
    const shortcutsUrl = 'chrome://extensions/shortcuts';
    try {
      if (chrome?.tabs?.query && chrome?.tabs?.update) {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        const existing = Array.isArray(tabs)
          ? tabs.find(
              (t) =>
                typeof t.id === 'number' &&
                (t.url?.startsWith(shortcutsUrl) || t.pendingUrl?.startsWith(shortcutsUrl))
            )
          : undefined;
        if (existing && typeof existing.id === 'number') {
          await chrome.tabs.update(existing.id, { active: true });
          return;
        }
      }
      await chrome?.tabs?.create?.({ url: shortcutsUrl });
    } catch {
      try {
        await chrome?.tabs?.create?.({ url: shortcutsUrl });
      } catch {
        // ignore
      }
    }
  }, []);

  const handleHibernate = useCallback(async () => {
    if (isHibernating) return;
    if (hibernateTimerRef.current) {
      clearTimeout(hibernateTimerRef.current);
      hibernateTimerRef.current = null;
    }
    setIsHibernating(true);
    setHibernateFeedback(null);

    try {
      let count = 0;
      let skippedAudibleCount = 0;
      const currentTabs = (await chrome?.tabs?.query?.({ currentWindow: true })) || [];
      for (const tab of currentTabs) {
        if (typeof tab.id === 'number' && !tab.active && !tab.discarded) {
          if (tab.audible) {
            skippedAudibleCount++;
            continue;
          }
          try {
            await chrome.tabs.discard(tab.id);
            count++;
          } catch {
            // ignore tabs Chrome cannot discard
          }
        }
      }

      if (!isMountedRef.current) return;
      if (count > 0) {
        const audibleSuffix =
          skippedAudibleCount > 0 ? ` (${skippedAudibleCount} playing audio kept awake)` : '';
        setHibernateFeedback({
          text: `Hibernated ${count} background ${count === 1 ? 'tab' : 'tabs'} (~${count * 75} MB freed)${audibleSuffix}`
        });
      } else if (skippedAudibleCount > 0) {
        setHibernateFeedback({
          text: `Skipped ${skippedAudibleCount} background ${skippedAudibleCount === 1 ? 'tab' : 'tabs'} currently playing audio.`
        });
      } else {
        setHibernateFeedback({
          text: 'All background tabs are already hibernated (or only active tab open).'
        });
      }
    } catch {
      if (!isMountedRef.current) return;
      setHibernateFeedback({ text: 'Could not hibernate tabs', isError: true });
    } finally {
      if (isMountedRef.current) {
        setIsHibernating(false);
        hibernateTimerRef.current = setTimeout(() => {
          hibernateTimerRef.current = null;
          if (isMountedRef.current) {
            setHibernateFeedback(null);
          }
        }, 4000);
      }
    }
  }, [isHibernating]);

  const handleResetFolders = useCallback(async () => {
    if (folderResetTimerRef.current) {
      clearTimeout(folderResetTimerRef.current);
      folderResetTimerRef.current = null;
    }
    await resetToDefaultFolders();
    if (!isMountedRef.current) return;
    setFolderResetNotice('Reset folder mappings to default Arctic folders.');
    folderResetTimerRef.current = setTimeout(() => {
      folderResetTimerRef.current = null;
      if (isMountedRef.current) {
        setFolderResetNotice(null);
      }
    }, 3500);
  }, [resetToDefaultFolders]);

  const effectiveEdgeTriggerEnabled = edgeTriggerEnabled && hasEdgeHostPermission;
  const effectiveTabPageFocusEnabled = tabPageFocusEnabled && hasEdgeHostPermission;
  const effectiveHighlightPillEnabled = highlightPillEnabled && hasEdgeHostPermission;

  const isCardVisible = (key: SettingCardKey, section: SettingsSectionId): boolean => {
    if (!isSearching) {
      return activeSection === section;
    }
    return matchesSearchQuery(SETTING_SEARCH_INDEX[key], normalizedSearch);
  };

  const filteredShortcutGroups = useMemo(() => {
    return ARCTIC_SHORTCUT_GROUPS.map((group) => ({
      group,
      items: matchesShortcutGroup(group, normalizedSearch, isMacShortcuts)
    })).filter((entry) => entry.items.length > 0);
  }, [normalizedSearch, isMacShortcuts]);

  const showShortcutGroups = isSearching
    ? filteredShortcutGroups.length > 0
    : activeSection === 'shortcuts';

  const hasValidQuickAccessSelection = Boolean(
    activeFolderIds.quickAccessId &&
      allFolders.some((f) => f.id === activeFolderIds.quickAccessId)
  );
  const hasValidWorkspaceSelection = Boolean(
    activeFolderIds.workspaceId &&
      allFolders.some((f) => f.id === activeFolderIds.workspaceId)
  );

  const hasAnySearchMatch = useMemo(() => {
    if (!isSearching) return true;
    const anyCardMatches = (Object.keys(SETTING_SEARCH_INDEX) as SettingCardKey[]).some((key) =>
      matchesSearchQuery(SETTING_SEARCH_INDEX[key], normalizedSearch)
    );
    return anyCardMatches || showGlobalShortcutCard || filteredShortcutGroups.length > 0;
  }, [isSearching, normalizedSearch, showGlobalShortcutCard, filteredShortcutGroups]);

  const activeNavMeta =
    SETTINGS_NAV_ITEMS.find((item) => item.id === activeSection) || SETTINGS_NAV_ITEMS[0];

  const cardSurfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--theme-header-bg)',
    borderColor: 'var(--theme-border-subtle)'
  };

  return (
    <div
      style={{ background: 'var(--theme-bg-gradient)' }}
      className="min-h-screen w-full text-zinc-900 dark:text-zinc-100 transition-colors duration-200"
    >
      {/* Skip Link for Keyboard Accessibility */}
      <a
        href="#settings-main-heading"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:bg-white focus:text-zinc-900 focus:shadow-lg focus:outline focus:outline-2 focus:outline-[var(--theme-accent)]"
      >
        Skip to settings content
      </a>

      <div className="mx-auto flex min-h-screen max-w-6xl flex-col md:flex-row">
        {/* Left Navigation Sidebar */}
        <aside
          style={{ borderColor: 'var(--theme-border-subtle)' }}
          className="w-full border-b md:w-64 md:flex-shrink-0 md:border-b-0 md:border-r md:sticky md:top-0 md:h-screen md:overflow-y-auto"
        >
          <div className="flex flex-col gap-4 px-5 py-5">
            {/* Brand Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="./icons/icon48.png"
                  alt=""
                  aria-hidden="true"
                  className="h-8 w-8 rounded-lg shadow-sm flex-shrink-0"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold tracking-tight text-zinc-900 dark:text-white truncate">
                      Arctic Settings
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSelectSection('whats-new')}
                      title="View What's New"
                      aria-label={`v${extensionVersion} — View What's New`}
                      className="rounded-full bg-black/[0.06] hover:bg-black/[0.12] dark:bg-white/10 dark:hover:bg-white/20 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-accent)]"
                    >
                      v{extensionVersion}
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                    Changes sync live to sidebar
                  </p>
                </div>
              </div>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search settings and shortcuts"
                placeholder="Search settings & shortcuts..."
                style={{
                  backgroundColor: 'var(--theme-surface-bg)',
                  borderColor: 'var(--theme-border-subtle)'
                }}
                className="w-full rounded-lg border py-1.5 pl-8 pr-7 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-[var(--theme-accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)]/30 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:bg-black/5 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Category Navigation */}
            <nav aria-label="Settings categories">
              <ul className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0">
                {SETTINGS_NAV_ITEMS.map(({ id, label, Icon }) => {
                  const isActive = !isSearching && activeSection === id;
                  const showNavDot = id === 'whats-new' && Boolean(unreadWhatsNewVersion) && !isActive;
                  return (
                    <li key={id} className="flex-shrink-0 md:flex-shrink">
                      <button
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        {...(showNavDot
                          ? ({
                              'aria-description': `New update v${unreadWhatsNewVersion} available`
                            } as React.AriaAttributes)
                          : {})}
                        onClick={() => handleSelectSection(id)}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-accent)] ${
                          isActive
                            ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                            : 'text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-zinc-900 dark:hover:text-white'
                        }`}
                      >
                        <Icon
                          aria-hidden="true"
                          className={`h-4 w-4 flex-shrink-0 ${
                            isActive ? 'theme-accent-text' : 'opacity-75'
                          }`}
                        />
                        <span className="whitespace-nowrap">{label}</span>
                        {showNavDot && (
                          <span
                            data-testid="settings-nav-whats-new-dot"
                            aria-hidden="true"
                            className="ml-auto h-1.5 w-1.5 flex-shrink-0 rounded-full theme-active-indicator"
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 px-5 py-6 sm:px-8 md:px-10 md:py-8">
          <div className="mx-auto max-w-3xl space-y-6">
            {/* Page Heading */}
            <header className="space-y-1">
              <h1
                id="settings-main-heading"
                tabIndex={-1}
                className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white focus:outline-none"
              >
                {isSearching ? `Search results for "${searchQuery.trim()}"` : activeNavMeta.label}
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {isSearching
                  ? 'Showing matching settings and keyboard shortcuts across all categories.'
                  : activeNavMeta.description}
              </p>
            </header>

            {!hasAnySearchMatch && (
              <div
                role="status"
                style={cardSurfaceStyle}
                className="flex flex-col items-center justify-center gap-3 rounded-2xl border p-8 text-center"
              >
                <Search className="h-6 w-6 text-zinc-400" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                    No matching settings or shortcuts
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Try searching for &quot;theme&quot;, &quot;edge&quot;, &quot;highlight&quot;,
                    &quot;hibernate&quot;, or &quot;space&quot;.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="rounded-lg bg-black/5 dark:bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:bg-black/10 dark:hover:bg-white/15 transition-colors"
                >
                  Reset search
                </button>
              </div>
            )}

            {/* ============================================================
                APPEARANCE SECTION
               ============================================================ */}
            {isCardVisible('theme-mode', 'appearance') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <Palette className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      Theme Mode
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Choose between Light, low-glare Soft mid-tone, Dark, or follow your OS theme.
                    </p>
                  </div>
                </div>

                <div
                  role="group"
                  aria-label="Theme Mode"
                  className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-black/[0.04] dark:bg-white/[0.04] p-1 rounded-xl border border-black/5 dark:border-white/5"
                >
                  {(
                    [
                      {
                        mode: 'light' as const,
                        label: 'Light',
                        Icon: Sun,
                        iconClass: 'text-amber-500',
                        hint: 'Bright light surfaces'
                      },
                      {
                        mode: 'soft' as const,
                        label: 'Soft',
                        Icon: Sunset,
                        iconClass: 'text-rose-400',
                        hint: 'Low-glare mid-tone (neither stark light nor pitch dark)'
                      },
                      {
                        mode: 'dark' as const,
                        label: 'Dark',
                        Icon: Moon,
                        iconClass: 'text-indigo-400',
                        hint: 'Deep dark surfaces'
                      },
                      {
                        mode: 'system' as const,
                        label: 'System',
                        Icon: Monitor,
                        iconClass: 'text-cyan-500',
                        hint: 'Match your operating system'
                      }
                    ] as const
                  ).map(({ mode, label, Icon, iconClass, hint }) => {
                    const selected = theme === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        title={hint}
                        aria-pressed={selected}
                        onClick={() => handleSelectThemeMode(mode)}
                        className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-accent)] ${
                          selected
                            ? 'bg-white dark:bg-white/20 text-zinc-900 dark:text-white shadow-sm'
                            : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 flex-shrink-0 ${iconClass}`} aria-hidden="true" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {isCardVisible('palettes', 'appearance') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-5"
              >
                <div className="space-y-0.5">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                    <Sparkles className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                    Color Palettes
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Instantly themes Arctic Sidebar, Command Bar, Edge Stripe, and Settings.
                  </p>
                </div>

                {/* Comfort Mid-Tones */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Comfort Mid-Tones
                    </h3>
                    <span className="rounded-full bg-black/5 dark:bg-white/10 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                      Easy on Eyes
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {COLOR_THEMES.filter((t) => t.category === 'comfort').map((t) => {
                      const isSelected = colorTheme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => handleSelectColorTheme(t.id)}
                          className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-accent)] ${
                            isSelected
                              ? 'theme-active-card text-zinc-900 dark:text-white'
                              : 'border-black/8 dark:border-white/8 hover:border-black/20 dark:hover:border-white/20 bg-black/[0.02] dark:bg-white/[0.02]'
                          }`}
                        >
                          <div
                            style={{ background: t.swatchGradient }}
                            aria-hidden="true"
                            className="h-7 w-7 flex-shrink-0 rounded-full border border-black/15 dark:border-white/20 shadow-inner"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">{t.name}</div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              {t.tag}
                            </div>
                          </div>
                          {isSelected && (
                            <Check
                              aria-hidden="true"
                              className="h-4 w-4 flex-shrink-0 theme-accent-text stroke-[2.5]"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Classic Palettes */}
                <div className="space-y-2.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Classic Palettes
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {COLOR_THEMES.filter((t) => t.category !== 'comfort').map((t) => {
                      const isSelected = colorTheme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => handleSelectColorTheme(t.id)}
                          className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-accent)] ${
                            isSelected
                              ? 'theme-active-card text-zinc-900 dark:text-white'
                              : 'border-black/8 dark:border-white/8 hover:border-black/20 dark:hover:border-white/20 bg-black/[0.02] dark:bg-white/[0.02]'
                          }`}
                        >
                          <div
                            style={{ background: t.swatchGradient }}
                            aria-hidden="true"
                            className="h-7 w-7 flex-shrink-0 rounded-full border border-black/15 dark:border-white/20 shadow-inner"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">{t.name}</div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              {t.tag}
                            </div>
                          </div>
                          {isSelected && (
                            <Check
                              aria-hidden="true"
                              className="h-4 w-4 flex-shrink-0 theme-accent-text stroke-[2.5]"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}

            {isCardVisible('density', 'appearance') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm divide-y divide-black/[0.06] dark:divide-white/[0.06]"
              >
                {/* Quick Access Density */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <LayoutGrid className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      Quick Access Density
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Relaxed mode shows favicons and short labels in card tiles. Compact mode
                      shows icon-only square tiles.
                    </p>
                  </div>
                  <div
                    role="group"
                    aria-label="Quick Access Density"
                    className="inline-flex flex-shrink-0 items-center gap-1 rounded-lg border border-black/5 dark:border-white/5 bg-black/5 dark:bg-white/5 p-0.5 self-start sm:self-center"
                  >
                    <button
                      type="button"
                      aria-pressed={quickAccessDensity === 'relaxed'}
                      onClick={() => handleToggleQuickAccessDensity('relaxed')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        quickAccessDensity === 'relaxed'
                          ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      Relaxed
                    </button>
                    <button
                      type="button"
                      aria-pressed={quickAccessDensity === 'compact'}
                      onClick={() => handleToggleQuickAccessDensity('compact')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        quickAccessDensity === 'compact'
                          ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      Compact
                    </button>
                  </div>
                </div>

                {/* Tabs Density */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <LayoutGrid className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      Tabs Density
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Relaxed mode displays two-line rows with domain details. Compact mode uses
                      streamlined single-line rows.
                    </p>
                  </div>
                  <div
                    role="group"
                    aria-label="Tabs Density"
                    className="inline-flex flex-shrink-0 items-center gap-1 rounded-lg border border-black/5 dark:border-white/5 bg-black/5 dark:bg-white/5 p-0.5 self-start sm:self-center"
                  >
                    <button
                      type="button"
                      aria-pressed={tabsDensity === 'relaxed'}
                      onClick={() => handleToggleTabsDensity('relaxed')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        tabsDensity === 'relaxed'
                          ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      Relaxed
                    </button>
                    <button
                      type="button"
                      aria-pressed={tabsDensity === 'compact'}
                      onClick={() => handleToggleTabsDensity('compact')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        tabsDensity === 'compact'
                          ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      Compact
                    </button>
                  </div>
                </div>
              </section>
            )}

            {isCardVisible('sidebar-position', 'appearance') && (
              /* @chrome-workaround(sidepanel-dock-layout): Chrome lacks chrome.sidePanel.setLayout({ side }), so we deep-link to chrome://settings/appearance */
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-2"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <PanelLeft className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      Sidebar Position (Left / Right)
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Chrome places side panels on the right by default. You can display Arctic on
                      the left side in Chrome settings.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenChromeAppearance()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 px-3 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 transition-colors flex-shrink-0 self-start sm:self-center"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Chrome Appearance</span>
                  </button>
                </div>
                <p className="text-[11px] italic text-zinc-400 dark:text-zinc-500">
                  In Chrome Settings &rarr; Appearance &rarr; Side panel &rarr; choose &quot;Show on
                  left&quot;.
                </p>
              </section>
            )}

            {/* ============================================================
                BROWSING & OVERLAYS SECTION
               ============================================================ */}
            {isCardVisible('edge-trigger', 'browsing') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <PanelLeftClose className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      Edge Trigger When Hidden
                    </h2>
                    <p
                      id="edge-trigger-desc"
                      className="text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Show a slim vertical Quick Access &amp; Space tabs stripe on the screen edge
                      when the sidebar is hidden.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={effectiveEdgeTriggerEnabled}
                    ariaLabel="Edge Trigger When Hidden"
                    ariaDescribedBy="edge-trigger-desc"
                    onChange={(next) => void handleToggleEdgeTrigger(next)}
                  />
                </div>

                {effectiveEdgeTriggerEnabled && (
                  <div className="space-y-2.5 pt-3 border-t border-black/[0.06] dark:border-white/[0.06]">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Edge Stripe Behavior
                      </span>
                      <div
                        role="group"
                        aria-label="Edge Stripe Behavior"
                        className="inline-flex items-center gap-1 rounded-lg border border-black/5 dark:border-white/5 bg-black/5 dark:bg-white/5 p-0.5 self-start sm:self-center"
                      >
                        <button
                          type="button"
                          aria-pressed={edgeTriggerMode === 'push'}
                          onClick={() => handleChangeEdgeTriggerMode('push')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                            edgeTriggerMode === 'push'
                              ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                              : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                          }`}
                        >
                          Push Page (No overlap)
                        </button>
                        <button
                          type="button"
                          aria-pressed={edgeTriggerMode === 'hover'}
                          onClick={() => handleChangeEdgeTriggerMode('hover')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                            edgeTriggerMode === 'hover'
                              ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                              : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                          }`}
                        >
                          Auto-Hide on Hover
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {edgeTriggerMode === 'push'
                        ? 'Shifts webpage content inward by 36px while hidden so nothing on the page is covered.'
                        : 'Keeps webpages at full width and slides the stripe out when your mouse touches the screen edge.'}
                    </p>
                    <p className="text-[11px] italic text-zinc-400 dark:text-zinc-500">
                      Note: Chrome blocks page overlays on internal chrome:// pages and the Chrome
                      Web Store — use your sidebar toggle shortcut or toolbar icon on those tabs.
                    </p>
                  </div>
                )}
              </section>
            )}

            {isCardVisible('page-focus', 'browsing') && (
              <section style={cardSurfaceStyle} className="rounded-2xl border p-5 shadow-sm">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <Keyboard className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      Page Focus &amp; Media Keys on Tab Switch
                    </h2>
                    <p id="page-focus-desc" className="text-xs text-zinc-500 dark:text-zinc-400">
                      Auto-focus video players (like YouTube) and forward media &amp; scroll keys
                      (Space, Arrows, J/K/L/M) right after switching tabs.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={effectiveTabPageFocusEnabled}
                    ariaLabel="Page Focus & Media Keys on Tab Switch"
                    ariaDescribedBy="page-focus-desc"
                    onChange={(next) => void handleToggleTabPageFocus(next)}
                  />
                </div>
              </section>
            )}

            {isCardVisible('highlight-pill', 'browsing') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <Quote className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      On-Page Highlight Pill (Share &amp; Save Quotes)
                    </h2>
                    <p
                      id="highlight-pill-desc"
                      className="text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Show a floating action toolbar when selecting text on any webpage, and choose
                      which buttons appear.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={effectiveHighlightPillEnabled}
                    ariaLabel="On-Page Highlight Pill (Share & Save Quotes)"
                    ariaDescribedBy="highlight-pill-desc"
                    onChange={(next) => void handleToggleHighlightPill(next)}
                  />
                </div>

                {effectiveHighlightPillEnabled && (
                  <fieldset className="relative min-w-0 border-0 border-t border-black/[0.06] dark:border-white/[0.06] p-0 pt-3.5 m-0 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <legend className="text-xs font-medium text-zinc-700 dark:text-zinc-300 p-0">
                        Visible Pill Buttons ({enabledPillActionCount}/
                        {HIGHLIGHT_PILL_ACTION_ITEMS.length})
                      </legend>
                      {!allPillActionsEnabled && (
                        <button
                          type="button"
                          onClick={() =>
                            handleChangeHighlightPillActions({ ...DEFAULT_HIGHLIGHT_PILL_ACTIONS })
                          }
                          className="text-xs font-medium theme-accent-text hover:underline cursor-pointer"
                        >
                          Select all
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {HIGHLIGHT_PILL_ACTION_ITEMS.map(({ key, label, hint, Icon }) => {
                        const inputId = `${pillFieldsetId}-${key}`;
                        const checked = Boolean(resolvedPillActions[key]);
                        return (
                          <div
                            key={key}
                            className={`flex items-center gap-2.5 pl-3 rounded-xl border transition-colors ${
                              checked
                                ? 'theme-active-card text-zinc-900 dark:text-white'
                                : 'border-black/8 dark:border-white/8 bg-black/[0.02] dark:bg-white/[0.02] text-zinc-500 dark:text-zinc-400 hover:border-black/20 dark:hover:border-white/20'
                            }`}
                          >
                            <input
                              type="checkbox"
                              id={inputId}
                              name={`highlight-pill-${key}`}
                              checked={checked}
                              onChange={(e) =>
                                handleChangeHighlightPillActions({
                                  ...resolvedPillActions,
                                  [key]: e.target.checked
                                })
                              }
                              style={{ accentColor: 'var(--theme-accent)' }}
                              className="h-4 w-4 rounded cursor-pointer flex-shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2"
                            />
                            <label
                              htmlFor={inputId}
                              className="flex items-center justify-between gap-2 flex-1 min-w-0 py-2.5 pr-3 cursor-pointer select-none"
                            >
                              <span className="flex items-center gap-1.5 font-medium text-xs truncate">
                                <Icon className="h-3.5 w-3.5 flex-shrink-0 opacity-80" aria-hidden="true" />
                                <span>{label}</span>
                              </span>
                              <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate">
                                {hint}
                              </span>
                            </label>
                          </div>
                        );
                      })}
                    </div>
                    {enabledPillActionCount === 0 && (
                      <p
                        role="status"
                        className="text-xs px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300"
                      >
                        No buttons selected — choose at least one button to display the selection
                        pill on webpages.
                      </p>
                    )}
                  </fieldset>
                )}
              </section>
            )}

            {/* ============================================================
                TABS & MEMORY SECTION
               ============================================================ */}
            {isCardVisible('memory-bar', 'tabs') && (
              <section style={cardSurfaceStyle} className="rounded-2xl border p-5 shadow-sm">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <Activity className="h-4 w-4 text-emerald-500" aria-hidden="true" />
                      Memory Saver Status Bar
                    </h2>
                    <p id="memory-bar-desc" className="text-xs text-zinc-500 dark:text-zinc-400">
                      Display estimated RAM freed by sleeping tabs in the bottom bar of the
                      sidebar.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={showMemorySaverBar}
                    ariaLabel="Memory Saver Status Bar"
                    ariaDescribedBy="memory-bar-desc"
                    onChange={handleToggleMemorySaverBar}
                  />
                </div>
              </section>
            )}

            {isCardVisible('hibernate-now', 'tabs') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <Moon className="h-4 w-4 text-indigo-500 dark:text-indigo-400" aria-hidden="true" />
                      Sleep Background Tabs Now
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Immediately free RAM by sleeping all inactive tabs in this window.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isHibernating}
                    onClick={() => void handleHibernate()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/10 dark:bg-indigo-500/15 hover:bg-indigo-500/20 px-3.5 py-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-300 transition-colors disabled:opacity-50 flex-shrink-0 self-start sm:self-center"
                  >
                    {isHibernating ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Hibernating...</span>
                      </>
                    ) : hibernateFeedback && !hibernateFeedback.isError ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500 stroke-[2.5]" aria-hidden="true" />
                        <span className="text-emerald-600 dark:text-emerald-400">Done</span>
                      </>
                    ) : (
                      <span>Hibernate Tabs</span>
                    )}
                  </button>
                </div>

                {hibernateFeedback && (
                  <div
                    role="status"
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                      hibernateFeedback.isError
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {!hibernateFeedback.isError && (
                      <Check className="h-3.5 w-3.5 flex-shrink-0 stroke-[2.5]" aria-hidden="true" />
                    )}
                    <span>{hibernateFeedback.text}</span>
                  </div>
                )}
              </section>
            )}

            {isCardVisible('auto-archive', 'tabs') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-3"
              >
                <div className="space-y-0.5">
                  <label
                    htmlFor={autoArchiveSelectId}
                    className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2"
                  >
                    <Clock className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                    Auto-Archive Inactive Unpinned Tabs
                  </label>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Automatically clean up temporary Today&apos;s Tabs after they sit idle.
                  </p>
                </div>
                <select
                  id={autoArchiveSelectId}
                  value={autoArchiveInterval}
                  onChange={(e) =>
                    handleSetAutoArchiveInterval(
                      e.target.value as 'never' | '12h' | '24h' | '7d'
                    )
                  }
                  className="w-full sm:max-w-sm rounded-lg border border-zinc-300 dark:border-white/15 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 focus:border-[var(--theme-accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)]/30"
                >
                  <option value="never">Never (Keep until manually cleared)</option>
                  <option value="12h">After 12 Hours</option>
                  <option value="24h">After 24 Hours (Recommended)</option>
                  <option value="7d">After 7 Days</option>
                </select>
              </section>
            )}

            {/* ============================================================
                FOLDERS & SPACES SECTION
               ============================================================ */}
            {isCardVisible('folder-mapping', 'folders') && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                      <FolderTree className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                      Folder Mapping
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Choose which Chrome Bookmark folders power your Quick Access grid and Space
                      tree.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleResetFolders()}
                    title="Reset to default 'Arctic' folder"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors flex-shrink-0 self-start sm:self-center"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reset Defaults</span>
                  </button>
                </div>

                {spaces.length > 1 && (
                  <div className="space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                    <label
                      htmlFor={activeSpaceSelectId}
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Space Being Configured
                    </label>
                    <select
                      id={activeSpaceSelectId}
                      value={activeSpaceId}
                      onChange={(e) => void selectSpace(e.target.value)}
                      className="w-full sm:max-w-sm rounded-lg border border-zinc-300 dark:border-white/15 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 focus:border-[var(--theme-accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)]/30"
                    >
                      {spaces.map((space) => (
                        <option key={space.id} value={space.id}>
                          {space.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={quickAccessSelectId}
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Quick Access Folder (Top Grid)
                    </label>
                    <select
                      id={quickAccessSelectId}
                      value={
                        hasValidQuickAccessSelection ? activeFolderIds.quickAccessId || '' : ''
                      }
                      onChange={(e) => void setQuickAccessFolderId(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-white/15 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 focus:border-[var(--theme-accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)]/30"
                    >
                      {!hasValidQuickAccessSelection && (
                        <option value="" disabled>
                          {allFolders.length === 0
                            ? 'Loading bookmark folders...'
                            : 'Select a bookmark folder...'}
                        </option>
                      )}
                      {allFolders.map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.path}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={workspaceSelectId}
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Active Space Folder (Sidebar Tree)
                    </label>
                    <select
                      id={workspaceSelectId}
                      value={
                        hasValidWorkspaceSelection ? activeFolderIds.workspaceId || '' : ''
                      }
                      onChange={(e) => void setWorkspaceFolderId(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-white/15 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 focus:border-[var(--theme-accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)]/30"
                    >
                      {!hasValidWorkspaceSelection && (
                        <option value="" disabled>
                          {allFolders.length === 0
                            ? 'Loading bookmark folders...'
                            : 'Select a bookmark folder...'}
                        </option>
                      )}
                      {allFolders.map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.path}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {folderResetNotice && (
                  <p
                    role="status"
                    className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
                  >
                    <Check className="h-3.5 w-3.5 flex-shrink-0 stroke-[2.5]" aria-hidden="true" />
                    <span>{folderResetNotice}</span>
                  </p>
                )}
              </section>
            )}

            {/* ============================================================
                KEYBOARD SHORTCUTS SECTION
               ============================================================ */}
            {showGlobalShortcutCard && (
              <section
                style={cardSurfaceStyle}
                className="rounded-2xl border p-5 shadow-sm space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-zinc-900 dark:text-white flex items-center gap-2">
                        <Keyboard className="h-4 w-4 theme-accent-text" aria-hidden="true" />
                        Sidebar Toggle Shortcut
                      </h2>
                      <span className="rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        Global (Chrome)
                      </span>
                      <kbd
                        data-testid="sidebar-shortcut-badge"
                        className={`rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${
                          sidebarShortcut
                            ? 'bg-black/[0.06] dark:bg-white/10 border-black/15 dark:border-white/15 text-zinc-800 dark:text-zinc-100'
                            : 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300 font-sans'
                        }`}
                      >
                        {sidebarShortcut || 'Not set'}
                      </kbd>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Works from any tab in Chrome to open or close the Arctic Sidebar. Managed in
                      Chrome&apos;s Extension Shortcuts page.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenShortcutSettings()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 px-3 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 transition-colors flex-shrink-0 self-start sm:self-center"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{sidebarShortcut ? 'Change Shortcut' : 'Set Shortcut'}</span>
                  </button>
                </div>
              </section>
            )}

            {showShortcutGroups && (
              <div className="space-y-4">
                {/* Platform Legend Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Sidebar shortcuts apply when the Arctic Sidebar has focus; Command Bar
                    shortcuts apply on New Tab.
                  </p>
                  <div
                    role="group"
                    aria-label="Keyboard legend platform"
                    className="inline-flex items-center gap-1 rounded-lg border border-black/5 dark:border-white/5 bg-black/5 dark:bg-white/5 p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={shortcutPlatform === 'mac'}
                      onClick={() => setShortcutPlatform('mac')}
                      className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        shortcutPlatform === 'mac'
                          ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      macOS
                    </button>
                    <button
                      type="button"
                      aria-pressed={shortcutPlatform === 'other'}
                      onClick={() => setShortcutPlatform('other')}
                      className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        shortcutPlatform === 'other'
                          ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      Windows / Linux
                    </button>
                  </div>
                </div>

                {filteredShortcutGroups.map(({ group, items }) => (
                  <section
                    key={group.id}
                    style={cardSurfaceStyle}
                    className="rounded-2xl border shadow-sm overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.06]">
                      <div className="space-y-0.5">
                        <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                          {group.title}
                        </h2>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          {group.description}
                        </p>
                      </div>
                      <span className="rounded-full bg-black/[0.05] dark:bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-zinc-600 dark:text-zinc-300">
                        {group.scopeBadge}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left">
                        <caption className="sr-only">{group.title} keyboard shortcuts</caption>
                        <thead>
                          <tr className="border-b border-black/[0.05] dark:border-white/[0.05] text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                            <th scope="col" className="px-5 py-2">
                              Action
                            </th>
                            <th scope="col" className="px-5 py-2 text-right">
                              Shortcut
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                          {items.map((item) => (
                            <tr
                              key={item.id}
                              className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02] transition-colors"
                            >
                              <td className="px-5 py-2.5 align-middle">
                                <div className="text-xs font-medium text-zinc-800 dark:text-zinc-100">
                                  {item.label}
                                </div>
                                {item.description && (
                                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                                    {item.description}
                                  </div>
                                )}
                              </td>
                              <td className="px-5 py-2.5 align-middle whitespace-nowrap text-right">
                                <KeyChordBadges chords={item.chords} isMac={isMacShortcuts} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ))}
              </div>
            )}

            {/* ============================================================
                WHAT'S NEW SECTION
               ============================================================ */}
            {isCardVisible('whats-new', 'whats-new') && (
              <div className="space-y-4">
                {ARCTIC_RELEASES.map((release, idx) => {
                  const isLatest = idx === 0;
                  return (
                    <article
                      key={release.version}
                      style={cardSurfaceStyle}
                      className="rounded-2xl border p-5 shadow-sm space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.06] pb-3.5">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                                isLatest
                                  ? 'theme-active-card theme-accent-text'
                                  : 'bg-black/[0.05] dark:bg-white/10 text-zinc-700 dark:text-zinc-200'
                              }`}
                            >
                              v{release.version}
                            </span>
                            {isLatest && (
                              <span className="rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                Latest Release
                              </span>
                            )}
                          </div>
                          <h2 className="text-sm font-bold text-zinc-900 dark:text-white pt-0.5">
                            {release.title}
                          </h2>
                        </div>
                        <span className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500 whitespace-nowrap pt-0.5">
                          {release.date}
                        </span>
                      </div>

                      <ul role="list" className="space-y-2.5">
                        {release.highlights.map((item, itemIdx) => {
                          const badge = RELEASE_BADGE_STYLES[item.kind];
                          return (
                            <li
                              key={itemIdx}
                              className="flex items-start gap-2.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300"
                            >
                              <span
                                className={`mt-0.5 inline-flex w-16 flex-shrink-0 items-center justify-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-tight ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                              <div className="flex-1 min-w-0">
                                <span>{item.text}</span>
                                {item.action && (
                                  <button
                                    type="button"
                                    onClick={() => handleSelectSection(item.action!.section)}
                                    className="ml-2 inline-flex items-center gap-0.5 font-semibold theme-accent-text hover:underline cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-accent)] rounded"
                                  >
                                    <span>{item.action.label}</span>
                                    <span aria-hidden="true">&rarr;</span>
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </article>
                  );
                })}
              </div>
            )}

            {/* ============================================================
                ABOUT & SUPPORT SECTION
               ============================================================ */}
            {isCardVisible('support', 'about') && (
              <div className="space-y-4">
                <section
                  style={cardSurfaceStyle}
                  className="rounded-2xl border p-5 shadow-sm space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <img
                        src="./icons/icon48.png"
                        alt=""
                        aria-hidden="true"
                        className="h-11 w-11 rounded-xl shadow-sm"
                      />
                      <div>
                        <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                          Arctic: Vertical Sidebar &amp; Tabs
                        </h2>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          Version {extensionVersion}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectSection('whats-new')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 px-3 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 transition-colors flex-shrink-0"
                    >
                      <Sparkles className="h-3.5 w-3.5 theme-accent-text" aria-hidden="true" />
                      <span>View What&apos;s New</span>
                    </button>
                  </div>

                  <div className="flex items-start gap-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-3.5 text-xs text-zinc-600 dark:text-zinc-300">
                    <ShieldCheck
                      className="h-4 w-4 flex-shrink-0 text-emerald-500 mt-0.5"
                      aria-hidden="true"
                    />
                    <p>
                      Your bookmarks, Spaces, Scratchpad notes, and preferences stay inside your
                      browser using Chrome&apos;s native Bookmark and Storage APIs — no external
                      accounts or tracking servers.
                    </p>
                  </div>
                </section>

                <section
                  style={cardSurfaceStyle}
                  className="rounded-2xl border p-5 shadow-sm space-y-3"
                >
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                      Support Arctic Development
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Arctic is built and maintained independently. If it makes your daily browsing
                      calmer and faster, consider supporting ongoing development.
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                    <a
                      href="https://buymeacoffee.com/sumitsabhnani"
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 flex items-center justify-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 hover:bg-amber-500/20 px-4 py-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300 transition-colors"
                    >
                      <Coffee className="h-4 w-4 text-amber-500 flex-shrink-0" aria-hidden="true" />
                      <span>Buy Me a Coffee</span>
                    </a>
                    <a
                      href="https://github.com/sponsors/sumitsabhnani"
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 flex items-center justify-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 transition-colors"
                    >
                      <Heart className="h-4 w-4 text-rose-500 flex-shrink-0" aria-hidden="true" />
                      <span>Sponsor on GitHub</span>
                    </a>
                  </div>
                </section>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
