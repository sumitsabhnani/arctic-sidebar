import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Lock,
  Maximize2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  X
} from 'lucide-react';
import {
  getContrastingAccentFg,
  inspectUrlForEditor,
  isSafeFaviconDataUrl,
  rebuildUrlWithQueryParams,
  resolveUrlEditorSubmission,
  sanitizeUrlEditorDraft,
  sanitizeUrlEditorInput,
  type UrlEditorRequest,
  type UrlEditorSubmitAction,
  type UrlEditorSyncPayload,
  type UrlQueryParamEntry
} from '../utils/urlEditor';

export interface UrlEditorModalProps {
  request: UrlEditorRequest | null;
  variant?: 'sidebar' | 'center';
  canPromoteToCenterScreen?: boolean;
  onPromoteToCenterScreen?: (draft: {
    value: string;
    selectionStart: number;
    selectionEnd: number;
  }) => void;
  proxySync?: UrlEditorSyncPayload | null;
  onOverlayTookFocus?: (draft: {
    value: string;
    selectionStart: number;
    selectionEnd: number;
  }) => void;
  externalError?: string;
  onSubmit: (action: UrlEditorSubmitAction, resolvedValue: string) => void;
  onCancel: () => void;
}

export const UrlEditorModal: React.FC<UrlEditorModalProps> = ({
  request,
  variant = 'sidebar',
  canPromoteToCenterScreen = false,
  onPromoteToCenterScreen,
  proxySync = null,
  onOverlayTookFocus,
  externalError,
  onSubmit,
  onCancel
}) => {
  const titleId = useId();
  const textareaId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const closingInternallyRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const nextParamSeqRef = useRef(1);

  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [isCopied, setIsCopied] = useState(false);
  const [isParamsOpen, setIsParamsOpen] = useState(false);
  const [editableParams, setEditableParams] = useState<UrlQueryParamEntry[]>([]);
  const [faviconFailed, setFaviconFailed] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      if (focusHandoffTimerRef.current) {
        clearTimeout(focusHandoffTimerRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    pendingSelectionRef.current = null;
    const ta = textareaRef.current;
    if (!ta) return;
    try {
      ta.setSelectionRange(pending.start, pending.end);
    } catch {
      // ignore
    }
  }, [value]);

  // Initialize state & open native <dialog> modal when request changes
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!request) {
      if (dialog && dialog.open) {
        closingInternallyRef.current = true;
        dialog.close();
        closingInternallyRef.current = false;
      }
      return;
    }

    const cleanInitial = sanitizeUrlEditorInput(request.initialUrl);
    setValue(cleanInitial);
    setError('');
    setIsCopied(false);
    setIsParamsOpen(false);
    setFaviconFailed(false);
    const inspected = inspectUrlForEditor(cleanInitial);
    setEditableParams(inspected.params);

    if (dialog && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
    }

    const textarea = textareaRef.current;
    if (textarea) {
      const start = request.selectAllOnOpen ? 0 : cleanInitial.length;
      const end = cleanInitial.length;
      textarea.focus({ preventScroll: true });
      try {
        textarea.setSelectionRange(start, end);
      } catch {
        // ignore selection range errors in non-standard inputs
      }
    }
  }, [request]);

  // Sync live input from Side Panel focus proxy when rendered as center modal in command.html
  useEffect(() => {
    if (!proxySync || !request || proxySync.sessionId !== request.sessionId) return;
    if (typeof document !== 'undefined' && document.hasFocus() && !proxySync.proxyActive) return;
    const clean = sanitizeUrlEditorInput(proxySync.value);
    setValue(clean);
    setError('');
    setEditableParams(inspectUrlForEditor(clean).params);
  }, [proxySync, request]);

  useEffect(() => {
    if (externalError !== undefined) {
      setError(externalError);
    }
  }, [externalError]);

  // Native <dialog> close & light-dismiss fallback for browsers without `closedBy`
  useEffect(() => {
    const dialog = dialogRef.current;
    const form = formRef.current;
    if (!dialog || !request) return;

    const handleDialogClose = () => {
      dialog.returnValue = '';
      if (closingInternallyRef.current) return;
      onCancel();
    };

    const handleFallbackEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        if (dialog.open && !('closedBy' in HTMLDialogElement.prototype)) {
          e.preventDefault();
          e.stopPropagation();
          dialog.close();
        }
      }
    };

    dialog.addEventListener('close', handleDialogClose);
    dialog.addEventListener('keydown', handleFallbackEscape);

    let cleanupBackdropFallback: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype) && form) {
      const isOutsideForm = (ev: MouseEvent) => {
        const r = form.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return ev.target === dialog;
        return (
          ev.clientX < r.left ||
          ev.clientX > r.right ||
          ev.clientY < r.top ||
          ev.clientY > r.bottom
        );
      };
      let pressedOutside = false;
      const onPointerDown = (ev: PointerEvent) => {
        pressedOutside = isOutsideForm(ev);
      };
      const onPointerUp = (ev: PointerEvent) => {
        if (pressedOutside && isOutsideForm(ev)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupBackdropFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleDialogClose);
      dialog.removeEventListener('keydown', handleFallbackEscape);
      cleanupBackdropFallback?.();
    };
  }, [request, onCancel]);

  const inspected = useMemo(() => inspectUrlForEditor(value), [value]);
  const initialHost = useMemo(
    () => (request ? inspectUrlForEditor(request.initialUrl).host : ''),
    [request]
  );

  if (!request) {
    return null;
  }

  const showMirror = Boolean(
    variant === 'center' &&
      proxySync &&
      proxySync.sessionId === request.sessionId &&
      proxySync.proxyActive &&
      (typeof document === 'undefined' || !document.hasFocus())
  );

  const safeFaviconUrl = isSafeFaviconDataUrl(request.faviconDataUrl)
    ? request.faviconDataUrl.trim()
    : '';

  const canShowFavicon = Boolean(
    safeFaviconUrl &&
      !faviconFailed &&
      inspected.host &&
      inspected.host === initialHost
  );

  const primaryFg = getContrastingAccentFg(request.accentColor);

  const handleCloseClick = () => {
    const dialog = dialogRef.current;
    if (dialog && dialog.open) {
      dialog.close();
    } else {
      onCancel();
    }
  };

  const handleAttemptSubmit = (action: UrlEditorSubmitAction) => {
    const res = resolveUrlEditorSubmission(value, request.allowSearchQuery);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    closingInternallyRef.current = true;
    dialogRef.current?.close();
    closingInternallyRef.current = false;
    onSubmit(action, res.value);
  };

  const handleValueChange = (
    rawNext: string,
    selectionStart?: number | null,
    selectionEnd?: number | null
  ) => {
    const draft = sanitizeUrlEditorDraft(rawNext, selectionStart, selectionEnd);
    if (draft.value !== rawNext) {
      pendingSelectionRef.current = {
        start: draft.selectionStart,
        end: draft.selectionEnd
      };
    }
    setValue(draft.value);
    setError('');
    setEditableParams(inspectUrlForEditor(draft.value).params);
  };

  const handleParamKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && request.secondaryActionLabel) {
      e.preventDefault();
      handleAttemptSubmit('secondary');
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      handleAttemptSubmit('primary');
    }
  };

  const handleParamUpdate = (idx: number, field: 'key' | 'value', nextVal: string) => {
    const updated = editableParams.map((item, i) =>
      i === idx ? { ...item, [field]: sanitizeUrlEditorInput(nextVal) } : item
    );
    setEditableParams(updated);
    const rebuilt = rebuildUrlWithQueryParams(value, updated);
    setValue(rebuilt);
    setError('');
  };

  const handleParamRemove = (idx: number) => {
    const updated = editableParams.filter((_, i) => i !== idx);
    setEditableParams(updated);
    const rebuilt = rebuildUrlWithQueryParams(value, updated);
    setValue(rebuilt);
    setError('');
  };

  const handleParamAdd = () => {
    setEditableParams((prev) => [
      ...prev,
      { id: `qp-new-${nextParamSeqRef.current++}`, key: '', value: '' }
    ]);
  };

  const handleCopy = () => {
    const trimmed = sanitizeUrlEditorInput(value).trim();
    if (!trimmed) return;
    try {
      Promise.resolve(navigator.clipboard?.writeText?.(trimmed)).catch(() => {});
    } catch {
      // ignore clipboard errors
    }
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setIsCopied(true);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setIsCopied(false);
    }, 1500);
  };

  const isMac =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

  const isCenter = variant === 'center';
  const dialogSizeClass = isCenter
    ? 'w-[min(640px,calc(100vw-40px))] max-w-[640px] mt-[min(15vh,120px)] mx-auto mb-auto'
    : 'w-[calc(100vw-20px)] max-w-[440px] mt-12 mx-auto mb-auto';

  const mirrorStart = proxySync
    ? Math.max(0, Math.min(value.length, proxySync.selectionStart))
    : value.length;
  const mirrorEnd = proxySync
    ? Math.max(mirrorStart, Math.min(value.length, proxySync.selectionEnd))
    : value.length;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      aria-labelledby={titleId}
      data-testid="arctic-url-editor-dialog"
      className={`arctic-url-dialog ${dialogSizeClass}`}
    >
      <form
        ref={formRef}
        noValidate
        onPointerDown={() => {
          if (isCenter && onOverlayTookFocus && proxySync?.proxyActive) {
            try {
              window.focus();
            } catch {
              // ignore
            }
            if (focusHandoffTimerRef.current) {
              clearTimeout(focusHandoffTimerRef.current);
            }
            focusHandoffTimerRef.current = setTimeout(() => {
              focusHandoffTimerRef.current = null;
              if (typeof document !== 'undefined' && document.hasFocus()) {
                const ta = textareaRef.current;
                const currentVal = ta ? sanitizeUrlEditorInput(ta.value) : value;
                onOverlayTookFocus({
                  value: currentVal,
                  selectionStart: ta?.selectionStart ?? currentVal.length,
                  selectionEnd: ta?.selectionEnd ?? currentVal.length
                });
              }
            }, 0);
          }
        }}
        onFocusCapture={() => {
          if (
            isCenter &&
            onOverlayTookFocus &&
            proxySync?.proxyActive &&
            typeof document !== 'undefined' &&
            document.hasFocus()
          ) {
            const ta = textareaRef.current;
            const currentVal = ta ? sanitizeUrlEditorInput(ta.value) : value;
            onOverlayTookFocus({
              value: currentVal,
              selectionStart: ta?.selectionStart ?? currentVal.length,
              selectionEnd: ta?.selectionEnd ?? currentVal.length
            });
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          handleAttemptSubmit('primary');
        }}
        style={{
          backgroundColor: 'var(--theme-menu-bg, rgba(255, 255, 255, 0.97))',
          borderColor: 'var(--theme-border-subtle)'
        }}
        className="flex flex-col rounded-2xl border backdrop-blur-2xl text-zinc-900 dark:text-zinc-100 shadow-[0_20px_52px_-12px_rgba(15,23,42,0.22),0_4px_16px_-2px_rgba(15,23,42,0.08)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.62)] overflow-hidden animate-in fade-in zoom-in-95 duration-100 select-none"
      >
        {/* Clean Context Header */}
        <div className="flex items-center justify-between gap-2 pl-3.5 pr-2.5 pt-2.5 pb-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="flex-shrink-0 inline-flex items-center justify-center w-4 h-4 text-zinc-400 dark:text-zinc-500">
              {canShowFavicon ? (
                <img
                  src={safeFaviconUrl}
                  alt=""
                  onError={() => setFaviconFailed(true)}
                  className="w-3.5 h-3.5 object-contain rounded-[3px]"
                />
              ) : inspected.isInternal ? (
                <Sparkles className="w-3.5 h-3.5 theme-accent-text" />
              ) : inspected.isSecure ? (
                <Lock className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
              ) : (
                <Globe className="w-3.5 h-3.5" />
              )}
            </span>

            {request.mode !== 'addressBar' && (
              <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-black/[0.05] dark:bg-white/[0.07] theme-accent-text flex-shrink-0">
                {request.badgeLabel}
              </span>
            )}

            <h1
              id={titleId}
              className="text-[12.5px] font-medium text-zinc-800 dark:text-zinc-200 truncate"
            >
              {request.title}
            </h1>
          </div>

          <div className="flex items-center gap-0.5 flex-shrink-0">
            {inspected.canEditParams && (editableParams.length > 0 || isParamsOpen) && (
              <button
                type="button"
                onClick={() => setIsParamsOpen((prev) => !prev)}
                aria-expanded={isParamsOpen}
                title="Inspect or edit URL query parameters"
                className={`inline-flex items-center gap-1 h-6.5 px-2 rounded-lg text-[11.5px] font-medium transition-colors ${
                  isParamsOpen
                    ? 'theme-accent-text bg-black/[0.06] dark:bg-white/[0.09]'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>
                  {editableParams.length > 0
                    ? `Params (${editableParams.length})`
                    : 'Params'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopy}
              title="Copy URL"
              className={`inline-flex items-center gap-1 h-6.5 px-2 rounded-lg text-[11.5px] font-medium transition-colors ${
                isCopied
                  ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
              }`}
            >
              {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{isCopied ? 'Copied' : 'Copy'}</span>
            </button>

            {!isCenter && canPromoteToCenterScreen && onPromoteToCenterScreen && (
              <button
                type="button"
                title="Open in center of screen"
                aria-label="Open in center of screen"
                onClick={() => {
                  const ta = textareaRef.current;
                  onPromoteToCenterScreen({
                    value,
                    selectionStart: ta?.selectionStart ?? value.length,
                    selectionEnd: ta?.selectionEnd ?? value.length
                  });
                }}
                className="inline-flex items-center justify-center w-6.5 h-6.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            )}

            <span
              aria-hidden="true"
              className="w-px h-3.5 mx-0.5 bg-black/10 dark:bg-white/10"
            />

            <button
              type="button"
              aria-label="Close URL editor"
              title="Close (Esc)"
              onClick={handleCloseClick}
              className="inline-flex items-center justify-center w-6.5 h-6.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* URL Input Well */}
        <div className="flex flex-col px-3 pb-2.5 gap-2">
          <label htmlFor={textareaId} className="sr-only">
            URL
          </label>

          <div
            className={`relative rounded-xl border bg-white/80 dark:bg-black/25 transition-all ${
              showMirror
                ? 'border-[var(--theme-accent)]/60 ring-3 ring-[var(--theme-accent)]/12'
                : 'border-black/10 dark:border-white/12 focus-within:border-[var(--theme-accent)]/60 focus-within:ring-3 focus-within:ring-[var(--theme-accent)]/12'
            }`}
          >
            <textarea
              ref={textareaRef}
              id={textareaId}
              rows={1}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              autoFocus
              value={value}
              placeholder={request.placeholder}
              aria-invalid={error ? 'true' : undefined}
              onChange={(e) =>
                handleValueChange(e.target.value, e.target.selectionStart, e.target.selectionEnd)
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && request.secondaryActionLabel) {
                  e.preventDefault();
                  handleAttemptSubmit('secondary');
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (e.nativeEvent.isComposing || e.keyCode === 229) {
                    return;
                  }
                  formRef.current?.requestSubmit();
                }
              }}
              className={`arctic-url-textarea block px-3 py-2.5 bg-transparent font-mono ${
                isCenter ? 'text-[13.5px]' : 'text-xs'
              } leading-[1.55] tracking-[-0.01em] placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none select-text ${
                showMirror
                  ? 'is-mirrored text-transparent caret-transparent'
                  : 'text-zinc-900 dark:text-zinc-100'
              }`}
            />

            {showMirror && (
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 px-3 py-2.5 font-mono ${
                  isCenter ? 'text-[13.5px]' : 'text-xs'
                } leading-[1.55] tracking-[-0.01em] text-zinc-900 dark:text-zinc-100 break-all whitespace-pre-wrap overflow-hidden`}
              >
                {!value ? (
                  <>
                    <span className="arctic-proxy-caret" />
                    <span className="text-zinc-400 dark:text-zinc-500">{request.placeholder}</span>
                  </>
                ) : (
                  <>
                    {mirrorStart > 0 ? value.slice(0, mirrorStart) : null}
                    {mirrorEnd > mirrorStart ? (
                      <mark className="rounded-[3px] py-[1px] bg-sky-500/20 dark:bg-sky-400/25 text-inherit">
                        {value.slice(mirrorStart, mirrorEnd)}
                      </mark>
                    ) : (
                      <span className="arctic-proxy-caret" />
                    )}
                    {mirrorEnd < value.length ? value.slice(mirrorEnd) : null}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Live tab URL helper banner when bound tab has a different URL */}
          {request.liveTabUrl &&
            sanitizeUrlEditorInput(request.liveTabUrl).trim() !== value.trim() && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 text-[11px] text-zinc-500 dark:text-zinc-400">
              <span className="truncate min-w-0 flex-1" title={request.liveTabUrl}>
                Current tab: {request.liveTabUrl}
              </span>
              <button
                type="button"
                onClick={() => {
                  handleValueChange(request.liveTabUrl || '');
                  textareaRef.current?.focus();
                }}
                className="flex-shrink-0 px-2 py-0.5 rounded-md bg-white/90 dark:bg-zinc-800 border border-black/10 dark:border-white/10 font-semibold theme-accent-text hover:opacity-90 transition-opacity"
              >
                Use Current URL
              </button>
            </div>
          )}

          {/* Structured Query Parameters Inspector / Editor */}
          {inspected.canEditParams && isParamsOpen && (
            <div className="flex flex-col gap-1.5 p-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10">
              <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto pr-0.5">
                {editableParams.length === 0 ? (
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    No query parameters.
                  </span>
                ) : (
                  editableParams.map((param, idx) => (
                    <div key={param.id} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={param.key}
                        placeholder="key"
                        aria-label={`Parameter ${idx + 1} name`}
                        onChange={(e) => handleParamUpdate(idx, 'key', e.target.value)}
                        onKeyDown={handleParamKeyDown}
                        className="w-[36%] min-w-[72px] h-7 px-2 rounded-md border border-black/10 dark:border-white/10 bg-white/90 dark:bg-zinc-900 font-mono text-[11.5px] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[var(--theme-accent)] select-text"
                      />
                      <span className="text-xs font-mono text-zinc-400">=</span>
                      <input
                        type="text"
                        value={param.value}
                        placeholder="value"
                        aria-label={`Parameter ${idx + 1} value`}
                        onChange={(e) => handleParamUpdate(idx, 'value', e.target.value)}
                        onKeyDown={handleParamKeyDown}
                        className="flex-1 min-w-0 h-7 px-2 rounded-md border border-black/10 dark:border-white/10 bg-white/90 dark:bg-zinc-900 font-mono text-[11.5px] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[var(--theme-accent)] select-text"
                      />
                      <button
                        type="button"
                        aria-label={`Remove parameter ${param.key || idx + 1}`}
                        onClick={() => handleParamRemove(idx)}
                        className="p-1 rounded-md text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors flex-shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>
              <button
                type="button"
                onClick={handleParamAdd}
                className="self-start inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-dashed border-black/15 dark:border-white/15 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
              >
                <Plus className="w-3 h-3" />
                <span>Add parameter</span>
              </button>
            </div>
          )}

          {error ? (
            <p
              aria-live="polite"
              className="px-0.5 text-[11.5px] font-medium text-red-500 dark:text-red-400"
            >
              {error}
            </p>
          ) : null}
        </div>

        {/* Sleek Non-Redundant Footer */}
        <div
          style={{ borderColor: 'var(--theme-border-subtle)' }}
          className="flex items-center justify-between gap-2 px-3 py-2 border-t bg-black/[0.025] dark:bg-white/[0.03]"
        >
          <div className="hidden sm:flex items-center gap-1.5 text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate">
            {request.mode === 'bookmark' ? (
              <span>Updates saved URL without reloading</span>
            ) : (
              <>
                <kbd className="inline-flex items-center justify-center h-[18px] px-1.5 rounded-[4.5px] border border-black/10 dark:border-white/10 bg-white/80 dark:bg-zinc-800 text-[10.5px] font-medium">
                  Esc
                </kbd>
                <span>to close</span>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-1.5 ml-auto">
            {request.secondaryActionLabel && (
              <button
                type="button"
                onClick={() => handleAttemptSubmit('secondary')}
                className="inline-flex items-center gap-1.5 h-[29px] px-2.5 rounded-lg border border-black/10 dark:border-white/12 bg-white/85 dark:bg-zinc-800/90 text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition-colors"
              >
                <span>{request.secondaryActionLabel}</span>
                <kbd
                  aria-hidden="true"
                  className="inline-flex items-center justify-center h-[18px] px-1 rounded-[4.5px] border border-black/10 dark:border-white/10 bg-black/[0.04] dark:bg-white/[0.06] text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400"
                >
                  {isMac ? '⌘↵' : 'Ctrl+↵'}
                </kbd>
              </button>
            )}

            <button
              type="submit"
              style={{
                backgroundColor: 'var(--theme-accent)',
                color: primaryFg
              }}
              className="inline-flex items-center gap-1.5 h-[29px] px-2.5 rounded-lg text-xs font-semibold shadow-2xs hover:opacity-95 active:scale-[0.985] transition-all"
            >
              <span>{request.primaryActionLabel}</span>
              <kbd
                aria-hidden="true"
                style={{
                  backgroundColor:
                    primaryFg === '#18181b'
                      ? 'rgba(24, 24, 27, 0.12)'
                      : 'rgba(255, 255, 255, 0.2)',
                  color: primaryFg
                }}
                className="inline-flex items-center justify-center h-[18px] px-1 rounded-[4.5px] text-[10.5px] font-medium"
              >
                ↵
              </kbd>
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
};
