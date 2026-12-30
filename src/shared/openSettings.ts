export type SettingsSectionId =
  | 'appearance'
  | 'browsing'
  | 'tabs'
  | 'folders'
  | 'shortcuts'
  | 'whats-new'
  | 'about';

export const SETTINGS_PAGE_PATH = 'settings.html';

export const SETTINGS_SECTION_IDS: readonly SettingsSectionId[] = [
  'appearance',
  'browsing',
  'tabs',
  'folders',
  'shortcuts',
  'whats-new',
  'about'
];

export function isValidSettingsSection(value: string): value is SettingsSectionId {
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(value);
}

function matchesSettingsTabUrl(rawUrl: string | undefined, baseUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  return (
    rawUrl === baseUrl ||
    rawUrl.startsWith(`${baseUrl}#`) ||
    rawUrl.startsWith(`${baseUrl}?`)
  );
}

function isSettingsTab(tab: chrome.tabs.Tab, baseUrl: string): boolean {
  return (
    typeof tab.id === 'number' &&
    (matchesSettingsTabUrl(tab.url, baseUrl) || matchesSettingsTabUrl(tab.pendingUrl, baseUrl))
  );
}

/**
 * Opens the full-page Arctic Settings tab (or focuses it if already open).
 * Uses `chrome.runtime.openOptionsPage()` when opening the default view, and
 * focuses/deep-links an existing or new `settings.html#<section>` tab when a
 * specific section is requested.
 */
export async function openArcticSettingsPage(section?: SettingsSectionId): Promise<void> {
  const validSection =
    typeof section === 'string' && isValidSettingsSection(section) ? section : undefined;
  const baseUrl =
    typeof chrome !== 'undefined' && chrome?.runtime?.getURL
      ? chrome.runtime.getURL(SETTINGS_PAGE_PATH)
      : SETTINGS_PAGE_PATH;
  const targetUrl = validSection ? `${baseUrl}#${validSection}` : baseUrl;

  if (
    !validSection &&
    typeof chrome !== 'undefined' &&
    typeof chrome?.runtime?.openOptionsPage === 'function'
  ) {
    try {
      await chrome.runtime.openOptionsPage();
      return;
    } catch {
      // Fall through to tabs API fallback
    }
  }

  try {
    if (typeof chrome !== 'undefined' && chrome?.tabs?.query && chrome?.tabs?.update) {
      let existing: chrome.tabs.Tab | undefined;
      try {
        const currentWindowTabs = await chrome.tabs.query({ currentWindow: true });
        if (Array.isArray(currentWindowTabs)) {
          existing = currentWindowTabs.find((t) => isSettingsTab(t, baseUrl));
        }
      } catch {
        // Fall through to cross-window query
      }

      if (!existing) {
        try {
          const allTabs = await chrome.tabs.query({});
          if (Array.isArray(allTabs)) {
            existing = allTabs.find((t) => isSettingsTab(t, baseUrl));
          }
        } catch {
          // Fall through to tabs.create
        }
      }

      if (existing && typeof existing.id === 'number') {
        try {
          const effectiveExistingUrl = existing.url || existing.pendingUrl || '';
          await chrome.tabs.update(existing.id, {
            active: true,
            ...(validSection && effectiveExistingUrl !== targetUrl ? { url: targetUrl } : {})
          });
          if (typeof existing.windowId === 'number' && chrome?.windows?.update) {
            try {
              await chrome.windows.update(existing.windowId, { focused: true });
            } catch {
              // ignore window focus error
            }
          }
          return;
        } catch {
          // Tab closed mid-race between query and update — fall through to create a fresh tab
        }
      }
    }

    if (typeof chrome !== 'undefined' && chrome?.tabs?.create) {
      await chrome.tabs.create({ url: targetUrl });
    }
  } catch {
    // ignore navigation errors in restricted test or non-extension contexts
  }
}
