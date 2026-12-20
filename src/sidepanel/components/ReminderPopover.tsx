import React, { useState, useEffect, useRef } from 'react';
import {
  Bell,
  Clock,
  Trash2,
  X,
  Check,
  RotateCw,
  AlertCircle
} from 'lucide-react';
import type { TabReminder } from '../../types';

interface ReminderPopoverProps {
  target: {
    type: 'bookmark' | 'tab';
    bookmarkId?: string;
    tabId?: number;
    url: string;
    title: string;
  };
  activeReminder?: TabReminder;
  anchorRect?: DOMRect | null;
  onSave: (params: {
    note: string;
    triggerAt: number;
    reminderId?: string;
  }) => void;
  onDelete?: (id: string) => void;
  onSnooze?: (id: string, minutes?: number) => void;
  onClose: () => void;
}

function toDateTimeLocalString(timestamp: number): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseDateTimeLocalString(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    Number.isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day ||
    d.getHours() !== hour ||
    d.getMinutes() !== minute
  ) {
    return null;
  }
  return d.getTime();
}

function getDefaultTriggerAt(activeReminder?: TabReminder): number {
  const now = Date.now();
  if (activeReminder && activeReminder.triggerAt > now) {
    return activeReminder.triggerAt;
  }
  return now + 15 * 60 * 1000;
}

