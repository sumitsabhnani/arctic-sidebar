import type { LocalSettings } from '../types';
import type { SettingsSectionId } from './openSettings';

export const WHATS_NEW_LAST_SEEN_KEY = 'lastSeenWhatsNewVersion';
export const WHATS_NEW_UNREAD_VERSION_KEY = 'whatsNewUnreadVersion';

export type ReleaseChangeKind = 'new' | 'improved' | 'fixed';

export interface ReleaseChangeAction {
  label: string;
  section: Exclude<SettingsSectionId, 'whats-new'>;
}

export interface ReleaseChangeItem {
  kind: ReleaseChangeKind;
  text: string;
  action?: ReleaseChangeAction;
}

export interface ArcticReleaseEntry {
  version: string;
  date: string;
  title: string;
  highlights: readonly ReleaseChangeItem[];
}

export const ARCTIC_RELEASES: readonly ArcticReleaseEntry[] = [
  {
    version: '2.9.0',
    date: 'Dec 30, 2026',
    title: "What's New Timeline & Update Indicator",
    highlights: [
      {
        kind: 'new',
        text: "Added a What's New timeline in Settings (#whats-new) covering recently shipped features, improvements, and fixes with quick links to jump straight to each setting."
      },
      {
        kind: 'new',
        text: "The sidebar Settings gear now displays a subtle accent dot when a new release lands, opening What's New directly on click and clearing automatically once viewed."
      },
      {
        kind: 'new',
        text: "Open release notes anytime from the Settings version badge, About & Support, or the New Tab Command Bar (> What's New in Arctic)."
      }
    ]
  },
  {
    version: '2.8.1',
    date: 'Dec 27, 2026',
    title: 'Multi-Window Sync & Stability Polish',
    highlights: [
      {
        kind: 'improved',
        text: 'Edge Trigger stripe stays synchronized across multiple browser windows and restores shifted fixed page headers cleanly when hidden.'
      },
      {
        kind: 'improved',
        text: 'Deleting Spaces and syncing Space names across machines resolves concurrent edits without leaving orphaned bookmark folders.'
      },
      {
        kind: 'improved',
        text: 'Center-screen URL Editor and New Tab Command Bar handle rapid queries and multi-window focus transitions reliably.'
      },
      {
        kind: 'fixed',
        text: 'Eliminated startup theme flashes and favicon cache race conditions when tabs redirect.'
      }
    ]
  },
  {
    version: '2.8.0',
    date: 'Dec 21, 2026',
    title: 'Quick Access Link Drops, Grouped Reminders & Auto-Named Docs',
    highlights: [
      {
        kind: 'new',
        text: 'Drag any link from a webpage or tab directly into the Quick Access grid to pin it in one step.'
      },
      {
        kind: 'new',
        text: 'Pinned untitled Google Docs, Sheets, and Slides automatically update their saved bookmark title once you name the document.'
      },
      {
        kind: 'improved',
        text: 'Overdue tab reminders group into a single expandable banner at the top of the sidebar so multiple alerts do not crowd your tabs.'
      },
      {
        kind: 'improved',
        text: 'Right-click menus across Quick Access, Spaces, and open tabs keep submenus stable and group related tab actions together.'
      }
    ]
  },
  {
    version: '2.7.0',
    date: 'Dec 13, 2026',
    title: 'Full-Page Settings, Keyboard Shortcuts & Quick .new Docs',
    highlights: [
      {
        kind: 'new',
        text: 'Full-page Settings view with live search (/) and a complete macOS, Windows, and Linux keyboard shortcuts reference.',
        action: {
          label: 'View Shortcuts',
          section: 'shortcuts'
        }
      },
      {
        kind: 'new',
        text: 'In-sidebar keyboard navigation and Chrome-style mouse modifiers (Cmd/Ctrl+Click, Shift+Click, middle-click) to open, select, or close tabs in place.'
      },
      {
        kind: 'new',
        text: "Split + menu in Today's Tabs to open a blank Google Doc, Sheet, Slide, or .new shortcut in one click."
      },
      {
        kind: 'improved',
        text: 'Space names and icons sync across signed-in Chrome browsers.'
      }
    ]
  },
  {
    version: '2.6.0',
    date: 'Dec 8, 2026',
    title: 'Inline Google Translate & Configurable Selection Pill',
    highlights: [
      {
        kind: 'new',
        text: 'Translate selected text on any webpage inside an inline popup with automatic language detection, dictionary definitions, and one-click copy.'
      },
      {
        kind: 'new',
        text: 'Choose which action buttons appear on the floating text-selection pill (Copy Text, Copy Link, Search Web, Save Highlight, Translate).',
        action: {
          label: 'Configure Selection Pill',
          section: 'browsing'
        }
      }
    ]
  },
  {
    version: '2.5.0',
    date: 'Dec 3, 2026',
    title: 'Center-Screen URL Editor & Soft Mid-Tone Themes',
    highlights: [
      {
        kind: 'new',
        text: 'Click the sidebar address bar or right-click any tab or bookmark and choose Edit URL to edit full URLs and ?key=value query parameters in a centered floating bar, including on sleeping tabs without waking them.'
      },
      {
        kind: 'new',
        text: 'Added Soft theme mode and four low-glare Comfort Mid-Tone palettes (Nordic Dusk, Everforest Mist, Velvet Frappé, and Warm Oatmeal).',
        action: {
          label: 'Try Comfort Palettes',
          section: 'appearance'
        }
      }
    ]
  },
  {
    version: '2.4.0',
    date: 'Nov 26, 2026',
    title: 'Collapsible Spaces & Batch Tab Actions',
    highlights: [
      {
        kind: 'new',
        text: "Collapse the active Space's saved bookmark tree with one click while keeping temporary Today's Tabs visible."
      },
      {
        kind: 'new',
        text: 'Multi-select saved bookmarks or open tabs to close, sleep, pin, or move them to another Space in a single action.'
      }
    ]
  },
  {
    version: '2.3.0',
    date: 'Nov 18, 2026',
    title: 'On-Page Highlight Pill & Media Key Forwarding',
    highlights: [
      {
        kind: 'new',
        text: 'Select text on any webpage to copy a deep #:~:text= quote link or save the highlighted passage straight to your active Space.'
      },
      {
        kind: 'new',
        text: 'Switching tabs from the sidebar focuses video players like YouTube and forwards media and scroll keys (Space, Arrows, J/K/L/M) immediately.',
        action: {
          label: 'Browsing Settings',
          section: 'browsing'
        }
      }
    ]
  }
];

