import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ColorThemeId, ThemeMode } from '../../types';
import { isArcticCommandTab } from '../utils/reconcileBindings';
import {
  hasPageScriptingPermission,
  isInjectableWebUrl,
  PAGE_SCRIPTING_ORIGINS
} from '../utils/tabPageFocus';
import {
  COLOR_THEMES,
  isComfortColorTheme,
  resolveEffectiveTheme
} from '../utils/theme';
import { getCachedFaviconEntryByKey, getFaviconCacheKey } from '../utils/faviconStore';
import { getEffectiveTabUrl, isFileUrl } from '../utils/url';
import {
  isSafeFaviconDataUrl,
  resolveUrlEditorSubmission,
  sanitizeUrlEditorDraft,
  sanitizeUrlEditorInput,
  type UrlEditorEventMessage,
  type UrlEditorMode,
  type UrlEditorRequest,
  type UrlEditorSubmitAction,
  type UrlEditorSyncPayload
} from '../utils/urlEditor';

export interface OpenUrlEditorDescriptor {
  mode: UrlEditorMode;
  badgeLabel: string;
  title: string;
  initialUrl: string;
  placeholder: string;
  allowSearchQuery: boolean;
  primaryActionLabel: string;
  secondaryActionLabel?: string;
  liveTabUrl?: string;
  selectAllOnOpen: boolean;
  onSubmit: (action: UrlEditorSubmitAction, resolvedValue: string) => void | Promise<void>;
}

interface RemoteOverlaySession {
  sessionId: string;
  tabId: number;
  windowId?: number;
  isCommandTab: boolean;
  request: UrlEditorRequest;
  proxyActive: boolean;
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

interface UseUrlEditorBridgeOptions {
  theme: ThemeMode;
  colorTheme: ColorThemeId;
}

async function hasFileScriptingPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return false;
  try {
    return Boolean(await chrome.permissions.contains({ origins: ['file://*/*'] }));
  } catch {
    return false;
  }
}

