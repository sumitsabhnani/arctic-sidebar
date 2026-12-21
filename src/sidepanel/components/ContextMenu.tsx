import React, { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface ContextMenuItem {
  label: string;
  icon?: React.ReactNode;
  action?: () => void;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  submenu?: ContextMenuItem[];
  submenuDisabled?: boolean;
  submenuToggleLabel?: string;
}

export function buildMenuSections(sections: ContextMenuItem[][]): ContextMenuItem[] {
  const result: ContextMenuItem[] = [];
  for (const section of sections) {
    if (!section || section.length === 0) continue;
    const needsDivider = result.length > 0;
    for (let i = 0; i < section.length; i++) {
      const item = section[i];
      if (i === 0) {
        if (needsDivider && !item.dividerBefore) {
          result.push({ ...item, dividerBefore: true });
        } else if (!needsDivider && item.dividerBefore) {
          result.push({ ...item, dividerBefore: false });
        } else {
          result.push(item);
        }
      } else {
        result.push(item);
      }
    }
  }
  return result;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

const SIDEBAR_MOUSE_LEAVE_GRACE_MS = 260;

export function spawnFloatingMenuExitGhost(
  el: HTMLDivElement | null,
  datasetKey: 'contextMenuExit' | 'floatingMenuExit' = 'contextMenuExit'
): void {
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

    exitClone.dataset[datasetKey] = 'true';
    exitClone.setAttribute('aria-hidden', 'true');
    exitClone.removeAttribute('tabindex');
    exitClone.style.pointerEvents = 'none';
    exitClone.style.animation = 'none';
    document.body.appendChild(exitClone);

    const exitY = el.dataset.placementY === 'above' ? '3px' : '-3px';
    const exitAnim = exitClone.animate(
      [
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        { opacity: 0, transform: `translate3d(0, ${exitY}, 0) scale(0.965)` }
      ],
      {
        duration: 155,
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
    const fallbackTimer = setTimeout(cleanup, 230);
    if (exitAnim) {
      exitAnim.onfinish = cleanup;
      exitAnim.oncancel = cleanup;
    } else {
      cleanup();
    }
  } catch {
    // ignore
  }
}

function estimateInitialContextCoords(
  x: number,
  y: number,
  itemCount: number
): { x: number; y: number; origin: string; placementY: 'above' | 'below' } {
  const winW = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 320;
  const winH = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 640;
  const estW = 200;
  const estH = Math.max(72, itemCount * 31 + 14);

  let adjustedX = Math.max(8, x);
  let adjustedY = Math.max(8, y);
  let originX: 'left' | 'right' = 'left';
  let originY: 'top' | 'bottom' = 'top';

  if (adjustedX + estW > winW - 8) {
    adjustedX = Math.max(8, winW - estW - 8);
    if (x > adjustedX + estW * 0.5) {
      originX = 'right';
    }
  }
  if (adjustedY + estH > winH - 8) {
    adjustedY = Math.max(8, winH - estH - 8);
    if (y > adjustedY + estH * 0.5) {
      originY = 'bottom';
    }
  }

  return {
    x: adjustedX,
    y: adjustedY,
    origin: `${originY} ${originX}`,
    placementY: originY === 'bottom' ? 'above' : 'below'
  };
}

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
  const prevExpandedSubmenuRef = useRef<number | null>(null);
  const pendingFocusSubmenuParentIdxRef = useRef<number | null>(null);
  const prevTargetPointRef = useRef<{ x: number; y: number }>({ x, y });
  const prevItemsRef = useRef<ContextMenuItem[]>(items);
  const settledYRef = useRef<number | null>(null);
  const resumeSubmenuHeightRef = useRef<{ idx: number; height: number } | null>(null);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      triggerElementRef.current = document.activeElement;
    }
  }, []);

  // Reset expanded submenu when menu coordinates or items change
  useEffect(() => {
    pendingFocusSubmenuParentIdxRef.current = null;
    resumeSubmenuHeightRef.current = null;
    setExpandedSubmenuIdx(null);
  }, [x, y, items]);

  const [coords, setCoords] = useState<{
    x: number;
    y: number;
    origin: string;
    placementY: 'above' | 'below';
  }>(() => estimateInitialContextCoords(x, y, items.length));

  const transitionSubmenuTo = (nextIdx: number | null) => {
    const prevIdx = expandedSubmenuIdxRef.current;
    if (prevIdx === nextIdx) return;

    const el = menuRef.current;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (el && prevIdx !== null && !reducedMotion) {
      const prevSubEl = el.querySelector<HTMLDivElement>(`[data-submenu-for="${prevIdx}"]`);
      const prevParentEl = el.querySelector<HTMLElement>(
        `[data-menu-row-idx="${prevIdx}"], button[data-menu-item-idx="${prevIdx}"]`
      );
      if (prevSubEl && prevParentEl && typeof prevSubEl.animate === 'function') {
        const fromH = prevSubEl.getBoundingClientRect().height;
        if (fromH > 0) {
          el.querySelectorAll(`[data-submenu-collapsing-for="${prevIdx}"]`).forEach((n) =>
            n.remove()
          );
          try {
            const ghost = prevSubEl.cloneNode(true) as HTMLDivElement;
            ghost.removeAttribute('data-submenu-for');
            ghost.dataset.submenuCollapsingFor = String(prevIdx);
            ghost.setAttribute('aria-hidden', 'true');
            ghost.style.pointerEvents = 'none';
            ghost.style.overflow = 'hidden';
            ghost.querySelectorAll('button').forEach((btn) => {
              btn.disabled = true;
              btn.tabIndex = -1;
            });
            prevParentEl.insertAdjacentElement('afterend', ghost);

            const collapseAnim = ghost.animate(
              [
                { height: `${fromH}px`, opacity: 1 },
                { height: '0px', opacity: 0 }
              ],
              {
                duration: 185,
                easing: 'cubic-bezier(0.25, 0.95, 0.35, 1)',
                fill: 'forwards'
              }
            );
            const ghostInner = ghost.firstElementChild as HTMLElement | null;
            ghostInner?.animate?.(
              [
                { transform: 'translate3d(0, 0, 0)' },
                { transform: 'translate3d(0, -4px, 0)' }
              ],
              {
                duration: 185,
                easing: 'cubic-bezier(0.25, 0.95, 0.35, 1)',
                fill: 'forwards'
              }
            );

            let cleaned = false;
            const cleanup = () => {
              if (cleaned) return;
              cleaned = true;
              clearTimeout(fallbackTimer);
              ghost.remove();
            };
            const fallbackTimer = setTimeout(cleanup, 240);
            if (collapseAnim) {
              collapseAnim.onfinish = cleanup;
              collapseAnim.oncancel = cleanup;
            } else {
              cleanup();
            }
          } catch {
            // ignore if WAAPI unsupported
          }
        }
      }
    }

    if (el && nextIdx !== null) {
      const existingCollapsing = el.querySelector<HTMLDivElement>(
        `[data-submenu-collapsing-for="${nextIdx}"]`
      );
      if (existingCollapsing) {
        const currentH = existingCollapsing.getBoundingClientRect().height;
        if (currentH > 0) {
          resumeSubmenuHeightRef.current = { idx: nextIdx, height: currentH };
        }
        existingCollapsing.remove();
      } else {
        resumeSubmenuHeightRef.current = null;
      }
    } else {
      resumeSubmenuHeightRef.current = null;
    }

    setExpandedSubmenuIdx(nextIdx);
  };

  // Accurately measure the actual rendered DOM box before browser paint, clamp within viewport bounds,
  // and animate inline submenu slot expansion smoothly without clipping top/bottom menu items.
  useLayoutEffect(() => {
    document
      .querySelectorAll('[data-context-menu-exit="true"]')
      .forEach((el) => el.remove());

    const el = menuRef.current;
    if (!el) return;

    const pointChanged =
      prevTargetPointRef.current.x !== x || prevTargetPointRef.current.y !== y;
    const itemsChanged = prevItemsRef.current !== items;
    prevTargetPointRef.current = { x, y };
    prevItemsRef.current = items;

    if (pointChanged || itemsChanged) {
      el.querySelectorAll('[data-submenu-collapsing-for]').forEach((n) => n.remove());
      settledYRef.current = null;
    }

    const submenuChanged = prevExpandedSubmenuRef.current !== expandedSubmenuIdx;
    prevExpandedSubmenuRef.current = expandedSubmenuIdx;

    const rect = el.getBoundingClientRect();
    let collapsingGhostsHeight = 0;
    el.querySelectorAll<HTMLElement>('[data-submenu-collapsing-for]').forEach((ghost) => {
      collapsingGhostsHeight += ghost.getBoundingClientRect().height;
    });
    const effectiveHeight = Math.max(0, rect.height - collapsingGhostsHeight);

    const winW = window.innerWidth;
    const winH = window.innerHeight;

    let adjustedX = Math.max(8, x);
    let originX: 'left' | 'right' = 'left';
    if (adjustedX + rect.width > winW - 8) {
      adjustedX = Math.max(8, winW - rect.width - 8);
      if (x > adjustedX + rect.width * 0.5) {
        originX = 'right';
      }
    }

    const prevY = settledYRef.current ?? coords.y;
    let adjustedY: number;
    let originY: 'top' | 'bottom' = 'top';

    if (settledYRef.current === null || pointChanged) {
      adjustedY = Math.max(8, y);
      if (adjustedY + effectiveHeight > winH - 8) {
        adjustedY = Math.max(8, winH - effectiveHeight - 8);
        if (y > adjustedY + effectiveHeight * 0.5) {
          originY = 'bottom';
        }
      }
    } else {
      // Keep menu top anchored right under the user's cursor when collapsing or switching submenus;
      // only glide upward if a newly expanded submenu would extend past the bottom viewport margin.
      adjustedY = prevY;
      if (adjustedY + effectiveHeight > winH - 8) {
        adjustedY = Math.max(8, winH - effectiveHeight - 8);
      }
      originY = coords.placementY === 'above' ? 'bottom' : 'top';
    }

    settledYRef.current = adjustedY;
    el.style.top = `${adjustedY}px`;
    el.style.left = `${adjustedX}px`;

    const nextOrigin = `${originY} ${originX}`;
    const nextPlacementY: 'above' | 'below' = originY === 'bottom' ? 'above' : 'below';
    setCoords((prev) => {
      const shifted = prev.x !== adjustedX || prev.y !== adjustedY;
      return !shifted && prev.origin === nextOrigin && prev.placementY === nextPlacementY
        ? prev
        : { x: adjustedX, y: adjustedY, origin: nextOrigin, placementY: nextPlacementY };
    });

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const trulyOverflowingViewport =
      effectiveHeight >= winH - 18 && el.scrollHeight > el.clientHeight + 2;

    if (submenuChanged && expandedSubmenuIdx !== null && !pointChanged) {
      const subWrapper = el.querySelector<HTMLDivElement>(
        `[data-submenu-for="${expandedSubmenuIdx}"]`
      );
      if (subWrapper && !reducedMotion && typeof subWrapper.animate === 'function') {
        const toH = subWrapper.getBoundingClientRect().height;
        if (toH > 0) {
          const resume = resumeSubmenuHeightRef.current;
          const fromH =
            resume && resume.idx === expandedSubmenuIdx ? Math.min(toH, resume.height) : 0;
          const fromOpacity =
            fromH > 0 ? Math.min(1, 0.35 + (fromH / toH) * 0.65) : 0;
          resumeSubmenuHeightRef.current = null;

          try {
            subWrapper.animate(
              [
                { height: `${fromH}px`, opacity: fromOpacity },
                { height: `${toH}px`, opacity: 1 }
              ],
              {
                duration: 205,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
              }
            );
            const subInner = subWrapper.firstElementChild as HTMLElement | null;
            subInner?.animate?.(
              [
                { transform: `translate3d(0, ${fromH > 0 ? 0 : -4}px, 0)` },
                { transform: 'translate3d(0, 0, 0)' }
              ],
              {
                duration: 205,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
              }
            );
          } catch {
            // ignore if WAAPI unsupported
          }
        }
      }

      const deltaY = prevY - adjustedY;
      if (Math.abs(deltaY) > 0.5 && !reducedMotion && typeof el.animate === 'function') {
        try {
          el.style.animation = 'none';
          el.animate(
            [
              { transform: `translate3d(0, ${deltaY}px, 0)` },
              { transform: 'translate3d(0, 0, 0)' }
            ],
            {
              duration: 205,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
            }
          );
        } catch {
          // ignore if WAAPI unsupported
        }
      }
    }

    if (submenuChanged && expandedSubmenuIdx !== null && trulyOverflowingViewport) {
      const subContainer = el.querySelector<HTMLElement>(
        `[data-submenu-for="${expandedSubmenuIdx}"]`
      );
      const parentBtn = el.querySelector<HTMLElement>(
        `[data-menu-row-idx="${expandedSubmenuIdx}"], button[data-menu-item-idx="${expandedSubmenuIdx}"]`
      );
      if (subContainer && parentBtn) {
        const elRect = el.getBoundingClientRect();
        const subRect = subContainer.getBoundingClientRect();
        const parentRect = parentBtn.getBoundingClientRect();
        if (subRect.bottom > elRect.bottom - 4) {
          const maxShiftKeepParentVisible = Math.max(0, parentRect.top - elRect.top - 4);
          const neededShift = subRect.bottom - elRect.bottom + 8;
          const delta = Math.min(neededShift, maxShiftKeepParentVisible);
          if (delta > 0) {
            if (typeof el.scrollBy === 'function' && !reducedMotion) {
              el.scrollBy({ top: delta, behavior: 'smooth' });
            } else {
              el.scrollTop += delta;
            }
          }
        }
      }
    }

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
    if (pointChanged && typeof el.animate === 'function' && !reducedMotion) {
      try {
        const enterY = nextPlacementY === 'above' ? '5px' : '-5px';
        el.style.animation = 'none';
        el.animate(
          [
            { opacity: 0, transform: `translate3d(0, ${enterY}, 0) scale(0.955)` },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
          ],
          {
            duration: 235,
            easing: 'cubic-bezier(0.25, 0.95, 0.35, 1)'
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
      spawnFloatingMenuExitGhost(el, 'contextMenuExit');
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
        const itemIdxStr = activeBtn?.dataset.menuItemIdx ?? activeBtn?.dataset.submenuToggleIdx;
        if (itemIdxStr !== undefined) {
          const itemIdx = Number(itemIdxStr);
          const item = itemsRef.current[itemIdx];
          const isSubDisabled = item?.submenuDisabled ?? item?.disabled;
          if (item && !isSubDisabled && item.submenu && item.submenu.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            if (expandedSubmenuIdxRef.current === itemIdx) {
              pendingFocusSubmenuParentIdxRef.current = null;
              const firstSubBtn = menuEl.querySelector<HTMLButtonElement>(
                `[data-submenu-for="${itemIdx}"] button:not(:disabled)`
              );
              firstSubBtn?.focus({ preventScroll: true });
            } else {
              pendingFocusSubmenuParentIdxRef.current = itemIdx;
              transitionSubmenuTo(itemIdx);
            }
          }
        }
        return;
      }

      if (e.key === 'ArrowLeft' && expandedSubmenuIdxRef.current !== null) {
        const parentIdx = expandedSubmenuIdxRef.current;
        e.preventDefault();
        e.stopPropagation();
        pendingFocusSubmenuParentIdxRef.current = null;
        transitionSubmenuTo(null);
        const parentBtn =
          menuEl.querySelector<HTMLButtonElement>(
            `button[data-submenu-toggle-idx="${parentIdx}"]`
          ) ||
          menuEl.querySelector<HTMLButtonElement>(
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
      document.documentElement.removeEventListener('mouseleave', handleMouseLeaveDocument);
      document.documentElement.removeEventListener('mouseenter', handleMouseEnterDocument);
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
      data-placement-y={coords.placementY}
      style={{
        top: `${coords.y}px`,
        left: `${coords.x}px`,
        transformOrigin: coords.origin
      }}
      className="arctic-context-menu fixed z-[99999] min-w-[196px] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-y-auto p-1 rounded-xl border text-xs text-zinc-800 dark:text-zinc-200 select-none outline-none"
    >
      {items.map((item, idx) => {
        const hasSubmenu = Boolean(item.submenu && item.submenu.length > 0);
        const isSplitItem = Boolean(item.action && hasSubmenu);
        const isSubmenuOpen = expandedSubmenuIdx === idx;
        const isSubmenuToggleDisabled = item.submenuDisabled ?? item.disabled;

        return (
          <React.Fragment key={idx}>
            {item.dividerBefore && idx > 0 && (
              <hr
                aria-hidden="true"
                className="my-1 border-0 border-t border-black/[0.08] dark:border-white/[0.08]"
              />
            )}
            {isSplitItem ? (
              <div
                data-menu-row-idx={idx}
                className={`w-full flex items-center rounded-lg transition-colors duration-150 ${
                  isSubmenuOpen ? 'bg-black/[0.04] dark:bg-white/[0.06]' : ''
                }`}
              >
                <button
                  type="button"
                  data-menu-item-idx={idx}
                  disabled={item.disabled}
                  onClick={() => {
                    item.action?.();
                    onClose();
                  }}
                  className={`flex-1 min-w-0 flex items-center space-x-2 px-2.5 py-1.5 rounded-l-lg text-left transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)] group ${
                    item.disabled
                      ? 'opacity-40 cursor-not-allowed'
                      : item.danger
                      ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 dark:hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-300'
                      : 'hover:bg-black/[0.06] dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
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
                </button>
                <span
                  aria-hidden="true"
                  className="w-[1px] h-3.5 bg-black/10 dark:bg-white/10 flex-shrink-0"
                />
                <button
                  type="button"
                  data-submenu-toggle-idx={idx}
                  aria-label={item.submenuToggleLabel || `More ${item.label} options`}
                  title={item.submenuToggleLabel || `More ${item.label} options`}
                  aria-haspopup="menu"
                  aria-expanded={isSubmenuOpen}
                  disabled={isSubmenuToggleDisabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    transitionSubmenuTo(expandedSubmenuIdx === idx ? null : idx);
                  }}
                  className={`flex items-center justify-center px-2 py-1.5 rounded-r-lg transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)] ${
                    isSubmenuToggleDisabled
                      ? 'opacity-40 cursor-not-allowed'
                      : isSubmenuOpen
                      ? 'bg-black/[0.06] dark:bg-white/10 theme-accent-text'
                      : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/[0.06] dark:hover:bg-white/10'
                  }`}
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                      isSubmenuOpen ? 'rotate-180 theme-accent-text' : ''
                    }`}
                  />
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-menu-item-idx={idx}
                aria-haspopup={hasSubmenu ? 'menu' : undefined}
                aria-expanded={hasSubmenu ? isSubmenuOpen : undefined}
                disabled={item.disabled}
                onClick={() => {
                  if (hasSubmenu) {
                    transitionSubmenuTo(expandedSubmenuIdx === idx ? null : idx);
                    return;
                  }
                  item.action?.();
                  onClose();
                }}
                className={`w-full flex items-center justify-between space-x-2 px-2.5 py-1.5 rounded-lg text-left transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)] group ${
                  item.disabled
                    ? 'opacity-40 cursor-not-allowed'
                    : item.danger
                    ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 dark:hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-300'
                    : isSubmenuOpen
                    ? 'bg-black/[0.06] dark:bg-white/10 text-zinc-900 dark:text-white font-medium'
                    : 'hover:bg-black/[0.06] dark:hover:bg-white/10 text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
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
                    className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                      isSubmenuOpen ? 'rotate-90 theme-accent-text' : ''
                    }`}
                  />
                )}
              </button>
            )}

            {hasSubmenu && isSubmenuOpen && item.submenu && (
              <div
                data-submenu-for={idx}
                className="overflow-hidden"
              >
                <div className="ml-3 pl-2 py-0.5 border-l-2 border-black/[0.09] dark:border-white/10 space-y-0.5">
                  {item.submenu.map((sub, subIdx) => (
                    <React.Fragment key={subIdx}>
                      {sub.dividerBefore && subIdx > 0 && (
                        <hr
                          aria-hidden="true"
                          className="my-1 border-0 border-t border-black/[0.08] dark:border-white/[0.08]"
                        />
                      )}
                      <button
                        type="button"
                        data-submenu-item-idx={subIdx}
                        disabled={sub.disabled}
                        onClick={() => {
                          sub.action?.();
                          onClose();
                        }}
                        className={`w-full flex items-center space-x-2 px-2 py-1.5 rounded-lg text-left transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)] group ${
                          sub.disabled
                            ? 'opacity-40 cursor-not-allowed'
                            : sub.danger
                            ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 dark:hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-300'
                            : 'hover:bg-black/[0.06] dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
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
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>,
    document.body
  );
};