export const LATEST_WHATS_NEW_VERSION: string = ARCTIC_RELEASES[0]?.version ?? '2.9.0';

function parseVersionParts(version: string): number[] {
  const cleaned = version.trim().replace(/^v/i, '');
  if (!cleaned) return [0];
  return cleaned.split('.').map((segment) => {
    const match = /^(\d+)/.exec(segment.trim());
    return match ? Number.parseInt(match[1], 10) : 0;
  });
}

/**
 * Compares two semantic version strings (e.g. "2.8.1" vs "2.8.0").
 * Returns 1 if `a > b`, -1 if `a < b`, or 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
  const aParts = parseVersionParts(a);
  const bParts = parseVersionParts(b);
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i++) {
    const av = aParts[i] ?? 0;
    const bv = bParts[i] ?? 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }
  return 0;
}

/**
 * Normalizes an unread What's New version value against an optional `lastSeenVersion`,
 * returning `null` when empty or already seen.
 */
export function normalizeUnreadWhatsNewVersion(
  unreadVersion: unknown,
  lastSeenVersion?: unknown
): string | null {
  if (typeof unreadVersion !== 'string') return null;
  const trimmedUnread = unreadVersion.trim();
  if (!trimmedUnread) return null;

  if (typeof lastSeenVersion === 'string' && lastSeenVersion.trim()) {
    if (compareVersions(lastSeenVersion.trim(), trimmedUnread) >= 0) {
      return null;
    }
  }

  return trimmedUnread;
}

/**
 * Reconciles `lastSeenWhatsNewVersion` and `whatsNewUnreadVersion` in `chrome.storage.local`
 * during extension install, extension update, or browser startup.
 *
 * - On fresh `install`: seeds `lastSeenWhatsNewVersion` to `latestReleaseVersion` with no unread dot.
 * - On `update`: flags `whatsNewUnreadVersion = latestReleaseVersion` whenever `latestReleaseVersion`
 *   is newer than the user's `lastSeenWhatsNewVersion` (or `details.previousVersion`).
 * - On startup / reload without `details`: if `lastSeenWhatsNewVersion` was already recorded and
 *   `latestReleaseVersion` is newer, flags `whatsNewUnreadVersion = latestReleaseVersion`.
 */