export function useUrlEditorBridge({ theme, colorTheme }: UseUrlEditorBridgeOptions) {
  const [sidebarRequest, setSidebarRequest] = useState<UrlEditorRequest | null>(null);
  const [canPromoteToCenterScreen, setCanPromoteToCenterScreen] = useState(false);
  const [remoteSession, setRemoteSession] = useState<RemoteOverlaySession | null>(null);

  const submitHandlerBySessionRef = useRef<
    Map<string, (action: UrlEditorSubmitAction, resolvedValue: string) => void | Promise<void>>
  >(new Map());
  const remoteSessionRef = useRef<RemoteOverlaySession | null>(null);
  remoteSessionRef.current = remoteSession;
  const sidebarRequestRef = useRef<UrlEditorRequest | null>(null);
  sidebarRequestRef.current = sidebarRequest;
  const proxyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const seqRef = useRef(1);
  const openAttemptSeqRef = useRef(0);
  const lastSyncedPayloadRef = useRef<{
    sessionId: string;
    value: string;
    selectionStart: number;
    selectionEnd: number;
  } | null>(null);

  const isUrlEditorOpen = Boolean(sidebarRequest || remoteSession);

  const buildRequest = useCallback(
    (desc: OpenUrlEditorDescriptor): UrlEditorRequest => {
      const effectiveMode = resolveEffectiveTheme(theme, colorTheme);
      const isSoft = theme === 'soft' || (theme === 'system' && isComfortColorTheme(colorTheme));
      const themeEntry = COLOR_THEMES.find((t) => t.id === colorTheme);
      let computedAccent = '';
      if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        try {
          computedAccent = window
            .getComputedStyle(document.documentElement)
            .getPropertyValue('--theme-accent')
            .trim();
        } catch {
          computedAccent = '';
        }
      }
      const accentColor =
        computedAccent ||
        themeEntry?.accentColor ||
        (effectiveMode === 'dark' ? '#38bdf8' : '#0284c7');

      const cleanInitial = sanitizeUrlEditorInput(desc.initialUrl);
      const favKey = cleanInitial ? getFaviconCacheKey(cleanInitial) : '';
      const cachedFav = favKey ? getCachedFaviconEntryByKey(favKey) : undefined;
      const faviconDataUrl = isSafeFaviconDataUrl(cachedFav?.dataUrl)
        ? cachedFav!.dataUrl.trim()
        : undefined;

      return {
        sessionId: `url-edit-${Date.now()}-${seqRef.current++}`,
        mode: desc.mode,
        badgeLabel: desc.badgeLabel,
        title: desc.title,
        initialUrl: cleanInitial,
        placeholder: desc.placeholder,
        allowSearchQuery: desc.allowSearchQuery,
        primaryActionLabel: desc.primaryActionLabel,
        secondaryActionLabel: desc.secondaryActionLabel,
        liveTabUrl: desc.liveTabUrl,
        selectAllOnOpen: desc.selectAllOnOpen,
        themeMode: effectiveMode,
        isSoft,
        colorTheme,
        accentColor,
        faviconDataUrl
      };
    },
    [theme, colorTheme]
  );

  const sendMessageToRemoteTarget = useCallback(
    async <T = Record<string, unknown>>(
      tabId: number,
      isCommandTab: boolean,
      payload: Record<string, unknown>,
      timeoutMs = 260
    ): Promise<T | null> => {
      if (typeof chrome === 'undefined') return null;
      return new Promise<T | null>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, timeoutMs);

        try {
          const sendPromise = isCommandTab
            ? chrome.runtime?.sendMessage
              ? Promise.resolve(chrome.runtime.sendMessage({ ...payload, targetTabId: tabId }))
              : Promise.resolve(null)
            : chrome.tabs?.sendMessage
            ? Promise.resolve(chrome.tabs.sendMessage(tabId, payload))
            : Promise.resolve(null);

          sendPromise
            .then((res) => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve((res as T) ?? null);
              }
            })
            .catch(() => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(null);
              }
            });
        } catch {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        }
      });
    },
    []
  );

  const closeRemoteOverlay = useCallback(
    (session: RemoteOverlaySession | null) => {
      if (!session) return;
      submitHandlerBySessionRef.current.delete(session.sessionId);
      if (lastSyncedPayloadRef.current?.sessionId === session.sessionId) {
        lastSyncedPayloadRef.current = null;
      }
      setRemoteSession((prev) => (prev?.sessionId === session.sessionId ? null : prev));
      void sendMessageToRemoteTarget(session.tabId, session.isCommandTab, {
        type: 'ARCTIC_CLOSE_URL_EDITOR',
        sessionId: session.sessionId
      });
    },
    [sendMessageToRemoteTarget]
  );

  const tryOpenInCenterTab = useCallback(
    async (
      tab: chrome.tabs.Tab,
      request: UrlEditorRequest,
      initialDraft?: { value: string; selectionStart: number; selectionEnd: number },
      isStaleAttempt?: () => boolean
    ): Promise<boolean> => {
      if (typeof tab.id !== 'number' || tab.discarded) return false;
      const tabId = tab.id;
      const windowId = typeof tab.windowId === 'number' ? tab.windowId : undefined;
      const effectiveUrl = getEffectiveTabUrl(tab) || tab.url || '';

      const cleanDraft = initialDraft
        ? sanitizeUrlEditorDraft(
            initialDraft.value,
            initialDraft.selectionStart,
            initialDraft.selectionEnd
          )
        : null;

      const effectiveReq: UrlEditorRequest = cleanDraft
        ? { ...request, initialUrl: cleanDraft.value }
        : request;

      const commitOpenedSession = (isCommandTab: boolean, tabHasFocus: boolean): boolean => {
        if (isStaleAttempt?.()) {
          void sendMessageToRemoteTarget(tabId, isCommandTab, {
            type: 'ARCTIC_CLOSE_URL_EDITOR',
            sessionId: effectiveReq.sessionId
          });
          return false;
        }
        const val = effectiveReq.initialUrl;
        const start = cleanDraft
          ? cleanDraft.selectionStart
          : effectiveReq.selectAllOnOpen
          ? 0
          : val.length;
        const end = cleanDraft ? cleanDraft.selectionEnd : val.length;
        lastSyncedPayloadRef.current = null;
        setRemoteSession({
          sessionId: effectiveReq.sessionId,
          tabId,
          windowId,
          isCommandTab,
          request: effectiveReq,
          proxyActive: !tabHasFocus,
          value: val,
          selectionStart: start,
          selectionEnd: end
        });
        return true;
      };

      // Case 1: Active tab is Arctic's own command.html page
      if (isArcticCommandTab(tab)) {
        const res = await sendMessageToRemoteTarget<{ ok?: boolean; tabHasFocus?: boolean }>(
          tabId,
          true,
          { type: 'ARCTIC_OPEN_URL_EDITOR', request: effectiveReq }
        );
        if (res?.ok) {
          return commitOpenedSession(true, Boolean(res.tabHasFocus));
        }
        return false;
      }

      // Case 2: Active tab is an injectable web or local file page with granted host permissions
      const canInjectWeb = isInjectableWebUrl(effectiveUrl) && (await hasPageScriptingPermission());
      if (isStaleAttempt?.()) return false;
      const canInjectFile =
        !canInjectWeb && isFileUrl(effectiveUrl) && (await hasFileScriptingPermission());
      if (isStaleAttempt?.()) return false;

      if (!canInjectWeb && !canInjectFile) {
        return false;
      }

      if (!chrome.scripting?.executeScript) {
        return false;
      }

      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['urlEditorOverlay.js']
        });
      } catch {
        return false;
      }

      if (isStaleAttempt?.()) return false;

      const res = await sendMessageToRemoteTarget<{ ok?: boolean; tabHasFocus?: boolean }>(
        tabId,
        false,
        { type: 'ARCTIC_OPEN_URL_EDITOR', request: effectiveReq }
      );
      if (!res?.ok) {
        return false;
      }

      return commitOpenedSession(false, Boolean(res.tabHasFocus));
    },
    [sendMessageToRemoteTarget]
  );

  const openUrlEditor = useCallback(
    async (desc: OpenUrlEditorDescriptor) => {
      const attemptId = ++openAttemptSeqRef.current;
      const isStale = () => openAttemptSeqRef.current !== attemptId;

      // Clean up any existing session before opening a new one
      if (remoteSessionRef.current) {
        closeRemoteOverlay(remoteSessionRef.current);
      }
      if (sidebarRequestRef.current) {
        submitHandlerBySessionRef.current.delete(sidebarRequestRef.current.sessionId);
        setSidebarRequest(null);
      }

      const request = buildRequest(desc);
      submitHandlerBySessionRef.current.set(request.sessionId, desc.onSubmit);

      let activeTab: chrome.tabs.Tab | undefined;
      if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
        try {
          const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
          activeTab = tabs[0];
        } catch {
          activeTab = undefined;
        }
      }

      if (isStale()) {
        submitHandlerBySessionRef.current.delete(request.sessionId);
        return;
      }

      if (activeTab) {
        const openedCenter = await tryOpenInCenterTab(activeTab, request, undefined, isStale);
        if (isStale()) {
          submitHandlerBySessionRef.current.delete(request.sessionId);
          return;
        }
        if (openedCenter) {
          setCanPromoteToCenterScreen(false);
          return;
        }
      }

      const activeUrl = getEffectiveTabUrl(activeTab) || activeTab?.url || '';
      const promotable = Boolean(
        activeTab &&
          !activeTab.discarded &&
          isInjectableWebUrl(activeUrl) &&
          typeof chrome !== 'undefined' &&
          chrome.permissions?.request
      );
      setCanPromoteToCenterScreen(promotable);
      setSidebarRequest(request);
    },
    [buildRequest, closeRemoteOverlay, tryOpenInCenterTab]
  );

  /**
   * Synchronously requests host permissions on direct button click gesture and
   * promotes the current sidebar draft into the center-screen overlay.
   */
  const promoteSidebarToCenterScreen = useCallback(
    (draft: { value: string; selectionStart: number; selectionEnd: number }) => {
      const currentReq = sidebarRequestRef.current;
      if (!currentReq || typeof chrome === 'undefined' || !chrome.permissions?.request) return;
      const expectedAttemptId = openAttemptSeqRef.current;
      const isStale = () =>
        openAttemptSeqRef.current !== expectedAttemptId ||
        sidebarRequestRef.current?.sessionId !== currentReq.sessionId;

      // IMPORTANT: chrome.permissions.request must be called synchronously on user click with no prior await
      Promise.resolve(chrome.permissions.request({ origins: PAGE_SCRIPTING_ORIGINS }))
        .then(async (granted) => {
          if (!granted || isStale()) return;
          const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
          if (isStale()) return;
          const activeTab = tabs[0];
          if (!activeTab) return;
          const opened = await tryOpenInCenterTab(activeTab, currentReq, draft, isStale);
          if (opened && !isStale()) {
            setSidebarRequest(null);
            setCanPromoteToCenterScreen(false);
          }
        })
        .catch(() => {});
    },
    [tryOpenInCenterTab]
  );

  // Focus the hidden Side Panel proxy textarea whenever a remote session is active with proxyActive=true
  useEffect(() => {
    if (!remoteSession || !remoteSession.proxyActive) return;
    const ta = proxyTextareaRef.current;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    try {
      ta.setSelectionRange(remoteSession.selectionStart, remoteSession.selectionEnd);
    } catch {
      // ignore
    }
    lastSyncedPayloadRef.current = {
      sessionId: remoteSession.sessionId,
      value: remoteSession.value,
      selectionStart: remoteSession.selectionStart,
      selectionEnd: remoteSession.selectionEnd
    };
    const payload: UrlEditorSyncPayload = {
      sessionId: remoteSession.sessionId,
      value: remoteSession.value,
      selectionStart: remoteSession.selectionStart,
      selectionEnd: remoteSession.selectionEnd,
      proxyActive: true
    };
    void sendMessageToRemoteTarget(remoteSession.tabId, remoteSession.isCommandTab, {
      type: 'ARCTIC_SYNC_URL_EDITOR',
      payload
    });
  }, [remoteSession?.sessionId, remoteSession?.proxyActive, sendMessageToRemoteTarget]);

  // Close any open remote center overlay if the Side Panel unmounts so no orphaned dialog remains on the page
  useEffect(() => {
    return () => {
      openAttemptSeqRef.current += 1;
      const activeRemote = remoteSessionRef.current;
      if (activeRemote) {
        void sendMessageToRemoteTarget(activeRemote.tabId, activeRemote.isCommandTab, {
          type: 'ARCTIC_CLOSE_URL_EDITOR',
          sessionId: activeRemote.sessionId
        });
      }
      submitHandlerBySessionRef.current.clear();
    };
  }, [sendMessageToRemoteTarget]);

  // Listen for runtime events from urlEditorOverlay.ts or command.html
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;

    const handleMessage = (rawMsg: unknown) => {
      const msg = rawMsg as UrlEditorEventMessage | undefined;
      if (!msg || msg.type !== 'ARCTIC_URL_EDITOR_EVENT') return;

      const currentRemote = remoteSessionRef.current;
      if (!currentRemote || msg.sessionId !== currentRemote.sessionId) return;

      if (msg.event === 'overlayFocused') {
        setRemoteSession((prev) =>
          prev && prev.sessionId === msg.sessionId
            ? {
                ...prev,
                proxyActive: false,
                value: msg.value,
                selectionStart: msg.selectionStart,
                selectionEnd: msg.selectionEnd
              }
            : prev
        );
        return;
      }

      if (msg.event === 'cancelled') {
        submitHandlerBySessionRef.current.delete(msg.sessionId);
        setRemoteSession((prev) => (prev?.sessionId === msg.sessionId ? null : prev));
        return;
      }

      if (msg.event === 'submitted') {
        const handler = submitHandlerBySessionRef.current.get(msg.sessionId);
        submitHandlerBySessionRef.current.delete(msg.sessionId);
        setRemoteSession((prev) => (prev?.sessionId === msg.sessionId ? null : prev));
        if (handler) {
          void Promise.resolve(handler(msg.action, msg.value)).catch(() => {});
        }
      }
    };

    chrome.runtime.onMessage.addListener(handleMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleMessage);
    };
  }, []);

  // Tear down remote session if the user switches tabs in the SAME window, closes the tab, or reloads/discards the tab
  useEffect(() => {
    if (!remoteSession || typeof chrome === 'undefined') return;

    const clearDeadSession = () => {
      submitHandlerBySessionRef.current.delete(remoteSession.sessionId);
      if (lastSyncedPayloadRef.current?.sessionId === remoteSession.sessionId) {
        lastSyncedPayloadRef.current = null;
      }
      setRemoteSession((prev) => (prev?.sessionId === remoteSession.sessionId ? null : prev));
    };

    const handleActivated = (activeInfo: chrome.tabs.TabActiveInfo) => {
      if (
        typeof remoteSession.windowId === 'number' &&
        activeInfo.windowId !== remoteSession.windowId
      ) {
        return;
      }
      if (activeInfo.tabId !== remoteSession.tabId) {
        closeRemoteOverlay(remoteSession);
      }
    };
    const handleRemoved = (tabId: number) => {
      if (tabId === remoteSession.tabId) {
        clearDeadSession();
      }
    };
    const handleUpdated = (
      tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo
    ) => {
      if (
        tabId === remoteSession.tabId &&
        (changeInfo.status === 'loading' || changeInfo.discarded === true)
      ) {
        clearDeadSession();
      }
    };
    const handleReplaced = (_addedTabId: number, removedTabId: number) => {
      if (removedTabId === remoteSession.tabId) {
        clearDeadSession();
      }
    };

    chrome.tabs?.onActivated?.addListener(handleActivated);
    chrome.tabs?.onRemoved?.addListener(handleRemoved);
    chrome.tabs?.onUpdated?.addListener(handleUpdated);
    chrome.tabs?.onReplaced?.addListener(handleReplaced);
    return () => {
      chrome.tabs?.onActivated?.removeListener(handleActivated);
      chrome.tabs?.onRemoved?.removeListener(handleRemoved);
      chrome.tabs?.onUpdated?.removeListener(handleUpdated);
      chrome.tabs?.onReplaced?.removeListener(handleReplaced);
    };
  }, [remoteSession, closeRemoteOverlay]);

  const handleSidebarSubmit = useCallback(
    (action: UrlEditorSubmitAction, resolvedValue: string) => {
      openAttemptSeqRef.current += 1;
      const current = sidebarRequestRef.current;
      if (!current) return;
      const handler = submitHandlerBySessionRef.current.get(current.sessionId);
      submitHandlerBySessionRef.current.delete(current.sessionId);
      setSidebarRequest(null);
      if (handler) {
        void Promise.resolve(handler(action, resolvedValue)).catch(() => {});
      }
    },
    []
  );

  const handleSidebarCancel = useCallback(() => {
    openAttemptSeqRef.current += 1;
    const current = sidebarRequestRef.current;
    if (current) {
      submitHandlerBySessionRef.current.delete(current.sessionId);
    }
    setSidebarRequest(null);
  }, []);

  const syncProxyToRemote = useCallback(
    (nextValue: string, selStart: number, selEnd: number) => {
      const current = remoteSessionRef.current;
      if (!current || !current.proxyActive) return;
      const draft = sanitizeUrlEditorDraft(nextValue, selStart, selEnd);
      const last = lastSyncedPayloadRef.current;
      if (
        last &&
        last.sessionId === current.sessionId &&
        last.value === draft.value &&
        last.selectionStart === draft.selectionStart &&
        last.selectionEnd === draft.selectionEnd
      ) {
        return;
      }
      lastSyncedPayloadRef.current = {
        sessionId: current.sessionId,
        value: draft.value,
        selectionStart: draft.selectionStart,
        selectionEnd: draft.selectionEnd
      };
      setRemoteSession((prev) =>
        prev && prev.sessionId === current.sessionId
          ? {
              ...prev,
              value: draft.value,
              selectionStart: draft.selectionStart,
              selectionEnd: draft.selectionEnd
            }
          : prev
      );
      const payload: UrlEditorSyncPayload = {
        sessionId: current.sessionId,
        value: draft.value,
        selectionStart: draft.selectionStart,
        selectionEnd: draft.selectionEnd,
        proxyActive: true
      };
      void sendMessageToRemoteTarget(current.tabId, current.isCommandTab, {
        type: 'ARCTIC_SYNC_URL_EDITOR',
        payload
      });
    },
    [sendMessageToRemoteTarget]
  );

  const submitFromProxy = useCallback(
    async (session: RemoteOverlaySession, action: UrlEditorSubmitAction) => {
      const res = await sendMessageToRemoteTarget<{
        ok?: boolean;
        submitted?: boolean;
      }>(session.tabId, session.isCommandTab, {
        type: 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY',
        sessionId: session.sessionId,
        action,
        value: session.value
      });

      if (res?.ok) {
        return;
      }

      // Remote overlay became unreachable (e.g. tab navigated/unloaded); handle locally so user isn't trapped
      if (remoteSessionRef.current?.sessionId !== session.sessionId) {
        return;
      }
      const resolved = resolveUrlEditorSubmission(session.value, session.request.allowSearchQuery);
      if (resolved.ok) {
        const handler = submitHandlerBySessionRef.current.get(session.sessionId);
        submitHandlerBySessionRef.current.delete(session.sessionId);
        if (lastSyncedPayloadRef.current?.sessionId === session.sessionId) {
          lastSyncedPayloadRef.current = null;
        }
        setRemoteSession((prev) => (prev?.sessionId === session.sessionId ? null : prev));
        if (handler) {
          void Promise.resolve(handler(action, resolved.value)).catch(() => {});
        }
      } else {
        if (lastSyncedPayloadRef.current?.sessionId === session.sessionId) {
          lastSyncedPayloadRef.current = null;
        }
        setRemoteSession((prev) => (prev?.sessionId === session.sessionId ? null : prev));
        setCanPromoteToCenterScreen(false);
        setSidebarRequest({
          ...session.request,
          initialUrl: session.value,
          selectAllOnOpen: false
        });
      }
    },
    [sendMessageToRemoteTarget]
  );

  const renderFocusProxy = (): React.ReactNode => {
    if (!remoteSession || !remoteSession.proxyActive) return null;
    return (
      <textarea
        ref={proxyTextareaRef}
        data-testid="url-editor-focus-proxy"
        aria-label="Center URL editor keyboard bridge"
        value={remoteSession.value}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          const el = e.target;
          syncProxyToRemote(
            el.value,
            el.selectionStart ?? el.value.length,
            el.selectionEnd ?? el.value.length
          );
        }}
        onSelect={(e) => {
          const el = e.currentTarget;
          syncProxyToRemote(
            el.value,
            el.selectionStart ?? el.value.length,
            el.selectionEnd ?? el.value.length
          );
        }}
        onKeyDown={(e) => {
          const current = remoteSessionRef.current;
          if (!current) return;

          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            closeRemoteOverlay(current);
            return;
          }

          if (
            e.key === 'Enter' &&
            (e.metaKey || e.ctrlKey) &&
            current.request.secondaryActionLabel
          ) {
            e.preventDefault();
            e.stopPropagation();
            void submitFromProxy(current, 'secondary');
            return;
          }

          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              return;
            }
            void submitFromProxy(current, 'primary');
          }
        }}
        className="sr-only"
      />
    );
  };

  return {
    isUrlEditorOpen,
    sidebarRequest,
    canPromoteToCenterScreen,
    openUrlEditor,
    promoteSidebarToCenterScreen,
    handleSidebarSubmit,
    handleSidebarCancel,
    renderFocusProxy
  };
}