function getTomorrow9AM(): number {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

function formatScheduledTime(timestamp: number): string {
  const d = new Date(timestamp);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (isToday) {
    return `Today at ${timeStr}`;
  }
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${timeStr}`;
}

export const ReminderPopover: React.FC<ReminderPopoverProps> = ({
  target,
  activeReminder,
  anchorRect,
  onSave,
  onDelete,
  onSnooze,
  onClose
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);

  // Default trigger: existing future time or 15 minutes from now
  const [triggerAt, setTriggerAt] = useState<number>(() => getDefaultTriggerAt(activeReminder));
  const [note, setNote] = useState<string>(activeReminder ? activeReminder.note : '');
  const [isEditing, setIsEditing] = useState<boolean>(!activeReminder);
  const [timeError, setTimeError] = useState<string | null>(null);

  // Reset form state when switching target or active reminder while mounted
  useEffect(() => {
    setTriggerAt(getDefaultTriggerAt(activeReminder));
    setNote(activeReminder ? activeReminder.note : '');
    setIsEditing(!activeReminder);
    setTimeError(null);
  }, [target.type, target.bookmarkId, target.tabId, target.url, activeReminder?.id]);

  // Close on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutsideClick, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick, true);
    };
  }, [onClose]);

  // Close on Escape key (capture phase so sidebar global shortcuts don't also trigger)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanNote = note.trim();
    if (!cleanNote) return;

    if (!Number.isFinite(triggerAt) || triggerAt <= Date.now()) {
      setTimeError('Please choose a future time');
      return;
    }

    setTimeError(null);
    onSave({
      note: cleanNote,
      triggerAt,
      reminderId: activeReminder?.id
    });
    onClose();
  };

  // Compute fixed position relative to anchor button, clamped within viewport
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 360;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 640;
  const margin = 8;
  const width = Math.min(280, Math.max(200, viewportW - margin * 2));

  const popoverStyle: React.CSSProperties = {
    position: 'fixed',
    width: `${width}px`,
    maxHeight: `calc(100vh - ${margin * 2}px)`,
    overflowY: 'auto',
    zIndex: 70
  };

  let placementY: 'above' | 'below' = 'below';
  if (anchorRect) {
    const maxRight = Math.max(margin, viewportW - width - margin);
    const right = Math.min(Math.max(margin, viewportW - anchorRect.right), maxRight);
    const estimatedHeight = 320;
    const spaceBelow = viewportH - anchorRect.bottom - margin;
    const spaceAbove = anchorRect.top - margin;
    const showAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    if (showAbove) {
      placementY = 'above';
      const maxBottom = Math.max(margin, viewportH - 180 - margin);
      const bottom = Math.min(Math.max(margin, viewportH - anchorRect.top + 6), maxBottom);
      popoverStyle.bottom = `${bottom}px`;
      popoverStyle.transformOrigin = 'bottom right';
    } else {
      const maxTop = Math.max(margin, viewportH - 180 - margin);
      const top = Math.min(Math.max(margin, anchorRect.bottom + 6), maxTop);
      popoverStyle.top = `${top}px`;
      popoverStyle.transformOrigin = 'top right';
    }
    popoverStyle.right = `${right}px`;
  } else {
    popoverStyle.top = '80px';
    popoverStyle.right = `${Math.min(16, Math.max(margin, viewportW - width - margin))}px`;
    popoverStyle.transformOrigin = 'top right';
  }

  const isFired = Boolean(
    activeReminder && (activeReminder.status === 'fired' || activeReminder.triggerAt <= Date.now())
  );
  const isPastTime = !Number.isFinite(triggerAt) || triggerAt <= Date.now();

  return (
    <div
      ref={popoverRef}
      data-placement-y={placementY}
      style={{
        ...popoverStyle,
        backgroundColor: 'var(--theme-menu-bg, var(--theme-header-bg))',
        borderColor: 'var(--theme-border-subtle)'
      }}
      className="arctic-reminder-popover rounded-2xl border p-3.5 flex flex-col space-y-3 select-none text-zinc-900 dark:text-white"
    >
      {/* Top Header */}
      <div className="flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.06] pb-2">
        <div className="flex items-center space-x-1.5 min-w-0">
          <Bell className={`w-3.5 h-3.5 ${isFired ? 'text-rose-500 animate-pulse' : 'theme-accent-text'}`} />
          <span className="text-xs font-semibold truncate">
            {activeReminder ? (isFired ? 'Overdue Reminder' : 'Active Reminder') : 'Set Tab Reminder'}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Target Title Preview */}
      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
        {target.title || target.url}
      </div>

      {/* Active Reminder View Mode */}
      {activeReminder && !isEditing ? (
        <div className="flex flex-col space-y-3">
          <div
            className={`p-2.5 rounded-xl border flex flex-col space-y-1 ${
              isFired
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                : 'bg-black/[0.03] dark:bg-white/[0.04] border-black/[0.06] dark:border-white/[0.06]'
            }`}
          >
            <div className="flex items-center space-x-1.5 text-[11px] font-medium">
              {isFired ? (
                <>
                  <AlertCircle className="w-3 h-3 text-rose-500" />
                  <span>Due now / Overdue</span>
                </>
              ) : (
                <>
                  <Clock className="w-3 h-3 text-amber-500" />
                  <span>Scheduled for {formatScheduledTime(activeReminder.triggerAt)}</span>
                </>
              )}
            </div>
            <p className="text-xs font-normal text-zinc-800 dark:text-zinc-200 break-words select-text">
              {activeReminder.note || '(No custom note)'}
            </p>
          </div>

          {/* Action Buttons for Active Reminder */}
          <div className="flex items-center space-x-1.5">
            {/* Snooze Button */}
            <button
              type="button"
              onClick={() => {
                onSnooze?.(activeReminder.id, 15);
                onClose();
              }}
              className="flex-1 flex items-center justify-center space-x-1 px-2.5 py-1.5 rounded-xl text-xs font-medium theme-accent-tint theme-accent-text hover:opacity-90 transition-opacity"
            >
              <RotateCw className="w-3 h-3 stroke-[2.5]" />
              <span>+15m Snooze</span>
            </button>

            {/* Edit Button */}
            <button
              type="button"
              onClick={() => {
                setTriggerAt(getDefaultTriggerAt(activeReminder));
                setNote(activeReminder.note);
                setTimeError(null);
                setIsEditing(true);
              }}
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              Edit
            </button>

            {/* Delete Button */}
            <button
              type="button"
              title="Delete Reminder"
              onClick={() => {
                onDelete?.(activeReminder.id);
                onClose();
              }}
              className="p-1.5 rounded-xl text-rose-500 hover:bg-rose-500/10 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        /* Reminder Creation / Edit Form */
        <form onSubmit={handleSubmit} className="flex flex-col space-y-2.5">
          {/* Note Input */}
          <div className="flex flex-col space-y-1">
            <input
              type="text"
              autoFocus
              maxLength={120}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What do you want to remember?"
              className="w-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-[var(--theme-accent)]"
            />
            <div className="flex justify-end text-[10px] text-zinc-400">
              {note.length}/120
            </div>
          </div>

          {/* Quick Preset Chips */}
          <div className="flex flex-col space-y-1">
            <span className="text-[10px] uppercase font-semibold tracking-wider text-zinc-400 dark:text-zinc-500">
              Quick Presets
            </span>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  setTriggerAt(Date.now() + 15 * 60 * 1000);
                  setTimeError(null);
                }}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 border border-black/[0.04] dark:border-white/[0.06] transition-colors text-center"
              >
                In 15m
              </button>
              <button
                type="button"
                onClick={() => {
                  setTriggerAt(Date.now() + 60 * 60 * 1000);
                  setTimeError(null);
                }}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 border border-black/[0.04] dark:border-white/[0.06] transition-colors text-center"
              >
                In 1h
              </button>
              <button
                type="button"
                onClick={() => {
                  setTriggerAt(Date.now() + 3 * 60 * 60 * 1000);
                  setTimeError(null);
                }}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 border border-black/[0.04] dark:border-white/[0.06] transition-colors text-center"
              >
                In 3h
              </button>
              <button
                type="button"
                onClick={() => {
                  setTriggerAt(getTomorrow9AM());
                  setTimeError(null);
                }}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 border border-black/[0.04] dark:border-white/[0.06] transition-colors text-center"
              >
                Tomorrow 9 AM
              </button>
            </div>
          </div>

          {/* Custom Time Picker */}
          <div className="flex flex-col space-y-1">
            <span className="text-[10px] uppercase font-semibold tracking-wider text-zinc-400 dark:text-zinc-500">
              Custom Date & Time
            </span>
            <input
              type="datetime-local"
              min={toDateTimeLocalString(Date.now())}
              value={toDateTimeLocalString(triggerAt)}
              onChange={(e) => {
                const parsed = parseDateTimeLocalString(e.target.value);
                if (parsed !== null) {
                  setTriggerAt(parsed);
                  setTimeError(parsed <= Date.now() ? 'Please choose a future time' : null);
                }
              }}
              className="w-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 rounded-xl px-2 py-1 text-xs text-zinc-900 dark:text-white focus:outline-none focus:border-[var(--theme-accent)]"
            />
            {(timeError || isPastTime) && (
              <span role="alert" className="text-[10px] text-rose-500">
                {timeError || 'Please choose a future time'}
              </span>
            )}
          </div>

          {/* Submit Actions */}
          <div className="flex items-center space-x-1.5 pt-1">
            <button
              type="submit"
              disabled={!note.trim() || isPastTime}
              className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold theme-accent-bg text-white dark:text-black hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>{activeReminder ? 'Save Changes' : 'Set Reminder'}</span>
            </button>

            {activeReminder && (
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-zinc-500 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
};
