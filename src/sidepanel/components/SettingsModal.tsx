import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  X,
  Palette,
  Moon,
  Sunset,
  Sun,
  Monitor,
  Check,
  FolderTree,
  RotateCcw,
  Clock,
  Coffee,
  Heart,
  LayoutGrid,
  Activity,
  Loader2,
  PanelLeft,
  PanelLeftClose,
  Keyboard,
  Quote,
  Search,
  Languages,
  Copy,
  Link2,
  Bookmark,
  ExternalLink
} from 'lucide-react';
import type {
  BookmarkFolderOption,
  ColorThemeId,
  EdgeTriggerMode,
  HighlightPillActionKey,
  HighlightPillActions,
  ThemeMode
} from '../../types';
import {
  DEFAULT_HIGHLIGHT_PILL_ACTIONS,
  normalizeHighlightPillActions
} from '../utils/highlight';
import { COLOR_THEMES } from '../utils/theme';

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

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: ThemeMode;
  colorTheme: ColorThemeId;
  quickAccessDensity?: 'relaxed' | 'compact';
  tabsDensity?: 'relaxed' | 'compact';
  densityMode?: 'relaxed' | 'compact';
  showMemorySaverBar: boolean;
  edgeTriggerEnabled?: boolean;
  edgeTriggerMode?: EdgeTriggerMode;
  tabPageFocusEnabled?: boolean;
  highlightPillEnabled?: boolean;
  highlightPillActions?: HighlightPillActions;
  allFolders: BookmarkFolderOption[];
  activeFolderIds: {
    quickAccessId: string | null;
    workspaceId: string | null;
    defaultRootId: string | null;
  };
  autoArchiveInterval: 'never' | '12h' | '24h' | '7d';
  onToggleTheme: () => void;
  onSelectThemeMode?: (mode: ThemeMode) => void;
  onSelectColorTheme: (themeId: ColorThemeId) => void;
  onToggleQuickAccessDensity?: (mode: 'relaxed' | 'compact') => void;
  onToggleTabsDensity?: (mode: 'relaxed' | 'compact') => void;
  onToggleMemorySaverBar: (show: boolean) => void;
  onToggleEdgeTrigger?: (enabled: boolean) => void;
  onChangeEdgeTriggerMode?: (mode: EdgeTriggerMode) => void;
  onToggleTabPageFocus?: (enabled: boolean) => void;
  onToggleHighlightPill?: (enabled: boolean) => void;
  onChangeHighlightPillActions?: (actions: HighlightPillActions) => void;
  onSelectQuickAccessFolder: (id: string) => void;
  onSelectWorkspaceFolder: (id: string) => void;
  onResetFolders: () => void;
  onSetAutoArchiveInterval: (val: 'never' | '12h' | '24h' | '7d') => void;
  onDiscardAllBackgroundTabs?: () => Promise<number | void> | number | void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  theme,
  colorTheme,
  quickAccessDensity = 'relaxed',
  tabsDensity = 'compact',
  showMemorySaverBar,
  edgeTriggerEnabled = false,
  edgeTriggerMode = 'push',
  tabPageFocusEnabled = false,
  highlightPillEnabled = false,
  highlightPillActions,
  allFolders,
  activeFolderIds,
  autoArchiveInterval,
  onToggleTheme,
  onSelectThemeMode,
  onSelectColorTheme,
  onToggleQuickAccessDensity,
  onToggleTabsDensity,
  onToggleMemorySaverBar,
  onToggleEdgeTrigger,
  onChangeEdgeTriggerMode,
  onToggleTabPageFocus,
  onToggleHighlightPill,
  onChangeHighlightPillActions,
  onSelectQuickAccessFolder,
  onSelectWorkspaceFolder,
  onResetFolders,
  onSetAutoArchiveInterval,
  onDiscardAllBackgroundTabs
}) => {
  const [isHibernating, setIsHibernating] = useState(false);
  const [hibernateFeedback, setHibernateFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const [sidebarShortcut, setSidebarShortcut] = useState<string>('');
  const hibernateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const pillFieldsetId = useId();
  const resolvedPillActions = normalizeHighlightPillActions(highlightPillActions);
  const enabledPillActionCount = HIGHLIGHT_PILL_ACTION_ITEMS.reduce(
    (acc, item) => acc + (resolvedPillActions[item.key] ? 1 : 0),
    0
  );
  const allPillActionsEnabled =
    enabledPillActionCount === HIGHLIGHT_PILL_ACTION_ITEMS.length;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (hibernateTimerRef.current) {
        clearTimeout(hibernateTimerRef.current);
        hibernateTimerRef.current = null;
      }
    };
  }, []);

  const refreshSidebarShortcut = useCallback(() => {
    try {
      if (!chrome?.commands?.getAll) return;
      Promise.resolve(chrome.commands.getAll())
        .then((commands) => {
          if (!isMountedRef.current || !Array.isArray(commands)) return;
          const toggleCmd = commands.find((c) => c.name === '_execute_action');
          const nextShortcut = (toggleCmd?.shortcut || '').trim();
          setSidebarShortcut((prev) => (prev === nextShortcut ? prev : nextShortcut));
        })
        .catch(() => {});
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      if (hibernateTimerRef.current) {
        clearTimeout(hibernateTimerRef.current);
        hibernateTimerRef.current = null;
      }
      return;
    }
    refreshSidebarShortcut();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshSidebarShortcut();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('focus', refreshSidebarShortcut);
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('keydown', handleKeyDown);
    const pollId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        refreshSidebarShortcut();
      }
    }, 1500);

    return () => {
      window.removeEventListener('focus', refreshSidebarShortcut);
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('keydown', handleKeyDown);
      clearInterval(pollId);
    };
  }, [isOpen, onClose, refreshSidebarShortcut]);

  const handleOpenShortcutSettings = () => {
    const shortcutsUrl = 'chrome://extensions/shortcuts';
    try {
      if (chrome?.tabs?.query && chrome?.tabs?.update) {
        Promise.resolve(chrome.tabs.query({ currentWindow: true }))
          .then((tabs) => {
            const existing = Array.isArray(tabs)
              ? tabs.find((t) => typeof t.id === 'number' && t.url?.startsWith(shortcutsUrl))
              : undefined;
            if (existing && typeof existing.id === 'number') {
              chrome.tabs.update(existing.id, { active: true });
            } else if (chrome?.tabs?.create) {
              chrome.tabs.create({ url: shortcutsUrl });
            }
          })
          .catch(() => {
            chrome?.tabs?.create?.({ url: shortcutsUrl });
          });
        return;
      }
      chrome?.tabs?.create?.({ url: shortcutsUrl });
    } catch {
      // ignore
    }
  };

  if (!isOpen) return null;

  const qaDensity = quickAccessDensity;
  const tDensity = tabsDensity;

  const handleHibernate = async () => {
    if (!onDiscardAllBackgroundTabs || isHibernating) return;
    if (hibernateTimerRef.current) {
      clearTimeout(hibernateTimerRef.current);
      hibernateTimerRef.current = null;
    }
    setIsHibernating(true);
    setHibernateFeedback(null);
    try {
      const count = await onDiscardAllBackgroundTabs();
      if (!isMountedRef.current) return;
      if (typeof count === 'number') {
        if (count > 0) {
          setHibernateFeedback({
            text: `Hibernated ${count} background ${count === 1 ? 'tab' : 'tabs'} (~${count * 75} MB freed)`
          });
        } else {
          setHibernateFeedback({
            text: 'All background tabs are already hibernated (or only active tab open).'
          });
        }
      } else {
        setHibernateFeedback({ text: 'Background tabs hibernated' });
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
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--theme-header-bg)',
          borderColor: 'var(--theme-border-subtle)'
        }}
        className="w-full max-h-[60vh] rounded-t-2xl sm:rounded-2xl border shadow-2xl flex flex-col overflow-hidden text-zinc-800 dark:text-zinc-200 text-xs animate-in slide-in-from-bottom-2 duration-150"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-black/[0.08] dark:border-white/[0.08]">
          <div className="flex items-center space-x-2">
            <span className="font-bold text-sm text-zinc-900 dark:text-white">Settings & Appearance</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* Theme & Mode */}
          <div className="flex flex-col space-y-2.5">
            <div className="flex flex-col space-y-1.5">
              <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 theme-accent-text" />
                Theme & Appearance
              </span>
              <div className="grid grid-cols-4 gap-1 bg-black/5 dark:bg-white/5 p-0.5 rounded-lg border border-black/5 dark:border-white/5">
                <button
                  type="button"
                  onClick={() => {
                    if (onSelectThemeMode) {
                      onSelectThemeMode('light');
                    } else if (theme !== 'light') {
                      onToggleTheme();
                    }
                  }}
                  className={`px-1.5 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center justify-center gap-1 ${
                    theme === 'light'
                      ? 'bg-white dark:bg-white/20 text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  <Sun className="w-3 h-3 text-amber-500 flex-shrink-0" />
                  <span>Light</span>
                </button>
                <button
                  type="button"
                  title="Low-glare mid-tone (neither stark light nor pitch dark)"
                  onClick={() => {
                    onSelectThemeMode?.('soft');
                  }}
                  className={`px-1.5 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center justify-center gap-1 ${
                    theme === 'soft'
                      ? 'bg-white dark:bg-white/20 text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  <Sunset className="w-3 h-3 text-rose-400 flex-shrink-0" />
                  <span>Soft</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onSelectThemeMode) {
                      onSelectThemeMode('dark');
                    } else if (theme !== 'dark') {
                      onToggleTheme();
                    }
                  }}
                  className={`px-1.5 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center justify-center gap-1 ${
                    theme === 'dark'
                      ? 'bg-black/20 dark:bg-white/15 text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  <Moon className="w-3 h-3 text-indigo-400 flex-shrink-0" />
                  <span>Dark</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectThemeMode?.('system');
                  }}
                  className={`px-1.5 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center justify-center gap-1 ${
                    theme === 'system'
                      ? 'bg-white dark:bg-white/20 text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  <Monitor className="w-3 h-3 text-cyan-500 flex-shrink-0" />
                  <span>System</span>
                </button>
              </div>
            </div>

            {/* Comfort Mid-Tone Palettes */}
            <div className="flex flex-col space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Comfort Mid-Tones
                </span>
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-black/5 dark:bg-white/10 text-zinc-500 dark:text-zinc-300">
                  Easy on Eyes
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {COLOR_THEMES.filter((t) => t.category === 'comfort').map((t) => {
                  const isSelected = colorTheme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      title={t.description}
                      onClick={() => onSelectColorTheme(t.id)}
                      className={`flex items-center space-x-2 p-1.5 rounded-lg border text-left transition-all ${
                        isSelected
                          ? 'theme-active-card font-medium text-zinc-900 dark:text-white'
                          : 'border-black/5 dark:border-white/5 hover:border-black/15 dark:hover:border-white/15 bg-black/[0.02] dark:bg-white/[0.02]'
                      }`}
                    >
                      <div
                        style={{ background: t.swatchGradient }}
                        className="w-4 h-4 rounded-full flex-shrink-0 border border-black/10 dark:border-white/20"
                      />
                      <span className="text-[11px] truncate flex-1">{t.name}</span>
                      {isSelected && <Check className="w-3 h-3 theme-accent-text flex-shrink-0 stroke-[2.5]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Classic Palettes */}
            <div className="flex flex-col space-y-1 pt-0.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Classic Palettes
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {COLOR_THEMES.filter((t) => t.category !== 'comfort').map((t) => {
                  const isSelected = colorTheme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      title={t.description}
                      onClick={() => onSelectColorTheme(t.id)}
                      className={`flex items-center space-x-2 p-1.5 rounded-lg border text-left transition-all ${
                        isSelected
                          ? 'theme-active-card font-medium text-zinc-900 dark:text-white'
                          : 'border-black/5 dark:border-white/5 hover:border-black/15 dark:hover:border-white/15 bg-black/[0.02] dark:bg-white/[0.02]'
                      }`}
                    >
                      <div
                        style={{ background: t.swatchGradient }}
                        className="w-4 h-4 rounded-full flex-shrink-0 border border-white/20"
                      />
                      <span className="text-[11px] truncate flex-1">{t.name}</span>
                      {isSelected && <Check className="w-3 h-3 theme-accent-text flex-shrink-0 stroke-[2.5]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Quick Access Density */}
          <div className="flex flex-col space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                <LayoutGrid className="w-3.5 h-3.5 theme-accent-text" />
                Quick Access Density
              </span>
              <div className="flex items-center space-x-1 bg-black/5 dark:bg-white/5 p-0.5 rounded-lg border border-black/5 dark:border-white/5">
                <button
                  type="button"
                  onClick={() => onToggleQuickAccessDensity?.('relaxed')}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                    qaDensity === 'relaxed'
                      ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  Relaxed
                </button>
                <button
                  type="button"
                  onClick={() => onToggleQuickAccessDensity?.('compact')}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                    qaDensity === 'compact'
                      ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  Compact
                </button>
              </div>
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-normal">
              Relaxed mode shows favicons and short labels in card tiles. Compact mode shows icon-only square tiles.
            </p>
          </div>

          {/* Tabs Density */}
          <div className="flex flex-col space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                <LayoutGrid className="w-3.5 h-3.5 theme-accent-text" />
                Tabs Density
              </span>
              <div className="flex items-center space-x-1 bg-black/5 dark:bg-white/5 p-0.5 rounded-lg border border-black/5 dark:border-white/5">
                <button
                  type="button"
                  onClick={() => onToggleTabsDensity?.('relaxed')}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                    tDensity === 'relaxed'
                      ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  Relaxed
                </button>
                <button
                  type="button"
                  onClick={() => onToggleTabsDensity?.('compact')}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                    tDensity === 'compact'
                      ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  Compact
                </button>
              </div>
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-normal">
              Relaxed mode displays two-line rows with domain details. Compact mode uses streamlined single-line rows.
            </p>
          </div>

          {/* Sidebar Position Preference */}
          {/* @chrome-workaround(sidepanel-dock-layout): Chrome lacks chrome.sidePanel.setLayout({ side }), so we deep-link to chrome://settings/appearance */}
          <div className="flex flex-col space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
            <div className="flex items-center justify-between">
              <div className="flex flex-col pr-2">
                <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                  <PanelLeft className="w-3.5 h-3.5 theme-accent-text" />
                  Sidebar Position (Left / Right)
                </span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Chrome places side panels on the right by default. You can display Arctic on the left side in Chrome settings.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  try {
                    chrome?.storage?.local?.set?.({ hasDismissedLeftSideTip: true });
                  } catch {
                    // ignore
                  }
                  if (chrome?.tabs?.create) {
                    chrome.tabs.create({ url: 'chrome://settings/appearance' });
                  }
                }}
                className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium transition-colors flex-shrink-0"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Open Settings</span>
              </button>
            </div>
            <p className="text-[10.5px] text-zinc-400 dark:text-zinc-500 italic">
              In Settings &rarr; Appearance &rarr; Side panel &rarr; choose &quot;Show on left&quot;.
            </p>
          </div>

          {/* Global Sidebar Keyboard Shortcut */}
          <div className="flex flex-col space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap pr-1 min-w-0">
                <Keyboard className="w-3.5 h-3.5 theme-accent-text flex-shrink-0" />
                <span className="font-semibold text-zinc-900 dark:text-white">
                  Sidebar Toggle Shortcut
                </span>
                <kbd
                  data-testid="sidebar-shortcut-badge"
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono font-semibold border ${
                    sidebarShortcut
                      ? 'bg-black/[0.06] dark:bg-white/10 border-black/10 dark:border-white/15 text-zinc-800 dark:text-zinc-100'
                      : 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300 font-sans'
                  }`}
                >
                  {sidebarShortcut || 'Not set'}
                </kbd>
              </div>
              <button
                type="button"
                onClick={handleOpenShortcutSettings}
                className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium transition-colors flex-shrink-0"
              >
                <ExternalLink className="w-3 h-3" />
                <span>{sidebarShortcut ? 'Change Shortcut' : 'Set Shortcut'}</span>
              </button>
            </div>
          </div>

          {/* Edge Trigger When Hidden Toggle */}
          {onToggleEdgeTrigger && (
            <div className="flex flex-col space-y-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
              <div className="flex items-center justify-between">
                <div className="flex flex-col pr-2">
                  <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                    <PanelLeftClose className="w-3.5 h-3.5 theme-accent-text" />
                    Edge Trigger When Hidden
                  </span>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Show a slim vertical Quick Access &amp; Space tabs stripe on the screen edge when the sidebar is hidden.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Edge Trigger When Hidden"
                  aria-checked={edgeTriggerEnabled}
                  onClick={() => onToggleEdgeTrigger(!edgeTriggerEnabled)}
                  className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    edgeTriggerEnabled ? 'theme-accent-bg' : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                      edgeTriggerEnabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {edgeTriggerEnabled && onChangeEdgeTriggerMode && (
                <div className="flex flex-col space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Edge Stripe Behavior
                    </span>
                    <div className="flex items-center space-x-1 bg-black/5 dark:bg-white/5 p-0.5 rounded-lg border border-black/5 dark:border-white/5">
                      <button
                        type="button"
                        onClick={() => onChangeEdgeTriggerMode('push')}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                          edgeTriggerMode === 'push'
                            ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                            : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                        }`}
                      >
                        Push Page (No overlap)
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeEdgeTriggerMode('hover')}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                          edgeTriggerMode === 'hover'
                            ? 'theme-active-card text-zinc-900 dark:text-white shadow-sm'
                            : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                        }`}
                      >
                        Auto-Hide on Hover
                      </button>
                    </div>
                  </div>
                  <p className="text-[10.5px] text-zinc-400 dark:text-zinc-500 leading-normal">
                    {edgeTriggerMode === 'push'
                      ? 'Shifts webpage content inward by 36px while hidden so nothing on the page is covered.'
                      : 'Keeps webpages at full width and slides the stripe out when your mouse touches the screen edge.'}
                  </p>
                  <p className="text-[10.5px] text-zinc-400 dark:text-zinc-500 italic leading-normal">
                    Note: Chrome blocks page overlays on internal chrome:// pages and the Chrome Web Store — use the shortcut above or toolbar icon on those tabs.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Page Focus & Media Keys on Tab Switch Toggle */}
          {onToggleTabPageFocus && (
            <div className="flex items-center justify-between pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
              <div className="flex flex-col pr-2">
                <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                  <Keyboard className="w-3.5 h-3.5 theme-accent-text" />
                  Page Focus &amp; Media Keys on Tab Switch
                </span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Auto-focus video players (like YouTube) and forward media &amp; scroll keys (Space, Arrows, J/K/L/M) right after switching tabs.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Page Focus & Media Keys on Tab Switch"
                aria-checked={tabPageFocusEnabled}
                onClick={() => onToggleTabPageFocus(!tabPageFocusEnabled)}
                className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  tabPageFocusEnabled ? 'theme-accent-bg' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                    tabPageFocusEnabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}

          {/* On-Page Highlight Pill Toggle & Per-Button Configuration */}
          {onToggleHighlightPill && (
            <div className="flex flex-col space-y-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
              <div className="flex items-center justify-between">
                <div className="flex flex-col pr-2">
                  <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                    <Quote className="w-3.5 h-3.5 theme-accent-text" />
                    On-Page Highlight Pill (Share &amp; Save Quotes)
                  </span>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Show a floating action toolbar when selecting text on any webpage, and choose which buttons appear.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="On-Page Highlight Pill (Share & Save Quotes)"
                  aria-checked={highlightPillEnabled}
                  onClick={() => onToggleHighlightPill(!highlightPillEnabled)}
                  className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)] focus-visible:ring-offset-1 ${
                    highlightPillEnabled ? 'theme-accent-bg' : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                      highlightPillEnabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {highlightPillEnabled && onChangeHighlightPillActions && (
                <fieldset className="relative min-w-0 border-0 p-0 m-0 flex flex-col space-y-1.5 pt-1">
                  <legend className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300 pr-16 p-0">
                    Visible Pill Buttons ({enabledPillActionCount}/{HIGHLIGHT_PILL_ACTION_ITEMS.length})
                  </legend>
                  {!allPillActionsEnabled && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeHighlightPillActions({ ...DEFAULT_HIGHLIGHT_PILL_ACTIONS })
                      }
                      className="absolute top-1 right-0 text-[10.5px] font-medium theme-accent-text hover:underline cursor-pointer"
                    >
                      Select all
                    </button>
                  )}
                  <div className="flex flex-col space-y-1">
                    {HIGHLIGHT_PILL_ACTION_ITEMS.map(({ key, label, hint, Icon }) => {
                      const inputId = `${pillFieldsetId}-${key}`;
                      const checked = Boolean(resolvedPillActions[key]);
                      return (
                        <div
                          key={key}
                          className={`flex items-center gap-2 pl-2 rounded-lg border transition-colors ${
                            checked
                              ? 'theme-active-card text-zinc-900 dark:text-white'
                              : 'border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] text-zinc-500 dark:text-zinc-400 hover:border-black/15 dark:hover:border-white/15'
                          }`}
                        >
                          <input
                            type="checkbox"
                            id={inputId}
                            name={`highlight-pill-${key}`}
                            checked={checked}
                            onChange={(e) =>
                              onChangeHighlightPillActions({
                                ...resolvedPillActions,
                                [key]: e.target.checked
                              })
                            }
                            style={{ accentColor: 'var(--theme-accent)' }}
                            className="h-3.5 w-3.5 rounded cursor-pointer flex-shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2"
                          />
                          <label
                            htmlFor={inputId}
                            className="flex items-center justify-between gap-2 flex-1 min-w-0 py-1.5 pr-2 cursor-pointer select-none"
                          >
                            <span className="flex items-center gap-1.5 font-medium text-[11px] truncate">
                              <Icon className="w-3 h-3 flex-shrink-0 opacity-80" aria-hidden="true" />
                              <span>{label}</span>
                            </span>
                            <span className="text-[10px] text-zinc-400 dark:text-zinc-500 truncate">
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
                      className="text-[10.5px] px-2 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 leading-normal"
                    >
                      No buttons selected — choose at least one button to display the selection pill on webpages.
                    </p>
                  )}
                </fieldset>
              )}
            </div>
          )}

          {/* Memory Saver Feed Bar Toggle */}
          <div className="flex items-center justify-between pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
            <div className="flex flex-col pr-2">
              <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-emerald-500" />
                Memory Saver Status Bar
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Display estimated RAM freed by sleeping tabs in the bottom bar.
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Memory Saver Status Bar"
              aria-checked={showMemorySaverBar}
              onClick={() => onToggleMemorySaverBar(!showMemorySaverBar)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                showMemorySaverBar ? 'theme-accent-bg' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                  showMemorySaverBar ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Tab Memory Saver Quick Discard Button with Live Confirmation Feedback */}
          {onDiscardAllBackgroundTabs && (
            <div className="flex flex-col space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
              <div className="flex items-center justify-between">
                <div className="flex flex-col pr-2">
                  <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
                    <Moon className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                    Sleep Background Tabs Now
                  </span>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Immediately free RAM by sleeping all inactive tabs in this window.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isHibernating}
                  onClick={handleHibernate}
                  className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/10 dark:bg-indigo-500/15 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 text-[11px] font-medium transition-colors disabled:opacity-50 flex-shrink-0"
                >
                  {isHibernating ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Hibernating...</span>
                    </>
                  ) : hibernateFeedback && !hibernateFeedback.isError ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-500 stroke-[2.5]" />
                      <span className="text-emerald-600 dark:text-emerald-400">Done</span>
                    </>
                  ) : (
                    <span>Hibernate Tabs</span>
                  )}
                </button>
              </div>
              {hibernateFeedback && (
                <div
                  className={`text-[11px] px-2 py-1 rounded-md flex items-center gap-1.5 animate-in fade-in duration-150 ${
                    hibernateFeedback.isError
                      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {!hibernateFeedback.isError && <Check className="w-3 h-3 flex-shrink-0 stroke-[2.5]" />}
                  <span>{hibernateFeedback.text}</span>
                </div>
              )}
            </div>
          )}

          {/* Folder Mapping */}
          <div className="flex items-center justify-between pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
            <span className="font-semibold text-zinc-900 dark:text-white flex items-center gap-1.5">
              <FolderTree className="w-3.5 h-3.5 theme-accent-text" />
              Folder Mapping
            </span>
            <button
              type="button"
              onClick={onResetFolders}
              title="Reset to default 'Arctic' folder"
              className="flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Defaults
            </button>
          </div>

          {/* Quick Access Mapping Selector */}
          <div className="flex flex-col space-y-1">
            <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
              Quick Access Folder (Top Grid)
            </label>
            <select
              value={activeFolderIds.quickAccessId || ''}
              onChange={(e) => onSelectQuickAccessFolder(e.target.value)}
              className="w-full bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-white/10 rounded-md px-2 py-1 text-xs text-zinc-900 dark:text-zinc-200 focus:outline-none focus:border-[var(--theme-accent)]"
            >
              {allFolders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.path}
                </option>
              ))}
            </select>
          </div>

          {/* Active Space Folder Mapping Selector */}
          <div className="flex flex-col space-y-1">
            <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
              Active Space Folder (Sidebar Tree)
            </label>
            <select
              value={activeFolderIds.workspaceId || ''}
              onChange={(e) => onSelectWorkspaceFolder(e.target.value)}
              className="w-full bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-white/10 rounded-md px-2 py-1 text-xs text-zinc-900 dark:text-zinc-200 focus:outline-none focus:border-[var(--theme-accent)]"
            >
              {allFolders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.path}
                </option>
              ))}
            </select>
          </div>

          {/* Ephemeral / Temp Tabs Auto-Archive Setting */}
          <div className="flex flex-col space-y-1 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
            <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400 flex items-center gap-1">
              <Clock className="w-3 h-3 theme-accent-text" />
              Auto-Archive Inactive Unpinned Tabs
            </label>
            <select
              value={autoArchiveInterval}
              onChange={(e) =>
                onSetAutoArchiveInterval(e.target.value as 'never' | '12h' | '24h' | '7d')
              }
              className="w-full bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-white/10 rounded-md px-2 py-1 text-xs text-zinc-900 dark:text-zinc-200 focus:outline-none focus:border-[var(--theme-accent)]"
            >
              <option value="never">Never (Keep until manually cleared)</option>
              <option value="12h">After 12 Hours</option>
              <option value="24h">After 24 Hours (Recommended)</option>
              <option value="7d">After 7 Days</option>
            </select>
          </div>

          {/* Support Arctic Sidebar */}
          <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.06] flex flex-col space-y-1.5">
            <span className="text-[10px] font-semibold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider">
              Support Arctic Development
            </span>
            <div className="flex items-center space-x-2">
              <a
                href="https://buymeacoffee.com/sumitsabhnani"
                target="_blank"
                rel="noreferrer"
                className="flex-1 flex items-center justify-center space-x-1.5 py-1 px-2 rounded-md bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[11px] font-medium transition-colors border border-amber-500/20"
              >
                <Coffee className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                <span className="truncate">Buy Me a Coffee</span>
              </a>
              <a
                href="https://github.com/sponsors/sumitsabhnani"
                target="_blank"
                rel="noreferrer"
                className="flex-1 flex items-center justify-center space-x-1.5 py-1 px-2 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[11px] font-medium transition-colors border border-rose-500/20"
              >
                <Heart className="w-3.5 h-3.5 text-rose-500 flex-shrink-0" />
                <span className="truncate">Sponsor</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
