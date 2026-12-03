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
      const faviconDataUrl =
        cachedFav?.dataUrl && cachedFav.dataUrl.startsWith('data:image/')
          ? cachedFav.dataUrl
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
      initialDraft?: { value: string; selectionStart: number; selectionEnd: number }
    ): Promise<boolean> => {
      if (typeof tab.id !== 'number' || tab.discarded) return false;
      const tabId = tab.id;
      const effectiveUrl = getEffectiveTabUrl(tab) || tab.url || '';

      const effectiveReq: UrlEditorRequest = initialDraft
        ? { ...request, initialUrl: sanitizeUrlEditorInput(initialDraft.value) }
        : request;

      // Case 1: Active tab is Arctic's own command.html page
      if (isArcticCommandTab(tab)) {
        const res = await sendMessageToRemoteTarget<{ ok?: boolean; tabHasFocus?: boolean }>(
          tabId,
          true,
          { type: 'ARCTIC_OPEN_URL_EDITOR', request: effectiveReq }
        );
        if (res?.ok) {
          const val = effectiveReq.initialUrl;
          const start = initialDraft
            ? initialDraft.selectionStart
            : effectiveReq.selectAllOnOpen
            ? 0
            : val.length;
          const end = initialDraft ? initialDraft.selectionEnd : val.length;
          setRemoteSession({
            sessionId: effectiveReq.sessionId,
            tabId,
            isCommandTab: true,
            request: effectiveReq,
            proxyActive: !res.tabHasFocus,
            value: val,
            selectionStart: start,
            selectionEnd: end
          });
          return true;
        }
        return false;
      }

      // Case 2: Active tab is an injectable web or local file page with granted host permissions
      const canInjectWeb = isInjectableWebUrl(effectiveUrl) && (await hasPageScriptingPermission());
      const canInjectFile =
        !canInjectWeb && isFileUrl(effectiveUrl) && (await hasFileScriptingPermission());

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

      const res = await sendMessageToRemoteTarget<{ ok?: boolean; tabHasFocus?: boolean }>(
        tabId,
        false,
        { type: 'ARCTIC_OPEN_URL_EDITOR', request: effectiveReq }
      );
      if (!res?.ok) {
        return false;
      }

      const val = effectiveReq.initialUrl;
      const start = initialDraft
        ? initialDraft.selectionStart
        : effectiveReq.selectAllOnOpen
        ? 0
        : val.length;
      const end = initialDraft ? initialDraft.selectionEnd : val.length;

      setRemoteSession({
        sessionId: effectiveReq.sessionId,
        tabId,
        isCommandTab: false,
        request: effectiveReq,
        proxyActive: !res.tabHasFocus,
        value: val,
        selectionStart: start,
        selectionEnd: end
      });
      return true;
    },
    [sendMessageToRemoteTarget]
  );

  const openUrlEditor = useCallback(
    async (desc: OpenUrlEditorDescriptor) => {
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

      if (activeTab) {
        const openedCenter = await tryOpenInCenterTab(activeTab, request);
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

      // IMPORTANT: chrome.permissions.request must be called synchronously on user click with no prior await
      Promise.resolve(chrome.permissions.request({ origins: PAGE_SCRIPTING_ORIGINS }))
        .then(async (granted) => {
          if (!granted) return;
          const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
          const activeTab = tabs[0];
          if (!activeTab) return;
          const opened = await tryOpenInCenterTab(activeTab, currentReq, draft);
          if (opened) {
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

  // Tear down remote session if the user switches to a different tab or closes the tab
  useEffect(() => {
    if (!remoteSession || typeof chrome === 'undefined') return;

    const handleActivated = (activeInfo: chrome.tabs.TabActiveInfo) => {
      if (activeInfo.tabId !== remoteSession.tabId) {
        closeRemoteOverlay(remoteSession);
      }
    };
    const handleRemoved = (tabId: number) => {
      if (tabId === remoteSession.tabId) {
        submitHandlerBySessionRef.current.delete(remoteSession.sessionId);
        setRemoteSession((prev) => (prev?.sessionId === remoteSession.sessionId ? null : prev));
      }
    };

    chrome.tabs?.onActivated?.addListener(handleActivated);
    chrome.tabs?.onRemoved?.addListener(handleRemoved);
    return () => {
      chrome.tabs?.onActivated?.removeListener(handleActivated);
      chrome.tabs?.onRemoved?.removeListener(handleRemoved);
    };
  }, [remoteSession, closeRemoteOverlay]);

  const handleSidebarSubmit = useCallback(
    (action: UrlEditorSubmitAction, resolvedValue: string) => {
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
      const clean = sanitizeUrlEditorInput(nextValue);
      setRemoteSession((prev) =>
        prev && prev.sessionId === current.sessionId
          ? {
              ...prev,
              value: clean,
              selectionStart: selStart,
              selectionEnd: selEnd
            }
          : prev
      );
      const payload: UrlEditorSyncPayload = {
        sessionId: current.sessionId,
        value: clean,
        selectionStart: selStart,
        selectionEnd: selEnd,
        proxyActive: true
      };
      void sendMessageToRemoteTarget(current.tabId, current.isCommandTab, {
        type: 'ARCTIC_SYNC_URL_EDITOR',
        payload
      });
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
            void sendMessageToRemoteTarget(current.tabId, current.isCommandTab, {
              type: 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY',
              sessionId: current.sessionId,
              action: 'secondary',
              value: current.value
            });
            return;
          }

          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              return;
            }
            void sendMessageToRemoteTarget(current.tabId, current.isCommandTab, {
              type: 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY',
              sessionId: current.sessionId,
              action: 'primary',
              value: current.value
            });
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
