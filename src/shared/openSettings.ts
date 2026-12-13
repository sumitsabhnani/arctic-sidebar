export type SettingsSectionId =
  | 'appearance'
  | 'browsing'
  | 'tabs'
  | 'folders'
  | 'shortcuts'
  | 'about';

export const SETTINGS_PAGE_PATH = 'settings.html';

export const SETTINGS_SECTION_IDS: readonly SettingsSectionId[] = [
  'appearance',
  'browsing',
  'tabs',
  'folders',
  'shortcuts',
  'about'
];

export function isValidSettingsSection(value: string): value is SettingsSectionId {
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(value);
}

/**
 * Opens the full-page Arctic Settings tab (or focuses it if already open).
 * Uses `chrome.runtime.openOptionsPage()` when opening the default view, and
 * focuses/deep-links an existing or new `settings.html#<section>` tab when a
 * specific section is requested.
 */
export async function openArcticSettingsPage(section?: SettingsSectionId): Promise<void> {
  const baseUrl =
    typeof chrome !== 'undefined' && chrome?.runtime?.getURL
      ? chrome.runtime.getURL(SETTINGS_PAGE_PATH)
      : SETTINGS_PAGE_PATH;
  const targetUrl = section ? `${baseUrl}#${section}` : baseUrl;

  if (!section && typeof chrome !== 'undefined' && typeof chrome?.runtime?.openOptionsPage === 'function') {
    try {
      await chrome.runtime.openOptionsPage();
      return;
    } catch {
      // Fall through to tabs API fallback
    }
  }

  try {
    if (typeof chrome !== 'undefined' && chrome?.tabs?.query && chrome?.tabs?.update) {
      const tabs = await chrome.tabs.query({});
      const existing = Array.isArray(tabs)
        ? tabs.find(
            (t) =>
              typeof t.id === 'number' &&
              typeof t.url === 'string' &&
              (t.url === baseUrl ||
                t.url.startsWith(`${baseUrl}#`) ||
                t.url.startsWith(`${baseUrl}?`))
          )
        : undefined;

      if (existing && typeof existing.id === 'number') {
        await chrome.tabs.update(existing.id, {
          active: true,
          ...(section ? { url: targetUrl } : {})
        });
        if (typeof existing.windowId === 'number' && chrome?.windows?.update) {
          try {
            await chrome.windows.update(existing.windowId, { focused: true });
          } catch {
            // ignore window focus error
          }
        }
        return;
      }
    }

    if (typeof chrome !== 'undefined' && chrome?.tabs?.create) {
      await chrome.tabs.create({ url: targetUrl });
    }
  } catch {
    // ignore navigation errors in restricted test or non-extension contexts
  }
}
