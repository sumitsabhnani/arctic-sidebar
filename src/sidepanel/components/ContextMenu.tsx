import React, { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';

export interface ContextMenuItem {
  label: string;
  icon?: React.ReactNode;
  action?: () => void;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  submenu?: ContextMenuItem[];
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

const SIDEBAR_MOUSE_LEAVE_GRACE_MS = 260;

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, items, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [expandedSubmenuIdx, setExpandedSubmenuIdx] = useState<number | null>(null);
  const expandedSubmenuIdxRef = useRef<number | null>(null);
  expandedSubmenuIdxRef.current = expandedSubmenuIdx;

  const itemsRef = useRef<ContextMenuItem[]>(items);
  itemsRef.current = items;

  const onCloseRef = useRef<() => void>(onClose);
  onCloseRef.current = onClose;

  const triggerElementRef = useRef<HTMLElement | null>(null);
  const submenuHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressSyntheticHoverRef = useRef<boolean>(false);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const prevExpandedSubmenuRef = useRef<number | null>(null);
  const pendingFocusSubmenuParentIdxRef = useRef<number | null>(null);
  const prevTargetPointRef = useRef<{ x: number; y: number }>({ x, y });

  const clearSubmenuHoverTimer = () => {
    if (submenuHoverTimerRef.current) {
      clearTimeout(submenuHoverTimerRef.current);
      submenuHoverTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      triggerElementRef.current = document.activeElement;
    }
    return () => {
      clearSubmenuHoverTimer();
      if (suppressHoverTimerRef.current) {
        clearTimeout(suppressHoverTimerRef.current);
        suppressHoverTimerRef.current = null;
      }
    };
  }, []);

  // Reset expanded submenu when menu coordinates or items change
  useEffect(() => {
    clearSubmenuHoverTimer();
    pendingFocusSubmenuParentIdxRef.current = null;
    setExpandedSubmenuIdx(null);
  }, [x, y, items]);

  const [coords, setCoords] = useState<{ x: number; y: number; origin: string }>(() => ({
    x: Math.max(8, x),
    y: Math.max(8, y),
    origin: 'top left'
  }));

  // Accurately measure the actual rendered DOM box before browser paint, clamp within viewport bounds,
  // and anchor transform-origin to the corner nearest the cursor so the menu blooms naturally.
  useLayoutEffect(() => {
    document
      .querySelectorAll('[data-context-menu-exit="true"]')
      .forEach((el) => el.remove());

    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const winW = window.innerWidth;
    const winH = window.innerHeight;

    let adjustedX = Math.max(8, x);
    let adjustedY = Math.max(8, y);
    let originX: 'left' | 'right' = 'left';
    let originY: 'top' | 'bottom' = 'top';

    // Shift left if menu would overflow right sidepanel edge
    if (adjustedX + rect.width > winW - 8) {
      adjustedX = Math.max(8, winW - rect.width - 8);
      if (x > adjustedX + rect.width * 0.5) {
        originX = 'right';
      }
    }
    // Shift up if menu would overflow bottom sidepanel edge
    if (adjustedY + rect.height > winH - 8) {
      adjustedY = Math.max(8, winH - rect.height - 8);
      if (y > adjustedY + rect.height * 0.5) {
        originY = 'bottom';
      }
    }

    const submenuChanged = prevExpandedSubmenuRef.current !== expandedSubmenuIdx;
    prevExpandedSubmenuRef.current = expandedSubmenuIdx;

    const nextOrigin = `${originY} ${originX}`;
    setCoords((prev) => {
      const shifted = prev.x !== adjustedX || prev.y !== adjustedY;
      if (submenuChanged && shifted) {
        suppressSyntheticHoverRef.current = true;
        if (suppressHoverTimerRef.current) {
          clearTimeout(suppressHoverTimerRef.current);
        }
        suppressHoverTimerRef.current = setTimeout(() => {
          suppressSyntheticHoverRef.current = false;
          suppressHoverTimerRef.current = null;
        }, 200);
      }
      return !shifted && prev.origin === nextOrigin
        ? prev
        : { x: adjustedX, y: adjustedY, origin: nextOrigin };
    });

    if (
      expandedSubmenuIdx !== null &&
      pendingFocusSubmenuParentIdxRef.current === expandedSubmenuIdx
    ) {
      pendingFocusSubmenuParentIdxRef.current = null;
      const firstSubBtn = el.querySelector<HTMLButtonElement>(
        `[data-submenu-for="${expandedSubmenuIdx}"] button:not(:disabled)`
      );
      firstSubBtn?.focus({ preventScroll: true });
    }

    // Replay smooth entrance bloom if user right-clicked a new target while menu was already open
    const pointChanged =
      prevTargetPointRef.current.x !== x || prevTargetPointRef.current.y !== y;
    prevTargetPointRef.current = { x, y };
    if (
      pointChanged &&
      typeof el.animate === 'function' &&
      !(
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      )
    ) {
      try {
        el.animate(
          [
            { opacity: 0, transform: 'scale(0.95) translateY(-3px)' },
            { opacity: 1, transform: 'scale(1) translateY(0)' }
          ],
          {
            duration: 165,
            easing: 'cubic-bezier(0.16, 1, 0.3, 1)'
          }
        );
      } catch {
        // ignore if WAAPI unsupported
      }
    }
  }, [x, y, items, expandedSubmenuIdx]);

  // Animate a non-interactive fade/scale-out ghost when unmounting so closing feels fluid
  // while keeping onClose() synchronous and letting outside clicks pass straight through.
  useLayoutEffect(() => {
    const el = menuRef.current;
    return () => {
      if (!el || typeof document === 'undefined' || !document.body) return;
      if (
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      try {
        const exitClone = el.cloneNode(true) as HTMLDivElement;
        if (typeof exitClone.animate !== 'function') return;

        exitClone.dataset.contextMenuExit = 'true';
        exitClone.setAttribute('aria-hidden', 'true');
        exitClone.removeAttribute('tabindex');
        exitClone.style.pointerEvents = 'none';
        exitClone.style.animation = 'none';
        document.body.appendChild(exitClone);

        const exitAnim = exitClone.animate(
          [
            { opacity: 1, transform: 'scale(1) translateY(0)' },
            { opacity: 0, transform: 'scale(0.96) translateY(-2px)' }
          ],
          {
            duration: 140,
            easing: 'cubic-bezier(0.32, 0, 0.67, 0)',
            fill: 'forwards'
          }
        );
        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          clearTimeout(fallbackTimer);
          exitClone.remove();
        };
        const fallbackTimer = setTimeout(cleanup, 220);
        if (exitAnim) {
          exitAnim.onfinish = cleanup;
          exitAnim.oncancel = cleanup;
        } else {
          cleanup();
        }
      } catch {
        // ignore
      }
    };
  }, []);

  useEffect(() => {
    let unmounted = false;
    let leaveTimer: ReturnType<typeof setTimeout> | null = null;
    let currentWindowId: number | null = null;

    if (chrome?.windows?.getCurrent) {
      try {
        chrome.windows.getCurrent((win) => {
          if (!unmounted && typeof win?.id === 'number') {
            currentWindowId = win.id;
          }
        });
      } catch {
        // ignore
      }
    }

    const handleClose = () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      onCloseRef.current();
    };

    const restoreTriggerFocus = () => {
      const triggerEl = triggerElementRef.current;
      if (
        triggerEl &&
        triggerEl.isConnected &&
        triggerEl !== document.body &&
        triggerEl !== document.documentElement
      ) {
        try {
          triggerEl.focus({ preventScroll: true });
        } catch {
          triggerEl.focus();
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        restoreTriggerFocus();
        return;
      }

      const menuEl = menuRef.current;
      if (!menuEl) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const buttons = Array.from(
          menuEl.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        );
        if (buttons.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const activeBtn =
          document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
        const currentIdx = activeBtn ? buttons.indexOf(activeBtn) : -1;

        let nextIdx = 0;
        if (e.key === 'Home') {
          nextIdx = 0;
        } else if (e.key === 'End') {
          nextIdx = buttons.length - 1;
        } else if (e.key === 'ArrowDown') {
          nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % buttons.length;
        } else {
          nextIdx =
            currentIdx === -1
              ? buttons.length - 1
              : (currentIdx - 1 + buttons.length) % buttons.length;
        }
        buttons[nextIdx]?.focus({ preventScroll: true });
        return;
      }

      if (e.key === 'ArrowRight') {
        const activeBtn =
          document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
        const itemIdxStr = activeBtn?.dataset.menuItemIdx;
        if (itemIdxStr !== undefined) {
          const itemIdx = Number(itemIdxStr);
          const item = itemsRef.current[itemIdx];
          if (item && !item.disabled && item.submenu && item.submenu.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            clearSubmenuHoverTimer();
            pendingFocusSubmenuParentIdxRef.current = itemIdx;
            setExpandedSubmenuIdx(itemIdx);
            if (expandedSubmenuIdxRef.current === itemIdx) {
              pendingFocusSubmenuParentIdxRef.current = null;
              const firstSubBtn = menuEl.querySelector<HTMLButtonElement>(
                `[data-submenu-for="${itemIdx}"] button:not(:disabled)`
              );
              firstSubBtn?.focus({ preventScroll: true });
            }
          }
        }
        return;
      }

      if (e.key === 'ArrowLeft' && expandedSubmenuIdxRef.current !== null) {
        const parentIdx = expandedSubmenuIdxRef.current;
        e.preventDefault();
        e.stopPropagation();
        clearSubmenuHoverTimer();
        pendingFocusSubmenuParentIdxRef.current = null;
        setExpandedSubmenuIdx(null);
        const parentBtn = menuEl.querySelector<HTMLButtonElement>(
          `button[data-menu-item-idx="${parentIdx}"]`
        );
        parentBtn?.focus({ preventScroll: true });
      }
    };

    const handleMouseDownOutside = (e: MouseEvent) => {
      // Let secondary clicks fall through to the capture `contextmenu` listener so right-clicking
      // another sidebar item batches close + reopen into one smooth in-place transition.
      if (e.button === 2 || (e.button === 0 && e.ctrlKey)) return;
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        handleClose();
      }
    };

    const handleContextMenuOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        handleClose();
      }
    };

    const handleScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      handleClose();
    };

    // In Chromium's SidePanelWebUIView, right-clicking inside the sidepanel does not transfer
    // native C++ views::FocusManager focus from the webpage to the sidepanel. After the first
    // outside click on the webpage, document.hasFocus() remains false on subsequent right-clicks,
    // so window.blur will not fire again. Detecting cursor exit from the sidepanel document
    // with a comfortable grace window closes the menu when moving back to the webpage without
    // hair-triggering when sweeping near the sidebar edge.
    const handleMouseLeaveDocument = () => {
      if (leaveTimer) clearTimeout(leaveTimer);
      leaveTimer = setTimeout(() => {
        handleClose();
      }, SIDEBAR_MOUSE_LEAVE_GRACE_MS);
    };

    const handleMouseEnterDocument = () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) handleClose();
    };

    const handleTabActivated = (activeInfo?: chrome.tabs.TabActiveInfo) => {
      if (
        currentWindowId !== null &&
        typeof activeInfo?.windowId === 'number' &&
        activeInfo.windowId !== currentWindowId
      ) {
        return;
      }
      handleClose();
    };

    const handleWindowFocus = (focusedWindowId?: number) => {
      if (currentWindowId !== null && focusedWindowId === currentWindowId) {
        return;
      }
      handleClose();
    };

    const handleTabHighlighted = (highlightInfo?: chrome.tabs.TabHighlightInfo) => {
      if (
        currentWindowId !== null &&
        typeof highlightInfo?.windowId === 'number' &&
        highlightInfo.windowId !== currentWindowId
      ) {
        return;
      }
      // Single-tab highlight shifts are already covered by onActivated and can fire spuriously
      // when a background tab closes and shifts tab-strip indices.
      if (Array.isArray(highlightInfo?.tabIds) && highlightInfo.tabIds.length <= 1) {
        return;
      }
      handleClose();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('blur', handleClose);
    window.addEventListener('resize', handleClose);
    window.addEventListener('scroll', handleScroll, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.documentElement.addEventListener('mouseleave', handleMouseLeaveDocument);
    document.documentElement.addEventListener('mouseenter', handleMouseEnterDocument);

    if (chrome?.tabs?.onActivated) {
      chrome.tabs.onActivated.addListener(handleTabActivated);
    }
    if (chrome?.windows?.onFocusChanged) {
      chrome.windows.onFocusChanged.addListener(handleWindowFocus);
    }
    if (chrome?.tabs?.onHighlighted) {
      chrome.tabs.onHighlighted.addListener(handleTabHighlighted);
    }

    // Use capture phase so clicks outside close the menu even if a child stops propagation,
    // and right-clicking another item closes the current menu in capture before opening the new one in bubble
    const timer = setTimeout(() => {
      window.addEventListener('mousedown', handleMouseDownOutside, true);
      window.addEventListener('contextmenu', handleContextMenuOutside, true);
    }, 10);

    return () => {
      unmounted = true;
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', handleClose);
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.documentElement.addEventListener('mouseleave', handleMouseLeaveDocument);
      document.documentElement.addEventListener('mouseenter', handleMouseEnterDocument);
      window.removeEventListener('mousedown', handleMouseDownOutside, true);
      window.removeEventListener('contextmenu', handleContextMenuOutside, true);
      if (chrome?.tabs?.onActivated) {
        chrome.tabs.onActivated.removeListener(handleTabActivated);
      }
      if (chrome?.windows?.onFocusChanged) {
        chrome.windows.onFocusChanged.removeListener(handleWindowFocus);
      }
      if (chrome?.tabs?.onHighlighted) {
        chrome.tabs.onHighlighted.removeListener(handleTabHighlighted);
      }
      clearTimeout(timer);
      if (leaveTimer) {
        clearTimeout(leaveTimer);
      }
    };
  }, []);

  return createPortal(
    <div
      ref={menuRef}
      tabIndex={-1}
      onMouseMove={(e) => {
        const prev = lastMousePosRef.current;
        if (prev && (prev.x !== e.clientX || prev.y !== e.clientY)) {
          suppressSyntheticHoverRef.current = false;
        }
        lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      }}
      style={{
        top: `${coords.y}px`,
        left: `${coords.x}px`,
        transformOrigin: coords.origin
      }}
      className="arctic-context-menu fixed z-[99999] min-w-[196px] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-y-auto p-1 rounded-xl bg-white/95 dark:bg-[#1e1e22]/95 backdrop-blur-xl border border-zinc-200 dark:border-white/10 shadow-xl dark:shadow-[0_8px_30px_rgba(0,0,0,0.6)] text-xs text-zinc-800 dark:text-zinc-200 select-none outline-none"
    >
      {items.map((item, idx) => {
        const hasSubmenu = Boolean(item.submenu && item.submenu.length > 0);
        const isSubmenuOpen = expandedSubmenuIdx === idx;

        return (
          <React.Fragment key={idx}>
            {item.dividerBefore && (
              <div className="my-1 border-t border-zinc-200 dark:border-white/[0.08]" />
            )}
            <button
              type="button"
              data-menu-item-idx={idx}
              aria-haspopup={hasSubmenu ? 'menu' : undefined}
              aria-expanded={hasSubmenu ? isSubmenuOpen : undefined}
              disabled={item.disabled}
              onMouseEnter={() => {
                if (suppressSyntheticHoverRef.current) return;
                clearSubmenuHoverTimer();
                if (item.disabled) return;
                if (hasSubmenu) {
                  submenuHoverTimerRef.current = setTimeout(() => {
                    submenuHoverTimerRef.current = null;
                    setExpandedSubmenuIdx(idx);
                  }, 110);
                } else if (expandedSubmenuIdx !== null) {
                  submenuHoverTimerRef.current = setTimeout(() => {
                    submenuHoverTimerRef.current = null;
                    setExpandedSubmenuIdx(null);
                  }, 150);
                }
              }}
              onMouseLeave={clearSubmenuHoverTimer}
              onClick={() => {
                clearSubmenuHoverTimer();
                if (hasSubmenu) {
                  setExpandedSubmenuIdx((prev) => (prev === idx ? null : idx));
                  return;
                }
                item.action?.();
                onClose();
              }}
              className={`w-full flex items-center justify-between space-x-2 px-2.5 py-1.5 rounded-lg text-left transition-colors duration-100 group ${
                item.disabled
                  ? 'opacity-40 cursor-not-allowed'
                  : item.danger
                  ? 'text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300'
                  : isSubmenuOpen
                  ? 'bg-zinc-100 dark:bg-white/10 text-zinc-900 dark:text-white font-medium'
                  : 'hover:bg-zinc-100 dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <div className="flex items-center space-x-2 min-w-0 flex-1">
                {item.icon && (
                  <span
                    className={`w-3.5 h-3.5 flex items-center justify-center flex-shrink-0 transition-colors ${
                      item.danger
                        ? 'text-rose-500 dark:text-rose-400 group-hover:text-rose-600 dark:group-hover:text-rose-300'
                        : 'text-zinc-400 dark:text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-200'
                    }`}
                  >
                    {item.icon}
                  </span>
                )}
                <span className="truncate flex-1 font-normal text-[12px]">{item.label}</span>
              </div>
              {hasSubmenu && (
                <ChevronRight
                  className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-150 ${
                    isSubmenuOpen ? 'rotate-90 theme-accent-text' : ''
                  }`}
                />
              )}
            </button>

            {hasSubmenu && isSubmenuOpen && item.submenu && (
              <div
                data-submenu-for={idx}
                onMouseEnter={clearSubmenuHoverTimer}
                className="ml-3 pl-2 my-0.5 border-l-2 border-zinc-200 dark:border-white/10 space-y-0.5 animate-in fade-in slide-in-from-top-1 duration-100"
              >
                {item.submenu.map((sub, subIdx) => (
                  <React.Fragment key={subIdx}>
                    {sub.dividerBefore && (
                      <div className="my-1 border-t border-zinc-200 dark:border-white/[0.08]" />
                    )}
                    <button
                      type="button"
                      data-submenu-item-idx={subIdx}
                      disabled={sub.disabled}
                      onMouseEnter={clearSubmenuHoverTimer}
                      onClick={() => {
                        sub.action?.();
                        onClose();
                      }}
                      className={`w-full flex items-center space-x-2 px-2 py-1.5 rounded-lg text-left transition-colors group ${
                        sub.disabled
                          ? 'opacity-40 cursor-not-allowed'
                          : sub.danger
                          ? 'text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300'
                          : 'hover:bg-zinc-100 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      {sub.icon && (
                        <span
                          className={`w-3.5 h-3.5 flex items-center justify-center flex-shrink-0 transition-colors ${
                            sub.danger
                              ? 'text-rose-500 dark:text-rose-400 group-hover:text-rose-600 dark:group-hover:text-rose-300'
                              : 'text-zinc-400 dark:text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-200'
                          }`}
                        >
                          {sub.icon}
                        </span>
                      )}
                      <span className="truncate flex-1 text-[11.5px]">{sub.label}</span>
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>,
    document.body
  );
};
