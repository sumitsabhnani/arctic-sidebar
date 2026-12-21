import React, { useEffect, useRef, useState } from 'react';
import { Bell, ChevronDown, ChevronUp } from 'lucide-react';
import type { TabReminder } from '../../types';

interface ReminderBannerProps {
  reminders: TabReminder[];
  onOpenAndDismiss: (reminder: TabReminder) => void;
  onDismiss: (id: string) => void;
}

export const ReminderBanner: React.FC<ReminderBannerProps> = ({
  reminders,
  onOpenAndDismiss,
  onDismiss
}) => {
  const [isMinimized, setIsMinimized] = useState(false);
  const seenIdsRef = useRef<Set<string>>(new Set(reminders.map((r) => r.id)));

  useEffect(() => {
    if (reminders.length === 0) {
      seenIdsRef.current = new Set();
      setIsMinimized(false);
      return;
    }

    const hasNewReminder = reminders.some((r) => !seenIdsRef.current.has(r.id));
    seenIdsRef.current = new Set(reminders.map((r) => r.id));
    if (hasNewReminder) {
      setIsMinimized(false);
    }
  }, [reminders]);

  if (reminders.length === 0) return null;

  const isGrouped = reminders.length > 1;
  const firstReminder = reminders[0];

  if (isMinimized) {
    return (
      <div className="mx-2.5 mt-2 flex-shrink-0">
        <button
          type="button"
          data-testid="reminder-banner-minimized"
          onClick={() => setIsMinimized(false)}
          title={
            isGrouped
              ? `${reminders.length} reminders due — click to expand`
              : `Reminder due: ${firstReminder.title || firstReminder.url} — click to expand`
          }
          aria-expanded={false}
          aria-label={isGrouped ? `Expand ${reminders.length} due reminders` : 'Expand due reminder'}
          className="w-full px-2.5 py-1.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/18 border border-rose-500/30 text-rose-600 dark:text-rose-300 flex items-center justify-between gap-2 text-xs shadow-xs transition-colors animate-in fade-in slide-in-from-top-1"
        >
          <div className="flex items-center space-x-1.5 min-w-0 flex-1">
            <Bell className="w-3.5 h-3.5 stroke-[2.5] text-rose-500 animate-pulse flex-shrink-0" />
            <span className="font-semibold text-[11.5px] text-rose-600 dark:text-rose-400 whitespace-nowrap">
              {isGrouped ? `${reminders.length} Reminders Due` : 'Reminder Due'}
            </span>
            <span className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
              • {firstReminder.title || firstReminder.url}
              {isGrouped ? ` +${reminders.length - 1}` : ''}
            </span>
          </div>
          <span className="flex items-center gap-0.5 text-[10.5px] font-medium text-rose-600/80 dark:text-rose-300/80 flex-shrink-0">
            <ChevronDown className="w-3.5 h-3.5 stroke-[2.2]" />
          </span>
        </button>
      </div>
    );
  }

  if (!isGrouped) {
    const reminder = firstReminder;
    return (
      <div className="mx-2.5 mt-2 flex-shrink-0">
        <div
          data-testid="reminder-banner-single"
          className="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300 flex flex-col space-y-1.5 text-xs shadow-sm animate-in fade-in slide-in-from-top-1"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center space-x-1.5 min-w-0 flex-1">
              <Bell className="w-3.5 h-3.5 stroke-[2.5] text-rose-500 animate-pulse flex-shrink-0" />
              <span className="font-semibold text-xs text-rose-600 dark:text-rose-400 whitespace-nowrap">
                Reminder Due
              </span>
              <span
                className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate"
                title={reminder.title || reminder.url}
              >
                • {reminder.title || reminder.url}
              </span>
            </div>

            <div className="flex items-center space-x-1 flex-shrink-0">
              <button
                type="button"
                onClick={() => onOpenAndDismiss(reminder)}
                className="px-2.5 py-1 rounded-xl font-semibold bg-rose-500 hover:bg-rose-600 text-white transition-colors text-[11px] whitespace-nowrap shadow-sm active:scale-95"
              >
                Open Tab
              </button>
              <button
                type="button"
                onClick={() => onDismiss(reminder.id)}
                className="px-2 py-1 rounded-xl font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 transition-colors text-[11px] whitespace-nowrap"
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => setIsMinimized(true)}
                title="Minimize reminder"
                aria-label="Minimize reminder"
                aria-expanded={true}
                className="p-1 rounded-lg text-rose-500/80 dark:text-rose-300/80 hover:text-rose-700 dark:hover:text-rose-200 hover:bg-rose-500/15 transition-colors"
              >
                <ChevronUp className="w-3.5 h-3.5 stroke-[2.2]" />
              </button>
            </div>
          </div>

          {reminder.note && (
            <div
              title={`Full Message:\n${reminder.note}\n\n(Click to open in browser alert window)`}
              onClick={() => {
                window.alert(
                  `🔔 Reminder for "${reminder.title}":\n\n${reminder.note}\n\nURL: ${reminder.url}`
                );
              }}
              className="text-xs text-zinc-800 dark:text-zinc-200 bg-white/60 dark:bg-black/30 rounded-xl p-2 break-words select-text font-normal leading-relaxed cursor-pointer hover:bg-white/80 dark:hover:bg-black/40 transition-colors border border-rose-500/10 shadow-xs"
            >
              {reminder.note}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-2.5 mt-2 flex-shrink-0">
      <div
        data-testid="reminder-banner-grouped"
        className="rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300 flex flex-col text-xs shadow-sm animate-in fade-in slide-in-from-top-1 overflow-hidden"
      >
        {/* Group Header */}
        <div className="px-2.5 py-2 flex items-center justify-between gap-2 border-b border-rose-500/15 bg-rose-500/[0.06]">
          <div className="flex items-center space-x-1.5 min-w-0">
            <Bell className="w-3.5 h-3.5 stroke-[2.5] text-rose-500 animate-pulse flex-shrink-0" />
            <span className="font-semibold text-xs text-rose-600 dark:text-rose-400 whitespace-nowrap">
              {reminders.length} Reminders Due
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            title="Minimize reminders"
            aria-label="Minimize reminders"
            aria-expanded={true}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[11px] font-medium text-rose-600/85 dark:text-rose-300/85 hover:text-rose-700 dark:hover:text-rose-100 hover:bg-rose-500/15 transition-colors"
          >
            <span>Minimize</span>
            <ChevronUp className="w-3.5 h-3.5 stroke-[2.2]" />
          </button>
        </div>

        {/* Grouped Reminder Rows */}
        <div className="max-h-[30vh] overflow-y-auto divide-y divide-rose-500/15">
          {reminders.map((reminder) => (
            <div key={reminder.id} className="px-2.5 py-2 flex flex-col space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span
                  className="text-[11.5px] font-medium text-zinc-800 dark:text-zinc-100 truncate flex-1 min-w-0"
                  title={reminder.title || reminder.url}
                >
                  {reminder.title || reminder.url}
                </span>

                <div className="flex items-center space-x-1 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenAndDismiss(reminder)}
                    className="px-2 py-0.5 rounded-lg font-semibold bg-rose-500 hover:bg-rose-600 text-white transition-colors text-[11px] whitespace-nowrap shadow-xs active:scale-95"
                  >
                    Open Tab
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismiss(reminder.id)}
                    className="px-1.5 py-0.5 rounded-lg font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 transition-colors text-[11px] whitespace-nowrap"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              {reminder.note && (
                <div
                  title={`Full Message:\n${reminder.note}\n\n(Click to open in browser alert window)`}
                  onClick={() => {
                    window.alert(
                      `🔔 Reminder for "${reminder.title}":\n\n${reminder.note}\n\nURL: ${reminder.url}`
                    );
                  }}
                  className="text-[11.5px] text-zinc-800 dark:text-zinc-200 bg-white/60 dark:bg-black/30 rounded-xl px-2 py-1.5 break-words select-text font-normal leading-snug cursor-pointer hover:bg-white/80 dark:hover:bg-black/40 transition-colors border border-rose-500/10"
                >
                  {reminder.note}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
