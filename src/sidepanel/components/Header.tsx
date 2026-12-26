import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { spawnFloatingMenuExitGhost } from './ContextMenu';
import { isBlankOrInternalNewTabUrl, sanitizeUrlEditorInput } from '../utils/urlEditor';
import {
  RotateCw,
  RefreshCw,
  X,
  Link2,
  Lock,
  Globe,
  Sparkles,
  ArrowLeft,
  Check,
  PanelLeftClose,
  PanelRightClose
} from 'lucide-react';

interface HeaderProps {
  activeTabUrl?: string;
  isActiveTabLoading?: boolean;
  onReloadActiveTab: (bypassCache?: boolean) => void;
  onDuplicateActiveTab?: () => void;
  onStopLoadingActiveTab?: () => void;
  onNavigateActiveTab?: (input: string) => void;
  onOpenUrlEditor?: () => void;
  onGoBackActiveTab?: () => void;
  onGoBackInNewTab?: () => void;
  onCopyActiveTabUrl?: (fallbackUrl: string) => Promise<{ copiedHighlight?: boolean } | void>;
  copyFeedbackSignal?: { nonce: number; copiedHighlight?: boolean } | null;
  onHideSidebar?: () => void;
  sidebarDockSide?: 'left' | 'right';
}

function formatDisplayUrl(rawUrl?: string): { display: string; isSecure: boolean; isInternal: boolean } {
  if (isBlankOrInternalNewTabUrl(rawUrl)) {
    return { display: 'Search or enter URL...', isSecure: false, isInternal: true };
  }
  const url = rawUrl!;
  const lower = url.toLowerCase();
  if (
    lower.startsWith('chrome://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('chrome-untrusted://') ||
    lower.startsWith('chrome-search://') ||
    lower.startsWith('devtools://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('brave://') ||
    lower.startsWith('vivaldi://') ||
    lower.startsWith('about:')
  ) {
    return { display: url, isSecure: false, isInternal: true };
  }
  if (lower.startsWith('view-source:')) {
    return { display: url, isSecure: false, isInternal: false };
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') {
      let display = url;
      try {
        display = decodeURI(url);
      } catch {
        display = url;
      }
      return { display, isSecure: false, isInternal: false };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { display: url, isSecure: false, isInternal: false };
    }
    const isSecure = parsed.protocol === 'https:';
    let host = parsed.host;
    if (host.startsWith('www.')) host = host.slice(4);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const search = parsed.search || '';
    return {
      display: `${host}${path}${search}`,
      isSecure,
      isInternal: false
    };
  } catch {
    return { display: url, isSecure: false, isInternal: false };
  }
}

export const Header: React.FC<HeaderProps> = ({
  activeTabUrl = '',
  isActiveTabLoading = false,
  onReloadActiveTab,
  onDuplicateActiveTab,
  onStopLoadingActiveTab,
  onNavigateActiveTab,
  onOpenUrlEditor,
  onGoBackActiveTab,
  onGoBackInNewTab,
  onCopyActiveTabUrl,
  copyFeedbackSignal,
  onHideSidebar,
  sidebarDockSide = 'left'
}) => {
  const [isCopied, setIsCopied] = useState(false);
  const [copiedHighlight, setCopiedHighlight] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copySeqRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      copySeqRef.current += 1;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  // URL Bar Inline Editing State
  const [isEditingUrl, setIsEditingUrl] = useState(false);
  const [urlInput, setUrlInput] = useState(activeTabUrl);
  const urlInputRef = useRef<HTMLInputElement>(null);

  // Reload dropdown state
  const [isReloadMenuOpen, setIsReloadMenuOpen] = useState(false);
  const reloadDropdownRef = useRef<HTMLDivElement>(null);
  const dropdownMenuRef = useRef<HTMLDivElement>(null);
  const [menuCoords, setMenuCoords] = useState<{ top: number; right: number } | null>(null);

  const toggleReloadMenu = () => {
    if (isReloadMenuOpen) {
      setIsReloadMenuOpen(false);
    } else {
      if (typeof document !== 'undefined') {
        document
          .querySelectorAll('[data-floating-menu-exit="true"]')
          .forEach((n) => n.remove());
      }
      const rect = reloadDropdownRef.current?.getBoundingClientRect();
      if (rect) {
        setMenuCoords({
          top: rect.bottom + 6,
          right: Math.max(8, window.innerWidth - rect.right)
        });
      }
      setIsReloadMenuOpen(true);
    }
  };

  useLayoutEffect(() => {
    if (!isReloadMenuOpen) return;
    const menuEl = dropdownMenuRef.current;
    return () => {
      spawnFloatingMenuExitGhost(menuEl, 'floatingMenuExit');
    };
  }, [isReloadMenuOpen]);

  useEffect(() => {
    if (!isReloadMenuOpen) return;
    const closeMenu = () => {
      setIsReloadMenuOpen(false);
    };

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        reloadDropdownRef.current &&
        !reloadDropdownRef.current.contains(target) &&
        dropdownMenuRef.current &&
        !dropdownMenuRef.current.contains(target)
      ) {
        closeMenu();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMenu();
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) closeMenu();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('blur', closeMenu);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (chrome?.tabs?.onActivated) {
      chrome.tabs.onActivated.addListener(closeMenu);
    }
    if (chrome?.windows?.onFocusChanged) {
      chrome.windows.onFocusChanged.addListener(closeMenu);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('blur', closeMenu);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (chrome?.tabs?.onActivated) {
        chrome.tabs.onActivated.removeListener(closeMenu);
      }
      if (chrome?.windows?.onFocusChanged) {
        chrome.windows.onFocusChanged.removeListener(closeMenu);
      }
    };
  }, [isReloadMenuOpen]);

  useEffect(() => {
    setIsReloadMenuOpen(false);
  }, [activeTabUrl, isActiveTabLoading]);

  useEffect(() => {
    if (!isEditingUrl) {
      setUrlInput(activeTabUrl);
    }
  }, [activeTabUrl, isEditingUrl]);

  const lastCopySignalNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!copyFeedbackSignal || copyFeedbackSignal.nonce === lastCopySignalNonceRef.current) {
      return;
    }
    lastCopySignalNonceRef.current = copyFeedbackSignal.nonce;
    const seq = ++copySeqRef.current;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopiedHighlight(Boolean(copyFeedbackSignal.copiedHighlight));
    setIsCopied(true);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      if (isMountedRef.current && copySeqRef.current === seq) {
        setIsCopied(false);
        setCopiedHighlight(false);
      }
    }, 1500);
  }, [copyFeedbackSignal]);

  const { display: displayUrl, isSecure, isInternal } = formatDisplayUrl(activeTabUrl);
  const canCopyUrl = Boolean(activeTabUrl && !isBlankOrInternalNewTabUrl(activeTabUrl));

  const handleCopyCurrentUrl = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canCopyUrl) return;
    if (navigator.clipboard?.writeText) {
      Promise.resolve(navigator.clipboard.writeText(activeTabUrl)).catch(() => {});
    }
    const seq = ++copySeqRef.current;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopiedHighlight(false);
    setIsCopied(true);
    if (onCopyActiveTabUrl) {
      void Promise.resolve(onCopyActiveTabUrl(activeTabUrl))
        .then((res) => {
          if (isMountedRef.current && copySeqRef.current === seq && res && res.copiedHighlight) {
            setCopiedHighlight(true);
          }
        })
        .catch(() => {});
    }
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      if (isMountedRef.current && copySeqRef.current === seq) {
        setIsCopied(false);
        setCopiedHighlight(false);
      }
    }, 1500);
  };

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = sanitizeUrlEditorInput(urlInput).trim();
    if (trimmed && onNavigateActiveTab) {
      onNavigateActiveTab(trimmed);
    }
    setIsEditingUrl(false);
  };

  return (
    <div
      style={{
        backgroundColor: 'var(--theme-header-bg)',
        borderColor: 'var(--theme-border-subtle)'
      }}
      className="relative flex flex-col w-full border-b transition-colors duration-200"
    >
      {/* Top Loading Progress Bar when Active Tab is Loading */}
      {isActiveTabLoading && (
        <div className="absolute top-0 left-0 right-0 h-[2.5px] overflow-hidden z-50 bg-black/5 dark:bg-white/10 pointer-events-none">
          <div className="h-full theme-accent-bg arctic-nav-progress" />
        </div>
      )}

      {/* Top Address / URL Bar with Back, Copy Link, Reload & Hide Sidebar */}
      <div className="px-2.5 py-2 flex items-center gap-1.5">
        <div
          className={`flex-1 min-w-0 flex items-center h-8 px-2.5 rounded-xl border transition-all duration-150 ${
            isEditingUrl
              ? 'bg-white dark:bg-zinc-900 border-[var(--theme-accent)] shadow-sm'
              : 'bg-black/[0.04] dark:bg-white/[0.05] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] border-black/[0.06] dark:border-white/[0.07]'
          }`}
        >
          {/* Backward Button */}
          <button
            type="button"
            aria-label="Back"
            data-tooltip="Back"
            data-tooltip-pos="bottom-left"
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault();
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                e.stopPropagation();
                onGoBackInNewTab?.();
              }
            }}
            onClick={(e) => {
              e.stopPropagation();
              if ((e.metaKey || e.ctrlKey) && onGoBackInNewTab) {
                onGoBackInNewTab();
                return;
              }
              onGoBackActiveTab?.();
            }}
            className="flex-shrink-0 -ml-0.5 mr-1.5 p-1 rounded-md text-zinc-400 dark:text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>

          {/* Protocol / Security Icon */}
          <span className="flex-shrink-0 mr-2 text-zinc-400 dark:text-zinc-500">
            {isInternal ? (
              <Sparkles className="w-3.5 h-3.5 theme-accent-text" />
            ) : isSecure ? (
              <Lock className="w-3 h-3 text-emerald-500/80 dark:text-emerald-400/80" />
            ) : (
              <Globe className="w-3.5 h-3.5" />
            )}
          </span>

          {/* URL Display or Editable Input */}
          {isEditingUrl ? (
            <form onSubmit={handleUrlSubmit} className="flex-1 min-w-0 mr-1">
              <input
                ref={urlInputRef}
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(sanitizeUrlEditorInput(e.target.value))}
                onBlur={() => setIsEditingUrl(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                    e.preventDefault();
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setIsEditingUrl(false);
                    setUrlInput(activeTabUrl);
                  }
                }}
                placeholder="Search Google or enter URL..."
                autoFocus
                onFocus={(e) => e.target.select()}
                className="w-full bg-transparent text-xs text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none select-text"
              />
            </form>
          ) : (
            <button
              type="button"
              title={activeTabUrl ? `${activeTabUrl}\n(Click to edit URL)` : 'Click to enter URL or search'}
              onClick={() => {
                if (onOpenUrlEditor) {
                  onOpenUrlEditor();
                  return;
                }
                setUrlInput(canCopyUrl ? activeTabUrl : '');
                setIsEditingUrl(true);
              }}
              className={`flex-1 min-w-0 text-left truncate text-xs mr-1.5 transition-colors ${
                isInternal
                  ? 'text-zinc-400 dark:text-zinc-500'
                  : 'text-zinc-700 dark:text-zinc-200 font-medium'
              }`}
            >
              {displayUrl}
            </button>
          )}

          {/* Right URL Bar Actions: Copy Link & Reload */}
          <div className="flex items-center space-x-0.5 flex-shrink-0">
            {/* Copy Current URL Button */}
            <button
              type="button"
              disabled={!canCopyUrl}
              aria-label={
                isCopied
                  ? copiedHighlight
                    ? 'Copied Highlight Link'
                    : 'Copied URL'
                  : 'Copy URL'
              }
              data-tooltip={
                isCopied
                  ? copiedHighlight
                    ? 'Copied Highlight Link!'
                    : 'Copied URL!'
                  : 'Copy URL'
              }
              data-tooltip-pos="bottom-right"
              onClick={handleCopyCurrentUrl}
              className={`p-1 rounded-md transition-colors ${
                !canCopyUrl
                  ? 'opacity-30 cursor-not-allowed text-zinc-400'
                  : isCopied
                  ? 'text-emerald-500 bg-emerald-500/15'
                  : 'text-zinc-400 dark:text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              {isCopied ? (
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
            </button>

            {/* Reload / Stop Loading Active Tab Button (Right-click for Hard Reload menu when idle) */}
            <div className="relative flex items-center" ref={reloadDropdownRef}>
              {isActiveTabLoading ? (
                <button
                  type="button"
                  data-tooltip="Stop loading"
                  data-tooltip-pos="bottom-right"
                  aria-label="Stop loading"
                  onClick={() => onStopLoadingActiveTab?.()}
                  onContextMenu={(e) => {
                    e.preventDefault();
                  }}
                  className="p-1 rounded-md transition-colors text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  data-tooltip="Reload (Cmd+R)"
                  data-tooltip-pos="bottom-right"
                  aria-label="Reload"
                  aria-haspopup="menu"
                  aria-expanded={isReloadMenuOpen}
                  onMouseDown={(e) => {
                    if (e.button === 1) e.preventDefault();
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      e.stopPropagation();
                      onDuplicateActiveTab?.();
                    }
                  }}
                  onClick={(e) => {
                    if ((e.metaKey || e.ctrlKey) && onDuplicateActiveTab) {
                      onDuplicateActiveTab();
                      return;
                    }
                    onReloadActiveTab(e.shiftKey);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    toggleReloadMenu();
                  }}
                  className={`p-1 rounded-md transition-colors group outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)] ${
                    isReloadMenuOpen
                      ? 'bg-black/10 dark:bg-white/10 text-zinc-900 dark:text-white'
                      : 'text-zinc-400 dark:text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <RotateCw className="w-3.5 h-3.5 transition-transform duration-300 group-active:rotate-180" />
                </button>
              )}

              {/* Reload Dropdown Menu rendered via portal into document.body to avoid backdrop-filter/stacking context issues */}
              {isReloadMenuOpen &&
                menuCoords &&
                createPortal(
                  <div
                    ref={dropdownMenuRef}
                    role="menu"
                    data-placement-y="below"
                    style={{
                      position: 'fixed',
                      top: `${menuCoords.top}px`,
                      right: `${menuCoords.right}px`,
                      maxWidth: 'calc(100vw - 16px)',
                      transformOrigin: 'top right',
                      zIndex: 99999
                    }}
                    className="reload-dropdown-menu w-64 rounded-xl border p-1.5 select-none text-zinc-900 dark:text-zinc-100"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onReloadActiveTab(false);
                        setIsReloadMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-left transition-colors duration-150 hover:bg-black/[0.06] dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/15 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)] group"
                    >
                      <div className="flex items-center space-x-2.5 min-w-0">
                        <RotateCw className="w-4 h-4 text-zinc-600 dark:text-zinc-300 group-hover:text-zinc-900 dark:group-hover:text-white transition-colors flex-shrink-0" />
                        <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Normal Reload</span>
                      </div>
                      <kbd className="ml-2 px-1.5 py-0.5 text-[10px] font-mono font-medium rounded bg-black/[0.05] dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-300 border border-black/[0.08] dark:border-white/[0.1] shadow-2xs flex-shrink-0">
                        ⌘R
                      </kbd>
                    </button>

                    <div className="my-1 border-t border-black/[0.08] dark:border-white/[0.08]" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onReloadActiveTab(true);
                        setIsReloadMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-left transition-colors duration-150 hover:bg-cyan-500/10 dark:hover:bg-cyan-400/15 active:bg-cyan-500/15 dark:active:bg-cyan-400/20 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)] group"
                    >
                      <div className="flex items-center space-x-2.5 min-w-0">
                        <RefreshCw className="w-4 h-4 text-cyan-600 dark:text-cyan-400 group-hover:rotate-180 transition-transform duration-300 flex-shrink-0" />
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-bold text-zinc-900 dark:text-white group-hover:text-cyan-700 dark:group-hover:text-cyan-300 transition-colors">
                            Hard Reload
                          </span>
                          <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 truncate">
                            Clear cache & reload
                          </span>
                        </div>
                      </div>
                      <kbd className="ml-2 px-1.5 py-0.5 text-[10px] font-mono font-medium rounded bg-black/[0.05] dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-300 border border-black/[0.08] dark:border-white/[0.1] shadow-2xs flex-shrink-0">
                        ⇧⌘R
                      </kbd>
                    </button>
                  </div>,
                  document.body
                )}
            </div>
          </div>
        </div>

        {/* Hide Sidebar (Edge Trigger) Button */}
        {onHideSidebar && (
          <button
            type="button"
            data-tooltip="Hide sidebar"
            data-tooltip-pos="bottom-right"
            aria-label="Hide sidebar"
            onClick={onHideSidebar}
            className="flex-shrink-0 h-8 w-8 flex items-center justify-center rounded-xl border bg-black/[0.04] dark:bg-white/[0.05] hover:bg-black/[0.08] dark:hover:bg-white/[0.1] border-black/[0.06] dark:border-white/[0.07] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white active:scale-95 transition-all duration-150"
          >
            {sidebarDockSide === 'right' ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftClose className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
    </div>
  );
};