export async function reconcileWhatsNewVersionState(
  details?: { reason?: string; previousVersion?: string },
  latestReleaseVersion: string = LATEST_WHATS_NEW_VERSION
): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome?.storage?.local?.get || !chrome?.storage?.local?.set) {
    return;
  }

  try {
    const stored = (await chrome.storage.local.get([
      WHATS_NEW_LAST_SEEN_KEY,
      WHATS_NEW_UNREAD_VERSION_KEY
    ])) as Pick<LocalSettings, 'lastSeenWhatsNewVersion' | 'whatsNewUnreadVersion'>;

    const existingLastSeen =
      typeof stored.lastSeenWhatsNewVersion === 'string' && stored.lastSeenWhatsNewVersion.trim()
        ? stored.lastSeenWhatsNewVersion.trim()
        : null;
    const existingUnread =
      typeof stored.whatsNewUnreadVersion === 'string' && stored.whatsNewUnreadVersion.trim()
        ? stored.whatsNewUnreadVersion.trim()
        : null;

    if (details?.reason === 'install') {
      const nextLastSeen =
        existingLastSeen && compareVersions(existingLastSeen, latestReleaseVersion) > 0
          ? existingLastSeen
          : latestReleaseVersion;
      await chrome.storage.local.set({
        [WHATS_NEW_LAST_SEEN_KEY]: nextLastSeen,
        [WHATS_NEW_UNREAD_VERSION_KEY]: null
      } as LocalSettings);
      return;
    }

    if (details?.reason === 'update') {
      const prevVersion =
        typeof details.previousVersion === 'string' && details.previousVersion.trim()
          ? details.previousVersion.trim()
          : null;
      const baseline = existingLastSeen || prevVersion;

      if (!baseline || compareVersions(latestReleaseVersion, baseline) > 0) {
        const patch: Partial<LocalSettings> = {
          [WHATS_NEW_UNREAD_VERSION_KEY]: latestReleaseVersion
        };
        if (!existingLastSeen && prevVersion) {
          patch[WHATS_NEW_LAST_SEEN_KEY] = prevVersion;
        }
        await chrome.storage.local.set(patch as LocalSettings);
      } else if (existingUnread && compareVersions(baseline, existingUnread) >= 0) {
        await chrome.storage.local.set({
          [WHATS_NEW_UNREAD_VERSION_KEY]: null
        } as LocalSettings);
      }
      return;
    }

    // Startup or manual unpacked reload: only promote unread if a prior seen baseline exists
    if (existingLastSeen) {
      if (compareVersions(latestReleaseVersion, existingLastSeen) > 0) {
        if (existingUnread !== latestReleaseVersion) {
          await chrome.storage.local.set({
            [WHATS_NEW_UNREAD_VERSION_KEY]: latestReleaseVersion
          } as LocalSettings);
        }
      } else if (existingUnread && compareVersions(existingLastSeen, existingUnread) >= 0) {
        await chrome.storage.local.set({
          [WHATS_NEW_UNREAD_VERSION_KEY]: null
        } as LocalSettings);
      }
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

/**
 * Marks What's New as read up through `seenVersion` and clears the unread indicator dot.
 */
export async function markWhatsNewAsSeen(
  seenVersion: string = LATEST_WHATS_NEW_VERSION
): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome?.storage?.local?.set) return;

  try {
    let targetVersion = seenVersion.trim() || LATEST_WHATS_NEW_VERSION;
    if (chrome.storage.local.get) {
      const stored = (await chrome.storage.local.get([WHATS_NEW_LAST_SEEN_KEY])) as Pick<
        LocalSettings,
        'lastSeenWhatsNewVersion'
      >;
      const prev =
        typeof stored.lastSeenWhatsNewVersion === 'string'
          ? stored.lastSeenWhatsNewVersion.trim()
          : '';
      if (prev && compareVersions(prev, targetVersion) > 0) {
        targetVersion = prev;
      }
    }

    await chrome.storage.local.set({
      [WHATS_NEW_LAST_SEEN_KEY]: targetVersion,
      [WHATS_NEW_UNREAD_VERSION_KEY]: null
    } as LocalSettings);
  } catch {
    // ignore storage errors in restricted contexts
  }
}
