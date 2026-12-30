/// <reference types="vite/client" />
import { describe, it, expect, vi } from 'vitest';
import focusScript from '../../public/focus.js?raw';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { isLikelyUrl, formatNavigationUrl, getArcticBookmarks, App } from './App';
import { mockChrome } from '../test/setup';
import {
  findMatchingSiteEngine,
  getGhostAutocomplete,
  buildSiteSearchUrl
} from './utils/siteSearch';

describe('newtab url detection and formatting', () => {
  describe('isLikelyUrl', () => {
    it('identifies standard web protocols and local file:// URLs as URLs (positive)', () => {
      expect(isLikelyUrl('https://google.com')).toBe(true);
      expect(isLikelyUrl('http://example.com/path')).toBe(true);
      expect(isLikelyUrl('HTTPS://GITHUB.COM')).toBe(true);
      expect(isLikelyUrl('file:///Users/sumit/Desktop/index.html')).toBe(true);
    });

    it('identifies localhost and local IP addresses with ports (positive)', () => {
      expect(isLikelyUrl('localhost')).toBe(true);
      expect(isLikelyUrl('localhost:3000')).toBe(true);
      expect(isLikelyUrl('localhost:8080/dashboard')).toBe(true);
      expect(isLikelyUrl('127.0.0.1:5173')).toBe(true);
      expect(isLikelyUrl('192.168.1.1')).toBe(true);
    });

    it('identifies domain-like strings without protocols (positive)', () => {
      expect(isLikelyUrl('github.com')).toBe(true);
      expect(isLikelyUrl('sub.domain.co.uk')).toBe(true);
      expect(isLikelyUrl('news.ycombinator.com/item?id=123')).toBe(true);
    });

    it('rejects general search queries and multi-word phrases (negative)', () => {
      expect(isLikelyUrl('react hooks tutorial')).toBe(false);
      expect(isLikelyUrl('how to center a div')).toBe(false);
      expect(isLikelyUrl('hello world')).toBe(false);
    });

    it('rejects single words without domain extension or protocol (negative)', () => {
      expect(isLikelyUrl('hello')).toBe(false);
      expect(isLikelyUrl('search')).toBe(false);
      expect(isLikelyUrl('')).toBe(false);
      expect(isLikelyUrl('   ')).toBe(false);
    });
  });

  describe('formatNavigationUrl', () => {
    it('preserves existing http / https / file schemes for valid URLs (positive)', () => {
      expect(formatNavigationUrl('https://google.com')).toBe('https://google.com');
      expect(formatNavigationUrl('http://example.org')).toBe('http://example.org');
      expect(formatNavigationUrl('file:///Users/sumit/Desktop/index.html')).toBe(
        'file:///Users/sumit/Desktop/index.html'
      );
    });

    it('prepends https:// to domain-like strings (positive)', () => {
      expect(formatNavigationUrl('github.com')).toBe('https://github.com');
      expect(formatNavigationUrl('localhost:3000')).toBe('https://localhost:3000');
    });

    it('converts non-URL search queries into Google search URLs (negative/search fallback)', () => {
      expect(formatNavigationUrl('vitest mock setup')).toBe('https://www.google.com/search?q=vitest%20mock%20setup');
      expect(formatNavigationUrl('hello world')).toBe('https://www.google.com/search?q=hello%20world');
    });

    it('handles leading and trailing whitespace cleanly', () => {
      expect(formatNavigationUrl('   nytimes.com   ')).toBe('https://nytimes.com');
      expect(formatNavigationUrl('   typescript tips   ')).toBe('https://www.google.com/search?q=typescript%20tips');
    });
  });

  describe('Command Palette Actions', () => {
    it('shows action commands when user types > in the search bar', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);
      expect(input).toBeInTheDocument();

      await act(async () => {
        fireEvent.change(input, { target: { value: '>' } });
      });

      expect(screen.getByText('Action Commands')).toBeInTheDocument();
      expect(screen.getByText(/Switch to (Light|Dark) Mode/i)).toBeInTheDocument();
      expect(screen.getByText(/Theme: Glacier Blue/i)).toBeInTheDocument();
      expect(screen.getByText(/Sleep Inactive Background Tabs/i)).toBeInTheDocument();
    });

    it('filters commands when typing after >', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: '> sleep' } });
      });

      expect(screen.getByText('Sleep Inactive Background Tabs')).toBeInTheDocument();
      expect(screen.queryByText(/Theme: Glacier Blue/i)).not.toBeInTheDocument();
    });

    it('executes a command on click and displays feedback toast', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: '> theme' } });
      });

      const themeCmd = screen.getByText(/Switch to (Light|Dark) Mode/i);
      await act(async () => {
        fireEvent.click(themeCmd);
      });

      expect(screen.getByText(/Theme switched to (light|dark) mode/i)).toBeInTheDocument();
    });

    it('opens Arctic settings when searching for "Settings" in the command bar', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'Settings' } });
      });

      const settingsCmd = await screen.findByText('Open Arctic Settings');
      expect(settingsCmd).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(settingsCmd);
      });

      expect(chrome.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Opened Arctic Settings')).toBeInTheDocument();
    });

    it('opens the Keyboard Shortcuts section when searching for "Shortcuts" in the command bar', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: '> Shortcuts' } });
      });

      const shortcutsCmd = await screen.findByText('View Keyboard Shortcuts');
      expect(shortcutsCmd).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(shortcutsCmd);
      });

      expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: 'chrome-extension://mock-extension-id/settings.html#shortcuts'
      });
      expect(screen.getByText('Opened Keyboard Shortcuts')).toBeInTheDocument();
    });

    it('opens the What’s New section when searching for "What’s New" in the command bar', async () => {
      vi.mocked(chrome.tabs.create).mockClear();
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: "> What's New" } });
      });

      const whatsNewCmd = await screen.findByText("What's New in Arctic");
      expect(whatsNewCmd).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(whatsNewCmd);
      });

      expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: 'chrome-extension://mock-extension-id/settings.html#whats-new'
      });
      expect(screen.getByText("Opened What's New")).toBeInTheDocument();
    });

    it('auto-applies system light/dark theme when Theme is set to "System"', async () => {
      let changeListener: ((e: MediaQueryListEvent) => void) | null = null;
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: true, // OS is in dark mode
        media: query,
        onchange: null,
        addEventListener: vi.fn((event: string, cb: (e: MediaQueryListEvent) => void) => {
          if (event === 'change') changeListener = cb;
        }),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn()
      }));

      try {
        render(<App />);
        const input = screen.getByPlaceholderText(/type > for commands/i);

        await act(async () => {
          fireEvent.change(input, { target: { value: 'system' } });
        });

        const systemThemeCmd = await screen.findByText('Theme: System (Auto Light/Dark)');
        expect(systemThemeCmd).toBeInTheDocument();

        await act(async () => {
          fireEvent.click(systemThemeCmd);
        });

        const local = await chrome.storage.local.get(['theme']);
        expect(local.theme).toBe('system');
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        expect(screen.getByText('Theme set to System (auto light/dark)')).toBeInTheDocument();

        // Simulate OS switching from Dark to Light mode while in 'system' mode
        expect(changeListener).not.toBeNull();
        await act(async () => {
          changeListener?.({ matches: false } as MediaQueryListEvent);
        });
        expect(document.documentElement.classList.contains('light')).toBe(true);
        expect(document.documentElement.classList.contains('dark')).toBe(false);
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it('supports new Aqua and multi-tone color themes in the command bar', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: '> aqua' } });
      });

      const crystalAquaCmd = screen.getByText('Theme: Crystal Aqua');
      const aquaLagoonCmd = screen.getByText('Theme: Aqua Lagoon');
      expect(crystalAquaCmd).toBeInTheDocument();
      expect(aquaLagoonCmd).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(aquaLagoonCmd);
      });

      const local = await chrome.storage.local.get(['colorTheme']);
      expect(local.colorTheme).toBe('aqua-lagoon');
      expect(document.documentElement.getAttribute('data-color-theme')).toBe('aqua-lagoon');
      expect(screen.getByText('Color palette set to Aqua Lagoon')).toBeInTheDocument();
    });

    it('lists and filters all themes directly when typing "Theme:" in the command bar', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      // Typing "Theme:" without leading ">" shows all 12 theme commands
      await act(async () => {
        fireEvent.change(input, { target: { value: 'Theme:' } });
      });

      expect(screen.getByText('Themes & Appearance')).toBeInTheDocument();
      expect(screen.getByText('17 available')).toBeInTheDocument();
      expect(screen.getByText('Theme: Soft Mode (Low-Glare Mid-Tone)')).toBeInTheDocument();
      expect(screen.getByText('Theme: Nordic Dusk')).toBeInTheDocument();
      expect(screen.getByText('Theme: Warm Oatmeal')).toBeInTheDocument();
      expect(screen.getByText('Theme: Pure Monochrome')).toBeInTheDocument();
      expect(screen.getByText('Theme: Glacier Blue')).toBeInTheDocument();
      expect(screen.getByText('Theme: Arctic Aurora')).toBeInTheDocument();

      // Filtering with "Theme: amethyst" narrows down to Midnight Amethyst
      await act(async () => {
        fireEvent.change(input, { target: { value: 'Theme: amethyst' } });
      });

      const midnightAmethystCmd = screen.getByText('Theme: Midnight Amethyst');
      expect(midnightAmethystCmd).toBeInTheDocument();
      expect(screen.queryByText('Theme: Glacier Blue')).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(midnightAmethystCmd);
      });

      const local = await chrome.storage.local.get(['colorTheme']);
      expect(local.colorTheme).toBe('midnight-amethyst');
      expect(document.documentElement.getAttribute('data-color-theme')).toBe('midnight-amethyst');
    });
  });

  describe('Bookmark Search and Tab Binding Navigation', () => {
    it('binds tab and switches space when selecting an unopened Arctic bookmark', async () => {
      // 1. Setup Arctic bookmark hierarchy in mock Chrome
      const otherNode = (await chrome.bookmarks.getSubTree('2'))[0];
      const arcticRoot = await chrome.bookmarks.create({
        parentId: otherNode.id,
        title: 'Arctic'
      });
      const workFolder = await chrome.bookmarks.create({
        parentId: arcticRoot.id,
        title: 'Work'
      });
      const linearBm = await chrome.bookmarks.create({
        parentId: workFolder.id,
        title: 'Linear App',
        url: 'https://linear.app'
      });

      await chrome.storage.local.set({
        spaces: [
          { id: 'home', name: 'Home' },
          { id: 'work', name: 'Work', folderId: workFolder.id }
        ],
        activeSpaceId: 'home'
      });

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'linear' } });
      });

      // Verify Linear App suggestion appears with Space badge
      const bmItem = await screen.findByText('Linear App');
      expect(bmItem).toBeInTheDocument();
      expect(screen.getByText('Space Tab')).toBeInTheDocument();

      // Press Enter to open
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      });

      // Verify session storage bindings were created
      const session = await chrome.storage.session.get(['bindingsByBookmarkId', 'bookmarkIdByTabId']);
      expect(session.bindingsByBookmarkId[linearBm.id]).toBeDefined();
      expect(session.bindingsByBookmarkId[linearBm.id].originalUrl).toBe('https://linear.app');
      expect(session.bookmarkIdByTabId[1]).toBe(linearBm.id);

      // Verify activeSpaceId was switched to 'work'
      const local = await chrome.storage.local.get(['activeSpaceId']);
      expect(local.activeSpaceId).toBe('work');

      // Verify chrome.tabs.update was invoked with destination url
      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://linear.app',
        active: true
      });
    });

    it('focuses existing tab and closes command launcher when bookmark is already open', async () => {
      const otherNode = (await chrome.bookmarks.getSubTree('2'))[0];
      const arcticRoot = await chrome.bookmarks.create({
        parentId: otherNode.id,
        title: 'Arctic'
      });
      const qaFolder = await chrome.bookmarks.create({
        parentId: arcticRoot.id,
        title: 'Quick Access'
      });
      const githubBm = await chrome.bookmarks.create({
        parentId: qaFolder.id,
        title: 'GitHub',
        url: 'https://github.com'
      });

      // Create existing tab 2 for GitHub
      const openTab = await chrome.tabs.create({ url: 'https://github.com', active: false });

      // Pre-bind tab in session storage
      await chrome.storage.session.set({
        bindingsByBookmarkId: {
          [githubBm.id]: {
            bookmarkId: githubBm.id,
            tabId: openTab.id,
            windowId: 10,
            originalUrl: 'https://github.com',
            currentUrl: 'https://github.com',
            currentTitle: 'GitHub',
            isNavigatedAway: false
          }
        },
        bookmarkIdByTabId: {
          [openTab.id!]: githubBm.id
        }
      });

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'github' } });
      });

      const bmItem = await screen.findByText('GitHub');
      expect(bmItem).toBeInTheDocument();

      // Click the bookmark item
      await act(async () => {
        fireEvent.click(bmItem);
      });

      // Verify existing tab 2 was focused
      expect(chrome.tabs.update).toHaveBeenCalledWith(openTab.id, { active: true });

      // Verify the launcher tab (tab 1) was closed
      expect(chrome.tabs.remove).toHaveBeenCalledWith(1);
    });

    it('immediately fades out command bar, shows progress bar, and disables input on enter', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'https://news.ycombinator.com' } });
      });

      // Initially not navigating
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(input).not.toBeDisabled();

      // Press Enter to navigate
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      });

      // Immediately shows navigation progress bar
      expect(screen.getByRole('progressbar')).toBeInTheDocument();

      // Input becomes disabled immediately
      expect(input).toBeDisabled();

      // Palette card has opacity-0 and pointer-events-none class
      const paletteContainer = input.closest('.max-w-\\[620px\\]');
      expect(paletteContainer).toHaveClass('opacity-0');
      expect(paletteContainer).toHaveClass('pointer-events-none');

      // Navigation was initiated
      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://news.ycombinator.com',
        active: true
      });
    });

    it('prevents multiple submit attempts when user presses enter repeatedly', async () => {
      vi.mocked(chrome.tabs.update).mockClear();
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'https://apple.com' } });
      });

      // Press Enter multiple times in rapid succession
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      });

      // Only invoked once
      expect(chrome.tabs.update).toHaveBeenCalledTimes(1);
      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://apple.com',
        active: true
      });
    });
  });

  describe('getArcticBookmarks with nested Quick Access folders', () => {
    it('properly indexes nested Quick Access under Home and other Spaces', async () => {
      const otherNode = (await chrome.bookmarks.getSubTree('2'))[0];
      const arcticRoot = await chrome.bookmarks.create({
        parentId: otherNode.id,
        title: 'Arctic'
      });

      // 1. Home space with nested Quick Access and regular folder
      const homeFolder = await chrome.bookmarks.create({
        parentId: arcticRoot.id,
        title: 'Home'
      });
      const homeQa = await chrome.bookmarks.create({
        parentId: homeFolder.id,
        title: 'Quick Access'
      });
      await chrome.bookmarks.create({
        parentId: homeQa.id,
        title: 'Gmail',
        url: 'https://mail.google.com'
      });
      await chrome.bookmarks.create({
        parentId: homeFolder.id,
        title: 'Home Bookmark',
        url: 'https://home.example.com'
      });

      // 2. Learning space with nested Quick Access and subfolder
      const learningFolder = await chrome.bookmarks.create({
        parentId: arcticRoot.id,
        title: 'Learning'
      });
      const learningQa = await chrome.bookmarks.create({
        parentId: learningFolder.id,
        title: 'Quick Access'
      });
      await chrome.bookmarks.create({
        parentId: learningQa.id,
        title: 'Coursera',
        url: 'https://coursera.org'
      });
      const learningSub = await chrome.bookmarks.create({
        parentId: learningFolder.id,
        title: 'AI Courses'
      });
      await chrome.bookmarks.create({
        parentId: learningSub.id,
        title: 'DeepLearning.AI',
        url: 'https://deeplearning.ai'
      });

      // 3. Stored spaces configuration
      await chrome.storage.local.set({
        spaces: [
          { id: 'home', name: 'Home', folderId: homeFolder.id, quickAccessFolderId: homeQa.id },
          { id: 'space-learning', name: 'Learning', folderId: learningFolder.id, quickAccessFolderId: learningQa.id }
        ]
      });

      const indexed = await getArcticBookmarks();

      // Check Gmail inside Home / Quick Access
      const gmailItem = indexed.find((b) => b.title === 'Gmail');
      expect(gmailItem).toBeDefined();
      expect(gmailItem?.isQuickAccess).toBe(true);
      expect(gmailItem?.spaceName).toBe('Quick Access');
      expect(gmailItem?.spaceId).toBe('home');

      // Check Coursera inside Learning / Quick Access
      const courseraItem = indexed.find((b) => b.title === 'Coursera');
      expect(courseraItem).toBeDefined();
      expect(courseraItem?.isQuickAccess).toBe(true);
      expect(courseraItem?.spaceName).toBe('Quick Access (Learning)');
      expect(courseraItem?.spaceId).toBe('space-learning');

      // Check DeepLearning.AI inside Learning subfolder
      const dlItem = indexed.find((b) => b.title === 'DeepLearning.AI');
      expect(dlItem).toBeDefined();
      expect(dlItem?.isQuickAccess).toBe(false);
      expect(dlItem?.spaceName).toBe('Learning');
      expect(dlItem?.spaceId).toBe('space-learning');

      // Check Home regular bookmark
      const homeBm = indexed.find((b) => b.title === 'Home Bookmark');
      expect(homeBm).toBeDefined();
      expect(homeBm?.isQuickAccess).toBe(false);
      expect(homeBm?.spaceName).toBe('Home');
      expect(homeBm?.spaceId).toBe('home');
    });
  });

  describe('Arc-style Tab to Search (Site Search Mode)', () => {
    it('matches site search engines by prefix and alias and computes ghost text', () => {
      const yt = findMatchingSiteEngine('you');
      expect(yt?.id).toBe('youtube');
      expect(getGhostAutocomplete('you', yt)).toBe('tube');

      const gh = findMatchingSiteEngine('gh');
      expect(gh?.id).toBe('github');
      expect(buildSiteSearchUrl(gh!, 'arctic sidebar')).toBe(
        'https://github.com/search?q=arctic%20sidebar'
      );

      // Multi-word queries or command queries do not trigger site match
      expect(findMatchingSiteEngine('you tube')).toBeNull();
      expect(findMatchingSiteEngine('>you')).toBeNull();
    });

    it('suggests YouTube on typing "you", activates site search pill on Tab, and searches YouTube on Enter', async () => {
      vi.mocked(chrome.tabs.update).mockClear();
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      // 1. Type "you"
      await act(async () => {
        fireEvent.change(input, { target: { value: 'you' } });
      });

      // Verify ghost autocomplete ("tube") and Tab hint badge appear
      expect(screen.getByTestId('ghost-autocomplete')).toHaveTextContent('youtube');
      const tabHint = screen.getByTestId('tab-to-search-hint');
      expect(tabHint).toHaveTextContent('Search YouTube');

      // 2. Press Tab to enter YouTube Site Search Mode
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
      });

      // Input clears, active site pill appears, placeholder updates
      expect(input.value).toBe('');
      expect(screen.getByTestId('active-site-pill')).toHaveTextContent('Search YouTube');
      expect(input.placeholder).toBe('Search YouTube...');

      // 3. Type search query for YouTube and press Enter
      await act(async () => {
        fireEvent.change(input, { target: { value: 'veritasium' } });
      });

      expect(await screen.findByText('Search YouTube for "veritasium"')).toBeInTheDocument();

      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      });

      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://www.youtube.com/results?search_query=veritasium',
        active: true
      });
    });

    it('exits site search mode when pressing Backspace on empty input', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'you' } });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
      });

      expect(screen.getByTestId('active-site-pill')).toBeInTheDocument();

      // Press Backspace while query is empty
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Backspace', code: 'Backspace' });
      });

      expect(screen.queryByTestId('active-site-pill')).not.toBeInTheDocument();
      expect(input.placeholder).toMatch(/type > for commands/i);
    });

    it('dismisses the Tab-to-search suggestion pill and keeps "you" when pressing Escape before Tab', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'you' } });
      });

      expect(screen.getByTestId('tab-to-search-hint')).toBeInTheDocument();
      expect(screen.getByTestId('ghost-autocomplete')).toBeInTheDocument();

      // Press Escape to dismiss the suggestion pill without clearing "you"
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
      });

      expect(screen.queryByTestId('tab-to-search-hint')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ghost-autocomplete')).not.toBeInTheDocument();
      expect(input.value).toBe('you');
    });

    it('restores "you" and removes the site pill when pressing Escape right after pressing Tab', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'you' } });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
      });

      expect(screen.getByTestId('active-site-pill')).toBeInTheDocument();
      expect(input.value).toBe('');

      // Press Escape immediately -> removes pill and restores "you"
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
      });

      expect(screen.queryByTestId('active-site-pill')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tab-to-search-hint')).not.toBeInTheDocument();
      expect(input.value).toBe('you');
    });

    it('removes only the site pill and preserves entered text when pressing Escape in site search mode', async () => {
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'you' } });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
      });

      expect(screen.getByTestId('active-site-pill')).toBeInTheDocument();

      // Type text in YouTube search mode
      await act(async () => {
        fireEvent.change(input, { target: { value: 'lofi hip hop' } });
      });
      expect(input.value).toBe('lofi hip hop');

      // First Escape removes the site pill but keeps "lofi hip hop"
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
      });

      expect(screen.queryByTestId('active-site-pill')).not.toBeInTheDocument();
      expect(input.value).toBe('lofi hip hop');
    });

    it('shows full URLs on second line and loads selected URL into input with cursor at end on ArrowDown + Tab', async () => {
      const otherNode = (await chrome.bookmarks.getSubTree('2'))[0];
      const arcticRoot = await chrome.bookmarks.create({
        parentId: otherNode.id,
        title: 'Arctic'
      });
      const homeFolder = await chrome.bookmarks.create({
        parentId: arcticRoot.id,
        title: 'Home'
      });
      await chrome.bookmarks.create({
        parentId: homeFolder.id,
        title: 'Deep Link Page',
        url: 'https://docs.example.com/guides/getting-started?tab=1'
      });

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'deep link' } });
      });

      // Full URL is rendered on the second line
      const fullUrlText = await screen.findByText(
        'https://docs.example.com/guides/getting-started?tab=1'
      );
      expect(fullUrlText).toBeInTheDocument();

      // Navigate with ArrowDown / ArrowUp and verify the row Tab hint is shown
      await act(async () => {
        fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'ArrowUp', code: 'ArrowUp' });
      });

      const rowTabHint = screen.getByTestId('row-tab-to-edit-hint');
      expect(rowTabHint).toHaveTextContent('Tab ⇥');

      await act(async () => {
        fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
      });

      const expectedUrl = 'https://docs.example.com/guides/getting-started?tab=1';
      expect(input.value).toBe(expectedUrl);
      expect(input.selectionStart).toBe(expectedUrl.length);
      expect(input.selectionEnd).toBe(expectedUrl.length);
    });

    it('does not render redundant Arctic Command header title above the command bar', () => {
      render(<App />);
      expect(screen.queryByText('Arctic Command')).not.toBeInTheDocument();
    });

    it('debounces suggestion updates when debounceMs is configured', async () => {
      vi.useFakeTimers();
      try {
        render(<App debounceMs={120} />);
        const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

        await act(async () => {
          fireEvent.change(input, { target: { value: '> sleep' } });
        });

        // Before 120ms debounce elapses, Action Commands are not yet shown
        expect(screen.queryByText('Sleep Inactive Background Tabs')).not.toBeInTheDocument();

        // Advance timers by 120ms
        await act(async () => {
          vi.advanceTimersByTime(125);
        });

        expect(screen.getByText('Sleep Inactive Background Tabs')).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('Google Autocomplete Suggestions', () => {
    it('fetches and shows Google suggestions when keyword is not in bookmarks or history', async () => {
      vi.mocked(globalThis.fetch).mockResolvedValueOnce({
        ok: true,
        json: async () => [
          'quantum computing',
          [
            'quantum computing',
            'quantum computing explained',
            'quantum computing stocks',
            'quantum computing news'
          ]
        ]
      } as unknown as Response);

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'quantum computing' } });
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://suggestqueries.google.com/complete/search?client=firefox&q=quantum%20computing',
        expect.any(Object)
      );

      expect(await screen.findByText('Search Web for "quantum computing"')).toBeInTheDocument();
      expect(await screen.findByText('quantum computing explained')).toBeInTheDocument();
      expect(screen.getByText('quantum computing stocks')).toBeInTheDocument();
      expect(screen.getByText('quantum computing news')).toBeInTheDocument();
      expect(screen.getAllByText('Google Suggestion')).toHaveLength(3);
    });

    it('navigates to selected Google suggestion on ArrowDown + Enter and supports Tab to refine query', async () => {
      vi.mocked(chrome.tabs.update).mockClear();
      vi.mocked(chrome.search.query).mockClear();
      vi.mocked(globalThis.fetch).mockResolvedValue({
        ok: true,
        json: async () => [
          'how to center',
          ['how to center a div', 'how to center text in css']
        ]
      } as unknown as Response);

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'how to center' } });
      });

      expect(await screen.findByText('how to center a div')).toBeInTheDocument();

      // ArrowDown to select "how to center a div"
      await act(async () => {
        fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
      });

      // Press Tab to populate "how to center a div" into the input box
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
      });

      expect(input.value).toBe('how to center a div');

      // ArrowDown to select "how to center text in css" and press Enter to search
      await act(async () => {
        fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      });

      expect(chrome.search.query).toHaveBeenCalledWith({
        text: 'how to center text in css',
        disposition: 'CURRENT_TAB'
      });
      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://www.google.com/search?q=how%20to%20center%20text%20in%20css',
        active: true
      });
    });

    it('executes web search immediately with Shift+Enter even when a bookmark or history item is selected first', async () => {
      vi.mocked(chrome.search.query).mockClear();
      vi.mocked(chrome.tabs.update).mockClear();

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      // "github" matches the local history item "GitHub: Let’s build from here" at index 0
      await act(async () => {
        fireEvent.change(input, { target: { value: 'github' } });
      });

      expect(await screen.findByText(/GitHub: Let’s build from here/i)).toBeInTheDocument();
      expect(screen.getByText('Search Web for "github"')).toBeInTheDocument();
      expect(screen.getByTestId('shift-enter-search-hint')).toHaveTextContent('⇧ ↵');

      // Press Shift+Enter directly without navigating down to the search row
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', shiftKey: true });
      });

      expect(chrome.search.query).toHaveBeenCalledWith({
        text: 'github',
        disposition: 'CURRENT_TAB'
      });
    });

    it('does not fetch Google suggestions when keyword already matches local history or bookmarks', async () => {
      vi.mocked(globalThis.fetch).mockClear();

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      // "github" matches default mockChrome history item
      await act(async () => {
        fireEvent.change(input, { target: { value: 'github' } });
      });

      expect(await screen.findByText(/GitHub: Let’s build from here/i)).toBeInTheDocument();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('keeps command bar anchored at top (justify-start) and preserves previous Google suggestions while typing new letters to prevent layout flicker', async () => {
      let resolveSecondFetch: ((val: Response) => void) | null = null;
      vi.mocked(globalThis.fetch)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [
            'quantum',
            ['quantum physics', 'quantum mechanics']
          ]
        } as unknown as Response)
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveSecondFetch = resolve;
            })
        );

      const { container } = render(<App />);
      const rootWrapper = container.firstElementChild as HTMLElement;
      expect(rootWrapper.className).toContain('justify-start');
      expect(rootWrapper.className).not.toContain('justify-center');

      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      // Type first query
      await act(async () => {
        fireEvent.change(input, { target: { value: 'quantum' } });
      });

      expect(await screen.findByText('quantum physics')).toBeInTheDocument();
      expect(screen.getByText('quantum mechanics')).toBeInTheDocument();

      // Type next character while second network fetch is still pending
      await act(async () => {
        fireEvent.change(input, { target: { value: 'quantum c' } });
      });

      // Primary search item updates immediately AND previous Google suggestions stay visible (no collapse to 1 item)
      expect(screen.getByText('Search Web for "quantum c"')).toBeInTheDocument();
      expect(screen.getByText('quantum physics')).toBeInTheDocument();
      expect(screen.getByText('quantum mechanics')).toBeInTheDocument();

      // Resolve second fetch and verify suggestions update smoothly in place
      await act(async () => {
        resolveSecondFetch?.({
          ok: true,
          json: async () => [
            'quantum c',
            ['quantum computing', 'quantum computer']
          ]
        } as unknown as Response);
      });

      expect(await screen.findByText('quantum computing')).toBeInTheDocument();
      expect(screen.getByText('quantum computer')).toBeInTheDocument();
    });

    it('excludes Scratchpad Backup bookmarks from getArcticBookmarks and Command Bar search suggestions', async () => {
      mockChrome.__setBookmarksTree([
        {
          id: '0',
          title: 'Root',
          children: [
            {
              id: '2',
              title: 'Other Bookmarks',
              children: [
                {
                  id: '10',
                  title: 'Arctic',
                  children: [
                    {
                      id: 'bm-scratch',
                      title: 'Scratchpad Backup',
                      url: 'https://arctic.local/scratchpad#secret_scratchpad_keyword'
                    },
                    {
                      id: '12',
                      title: 'Home',
                      children: [
                        {
                          id: 'b1',
                          title: 'Secret Project Docs',
                          url: 'https://docs.example.com/secret'
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]);

      const arcticItems = await getArcticBookmarks();
      expect(arcticItems.some((item) => item.title === 'Scratchpad Backup')).toBe(false);
      expect(arcticItems.some((item) => item.title === 'Secret Project Docs')).toBe(true);

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'secret' } });
      });

      expect(await screen.findByText('Secret Project Docs')).toBeInTheDocument();
      expect(screen.queryByText('Scratchpad Backup')).not.toBeInTheDocument();
    });
  });

  describe('Sleeping tabs, canonical redirects, and duplicate prevention in Command Bar', () => {
    it('wakes and binds an unbound sleeping canonical-redirected tab (pendingUrl) and persists binding to local storage', async () => {
      mockChrome.__setBookmarksTree([
        {
          id: '0',
          title: 'Root',
          children: [
            {
              id: '2',
              title: 'Other Bookmarks',
              children: [
                {
                  id: '10',
                  title: 'Arctic',
                  children: [
                    {
                      id: '12',
                      title: 'Home',
                      children: [
                        { id: 'bm-gmail', title: 'Gmail Inbox', url: 'https://gmail.com' }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]);

      // Tab 1 is the active Arctic Command launcher; Tab 2 is a sleeping Gmail tab with pendingUrl
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        {
          id: 2,
          windowId: 10,
          url: '',
          pendingUrl: 'https://mail.google.com/mail/u/0/#inbox',
          title: 'Inbox - Gmail',
          discarded: true,
          active: false
        } as chrome.tabs.Tab
      ]);
      mockChrome.__setSessionStorage({});
      mockChrome.__setLocalStorage({});

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'Gmail Inbox' } });
      });

      const bmItem = await screen.findByText('Gmail Inbox');
      await act(async () => {
        fireEvent.click(bmItem);
      });

      // Sleeping tab 2 was woken/focused and bound to bm-gmail; launcher tab 1 was closed
      expect(chrome.tabs.update).toHaveBeenCalledWith(2, { active: true });
      expect(chrome.tabs.remove).toHaveBeenCalledWith(1);

      const session = mockChrome.__getSessionStorage();
      expect((session.bookmarkIdByTabId as Record<number, string>)[2]).toBe('bm-gmail');
      expect(
        (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, any>)?.[
          'bm-gmail'
        ]?.currentUrl
      ).toBe('https://mail.google.com/mail/u/0/#inbox');
    });

    it('does not steal a tab already bound to a different Arctic bookmark when opening a second bookmark with the same URL', async () => {
      mockChrome.__setBookmarksTree([
        {
          id: '0',
          title: 'Root',
          children: [
            {
              id: '2',
              title: 'Other Bookmarks',
              children: [
                {
                  id: '10',
                  title: 'Arctic',
                  children: [
                    {
                      id: '12',
                      title: 'Home',
                      children: [
                        { id: 'bm-gh-1', title: 'GitHub Primary', url: 'https://github.com' },
                        { id: 'bm-gh-2', title: 'GitHub Secondary', url: 'https://github.com' }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]);

      // Tab 1 is Command Bar launcher; Tab 2 is ALREADY bound to bm-gh-1
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        {
          id: 2,
          windowId: 10,
          url: 'https://github.com',
          title: 'GitHub',
          active: false
        } as chrome.tabs.Tab
      ]);
      mockChrome.__setSessionStorage({
        bindingsByBookmarkId: {
          'bm-gh-1': {
            bookmarkId: 'bm-gh-1',
            tabId: 2,
            windowId: 10,
            originalUrl: 'https://github.com',
            currentUrl: 'https://github.com',
            currentTitle: 'GitHub',
            isNavigatedAway: false
          }
        },
        bookmarkIdByTabId: { 2: 'bm-gh-1' }
      });

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'GitHub Secondary' } });
      });

      const secondItem = await screen.findByText('GitHub Secondary');
      await act(async () => {
        fireEvent.click(secondItem);
      });

      // Must NOT steal tab 2 from bm-gh-1; instead opens in current launcher tab 1 and binds tab 1 -> bm-gh-2
      const session = mockChrome.__getSessionStorage();
      expect((session.bookmarkIdByTabId as Record<number, string>)[2]).toBe('bm-gh-1');
      expect((session.bookmarkIdByTabId as Record<number, string>)[1]).toBe('bm-gh-2');
      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://github.com',
        active: true
      });
    });

    it('prunes stale dead binding in Case A and re-binds an existing matching tab cleanly', async () => {
      mockChrome.__setBookmarksTree([
        {
          id: '0',
          title: 'Root',
          children: [
            {
              id: '2',
              title: 'Other Bookmarks',
              children: [
                {
                  id: '10',
                  title: 'Arctic',
                  children: [
                    {
                      id: '12',
                      title: 'Home',
                      children: [
                        { id: 'bm-linear', title: 'Linear App', url: 'https://linear.app' }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]);

      // Session claims bm-linear is bound to dead tab 999, while tab 3 is an unbound Linear tab
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        {
          id: 3,
          windowId: 10,
          url: 'https://linear.app',
          title: 'Linear',
          active: false
        } as chrome.tabs.Tab
      ]);
      mockChrome.__setSessionStorage({
        bindingsByBookmarkId: {
          'bm-linear': {
            bookmarkId: 'bm-linear',
            tabId: 999,
            windowId: 10,
            originalUrl: 'https://linear.app',
            currentUrl: 'https://linear.app',
            currentTitle: 'Linear',
            isNavigatedAway: false
          }
        },
        bookmarkIdByTabId: { 999: 'bm-linear' }
      });

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'Linear App' } });
      });

      const linearItem = await screen.findByText('Linear App');
      await act(async () => {
        fireEvent.click(linearItem);
      });

      const session = mockChrome.__getSessionStorage();
      // Dead tab 999 entry was pruned, and live tab 3 is now bound to bm-linear
      expect((session.bookmarkIdByTabId as Record<number, string>)[999]).toBeUndefined();
      expect((session.bookmarkIdByTabId as Record<number, string>)[3]).toBe('bm-linear');
      expect(chrome.tabs.update).toHaveBeenCalledWith(3, { active: true });
    });

    it('Close Duplicate Tabs command detects and closes sleeping duplicate tabs using pendingUrl', async () => {
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        {
          id: 2,
          windowId: 10,
          url: 'https://docs.example.com/guide/',
          title: 'Guide',
          active: false
        } as chrome.tabs.Tab,
        {
          id: 3,
          windowId: 10,
          url: '',
          pendingUrl: 'https://docs.example.com/guide#intro',
          title: 'Guide (Sleeping)',
          discarded: true,
          active: false
        } as chrome.tabs.Tab
      ]);

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: '> close duplicate' } });
      });

      const cmdItem = await screen.findByText('Close Duplicate Tabs');
      await act(async () => {
        fireEvent.click(cmdItem);
      });

      // Sleeping duplicate tab 3 was detected via pendingUrl and removed
      expect(chrome.tabs.remove).toHaveBeenCalledWith(3);
      expect(await screen.findByText('Closed 1 duplicate tab')).toBeInTheDocument();
    });
  });

  describe('Omnibox Ranking, Open Today Tabs, and Regional Autocomplete', () => {
    it('prioritizes open Amazon.de Today Tab #1 and synthesized amazon.de homepage #2 over AWS Console bookmarks, adapts ghost text to .de, and switches tab on Enter', async () => {
      const originalHistorySearch = chrome.history.search;
      const now = Date.now();
      const customHistory: chrome.history.HistoryItem[] = [
        {
          id: 'aws-signin-1',
          url: 'https://ap-south-1.signin.aws.amazon.com/oauth?client_id=arn%3Aaws%3Asignin%3A1&redirect_uri=https%3A%2F%2Fap-south-1.console.aws.amazon.com',
          title: 'Amazon Web Services Sign-In',
          lastVisitTime: now - 30_000,
          visitCount: 5
        },
        {
          id: 'aws-signin-2',
          url: 'https://signin.aws.amazon.com/signin?redirect_uri=https%3A%2F%2Fus-east-1.console.aws.amazon.com%2Fbilling&state=abc',
          title: 'Amazon Web Services Sign-In',
          lastVisitTime: now - 40_000,
          visitCount: 4
        },
        {
          id: 'aws-signin-3',
          url: 'https://signin.aws.amazon.com/signin?redirect_uri=https%3A%2F%2Fus-east-1.console.aws.amazon.com%2Fcostmanagement&state=xyz',
          title: 'Amazon Web Services Sign-In',
          lastVisitTime: now - 50_000,
          visitCount: 4
        },
        {
          id: 'amz-watch',
          url: 'https://www.amazon.de/dp/B0F1234567',
          title: 'Apple Watch Ultra 3 GPS + Cellular 49 mm Premium Smartwatch',
          lastVisitTime: now - 120_000,
          visitCount: 2
        }
      ];

      chrome.history.search = vi.fn(
        async (
          q: chrome.history.HistoryQuery,
          cb?: (results: chrome.history.HistoryItem[]) => void
        ) => {
          const filtered = q.text
            ? customHistory.filter(
                (r) =>
                  r.title?.toLowerCase().includes(q.text.toLowerCase()) ||
                  r.url?.toLowerCase().includes(q.text.toLowerCase())
              )
            : customHistory;
          if (cb) cb(filtered);
          return filtered;
        }
      );

      try {
        // Non-Arctic Chrome Bookmarks for AWS Console
        mockChrome.__setBookmarksTree([
          {
            id: '0',
            title: 'Root',
            children: [
              {
                id: '1',
                parentId: '0',
                title: 'Bookmarks Bar',
                children: [
                  {
                    id: 'bm-aws-billing',
                    parentId: '1',
                    title: 'Billing Management',
                    url: 'https://us-east-1.console.aws.amazon.com/costmanagement/home?region=us-east-1'
                  },
                  {
                    id: 'bm-aws-rds',
                    parentId: '1',
                    title: 'bhavkosh-db Database',
                    url: 'https://ap-south-1.console.aws.amazon.com/rds/home?region=ap-south-1#database:id=bhavkosh-db'
                  }
                ]
              },
              { id: '2', parentId: '0', title: 'Other Bookmarks', children: [] }
            ]
          }
        ]);

        // Tab 1 = Command Bar launcher; Tab 42 = unbound open Amazon.de Today's Tab
        mockChrome.__setTabs([
          {
            id: 1,
            windowId: 10,
            url: 'chrome-extension://mock-extension-id/command.html',
            title: 'Arctic Command',
            active: true
          } as chrome.tabs.Tab,
          {
            id: 42,
            windowId: 10,
            url: 'https://www.amazon.de/b/ref=dp_bc_1?ie=UTF8&node=3167641',
            title: 'Amazon.de: Home & Kitchen',
            active: false,
            lastAccessed: now - 10_000
          } as chrome.tabs.Tab
        ]);

        vi.mocked(chrome.tabs.update).mockClear();
        vi.mocked(chrome.tabs.remove).mockClear();

        render(<App />);
        const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

        await act(async () => {
          fireEvent.change(input, { target: { value: 'amazon' } });
        });

        // 1. Open Today's Tab is rendered at #1 and synthesized root homepage at #2
        const openTabRow = await screen.findByText('Amazon.de: Home & Kitchen');
        expect(openTabRow).toBeInTheDocument();
        expect(screen.getByText('Switch to Tab')).toBeInTheDocument();
        expect(screen.getByText('https://www.amazon.de')).toBeInTheDocument();
        expect(screen.getByText('Website')).toBeInTheDocument();

        // Verify relative order in the dropdown list: Open Tab (#0) -> Root Website (#1)
        const optionButtons = screen
          .getAllByRole('button')
          .filter((el) => el.getAttribute('tabindex') === '0');
        expect(optionButtons[0]).toHaveTextContent('Amazon.de: Home & Kitchen');
        expect(optionButtons[1]).toHaveTextContent('amazon.de');
        expect(optionButtons[1]).toHaveTextContent('https://www.amazon.de');

        // 2. AWS Console deep-subdomain Chrome bookmarks are suppressed for bare "amazon"
        expect(screen.queryByText('Billing Management')).not.toBeInTheDocument();
        expect(screen.queryByText('bhavkosh-db Database')).not.toBeInTheDocument();

        // 3. Inline ghost text and Tab-to-Search pill dynamically adapt to Amazon.de
        expect(screen.getByTestId('ghost-autocomplete')).toHaveTextContent('amazon.de');
        expect(screen.getByTestId('tab-to-search-hint')).toHaveTextContent('Search Amazon.de');

        // 4. Conflicting row "Tab ⇥" badge is hidden until user presses ArrowDown
        expect(screen.queryByTestId('row-tab-to-edit-hint')).not.toBeInTheDocument();

        // 5. Pressing Enter immediately activates open Tab 42 and closes launcher Tab 1
        await act(async () => {
          fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
        });

        expect(chrome.tabs.update).toHaveBeenCalledWith(42, { active: true });
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
          type: 'REFRESH_TABS',
          revealTabId: 42
        });
        expect(chrome.tabs.remove).toHaveBeenCalledWith(1);
      } finally {
        chrome.history.search = originalHistorySearch;
      }
    });

    it('completes inline ghost suffix on ArrowRight and searches regional Amazon.de on Tab', async () => {
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        {
          id: 42,
          windowId: 10,
          url: 'https://www.amazon.de/b/ref=dp_bc_1?ie=UTF8&node=3167641',
          title: 'Amazon.de: Home & Kitchen',
          active: false
        } as chrome.tabs.Tab
      ]);

      vi.mocked(chrome.tabs.update).mockClear();
      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'amazon' } });
      });

      expect(await screen.findByTestId('ghost-autocomplete')).toHaveTextContent('amazon.de');

      // Place cursor at end and press ArrowRight -> completes "amazon" to "amazon.de"
      input.setSelectionRange(6, 6);
      await act(async () => {
        fireEvent.keyDown(input, { key: 'ArrowRight', code: 'ArrowRight' });
      });
      expect(input.value).toBe('amazon.de');

      // Press Tab on "amazon.de" -> enters "Search Amazon.de" mode and searches amazon.de
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
      });
      expect(screen.getByTestId('active-site-pill')).toHaveTextContent('Search Amazon.de');

      await act(async () => {
        fireEvent.change(input, { target: { value: 'coffee grinder' } });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      });

      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://www.amazon.de/s?k=coffee%20grinder',
        active: true
      });
    });

    it('surfaces AWS Console Chrome bookmarks with "Bookmark" badge when explicitly queried and collapses duplicate OAuth sign-in history items', async () => {
      const originalHistorySearch = chrome.history.search;
      const now = Date.now();
      const customHistory: chrome.history.HistoryItem[] = [
        {
          id: 'aws-signin-1',
          url: 'https://signin.aws.amazon.com/signin?redirect_uri=https%3A%2F%2Fus-east-1.console.aws.amazon.com%2Fbilling&state=1',
          title: 'Amazon Web Services Sign-In',
          lastVisitTime: now - 10_000,
          visitCount: 5
        },
        {
          id: 'aws-signin-2',
          url: 'https://signin.aws.amazon.com/signin?redirect_uri=https%3A%2F%2Fus-east-1.console.aws.amazon.com%2Frds&state=2',
          title: 'Amazon Web Services Sign-In',
          lastVisitTime: now - 20_000,
          visitCount: 4
        }
      ];

      chrome.history.search = vi.fn(
        async (
          q: chrome.history.HistoryQuery,
          cb?: (results: chrome.history.HistoryItem[]) => void
        ) => {
          const filtered = q.text
            ? customHistory.filter(
                (r) =>
                  r.title?.toLowerCase().includes(q.text.toLowerCase()) ||
                  r.url?.toLowerCase().includes(q.text.toLowerCase())
              )
            : customHistory;
          if (cb) cb(filtered);
          return filtered;
        }
      );

      try {
        mockChrome.__setBookmarksTree([
          {
            id: '0',
            title: 'Root',
            children: [
              {
                id: '1',
                parentId: '0',
                title: 'Bookmarks Bar',
                children: [
                  {
                    id: 'bm-aws-billing',
                    parentId: '1',
                    title: 'Billing Management',
                    url: 'https://us-east-1.console.aws.amazon.com/costmanagement/home?region=us-east-1'
                  }
                ]
              },
              { id: '2', parentId: '0', title: 'Other Bookmarks', children: [] }
            ]
          }
        ]);

        render(<App />);
        const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

        // 1. Typing "billing" ranks Billing Management #1 with "Bookmark" badge (not "Tab")
        await act(async () => {
          fireEvent.change(input, { target: { value: 'billing' } });
        });

        expect(await screen.findByText('Billing Management')).toBeInTheDocument();
        expect(screen.getByText('Bookmark')).toBeInTheDocument();
        expect(screen.queryByText('Tab')).not.toBeInTheDocument();

        // 2. Typing "signin" collapses duplicate OAuth redirect URLs to a single History item
        await act(async () => {
          fireEvent.change(input, { target: { value: 'signin' } });
        });

        const signInRows = await screen.findAllByText('Amazon Web Services Sign-In');
        expect(signInRows).toHaveLength(1);
      } finally {
        chrome.history.search = originalHistorySearch;
      }
    });

    it('does not select or overwrite the first typed character when mount focus timers or window focus fire', async () => {
      vi.useFakeTimers();
      try {
        render(<App />);
        const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;
        const selectSpy = vi.spyOn(input, 'select');

        expect(document.activeElement).toBe(input);

        // User immediately types the first letter within 20ms of opening the new tab
        await act(async () => {
          vi.advanceTimersByTime(20);
          fireEvent.change(input, { target: { value: 'g' } });
          input.setSelectionRange(1, 1);
        });

        // 50ms, 150ms focus timers and async window focus event fire while user is typing
        await act(async () => {
          vi.advanceTimersByTime(200);
          window.dispatchEvent(new Event('focus'));
        });

        // Input text must NOT be selected (which would cause the next keystroke to erase 'g')
        expect(selectSpy).not.toHaveBeenCalled();
        expect(input.selectionStart).toBe(1);
        expect(input.selectionEnd).toBe(1);
        expect(input.value).toBe('g');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('P9 Audit Regressions: Async Races, Focus Redirect, IME, Action Commands & Fragments', () => {
    it('submits the latest typed query instead of executing a stale suggestion when Enter is pressed before async search resolves', async () => {
      const originalHistorySearch = chrome.history.search;
      const pendingSearch: {
        resolveSecond?: (items: chrome.history.HistoryItem[]) => void;
      } = {};

      chrome.history.search = vi.fn(
        (
          q: chrome.history.HistoryQuery,
          cb?: (results: chrome.history.HistoryItem[]) => void
        ) => {
          if (q.text === 'r') {
            const reddit = [
              {
                id: 'hist-reddit',
                url: 'https://www.reddit.com/',
                title: 'Reddit - Dive into anything',
                visitCount: 20,
                lastVisitTime: Date.now()
              }
            ];
            cb?.(reddit);
            return Promise.resolve(reddit);
          }
          if (q.text === 'react hooks') {
            return new Promise<chrome.history.HistoryItem[]>((resolve) => {
              pendingSearch.resolveSecond = (items) => {
                cb?.(items);
                resolve(items);
              };
            });
          }
          cb?.([]);
          return Promise.resolve([]);
        }
      ) as unknown as typeof chrome.history.search;

      try {
        vi.mocked(chrome.search.query).mockClear();
        vi.mocked(chrome.tabs.update).mockClear();

        render(<App />);
        const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

        // 1. Type "r" so suggestions[0] resolves to Reddit at selectedIndex 0
        await act(async () => {
          fireEvent.change(input, { target: { value: 'r' } });
        });
        expect(await screen.findByText('Reddit - Dive into anything')).toBeInTheDocument();

        // 2. Rapidly finish typing "react hooks" and press Enter BEFORE history.search("react hooks") resolves
        await act(async () => {
          fireEvent.change(input, { target: { value: 'react hooks' } });
          fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
        });

        // Must search for "react hooks", NOT navigate to stale Reddit suggestion
        expect(chrome.search.query).toHaveBeenCalledWith({
          text: 'react hooks',
          disposition: 'CURRENT_TAB'
        });
        expect(chrome.tabs.update).not.toHaveBeenCalledWith(
          1,
          expect.objectContaining({ url: 'https://www.reddit.com/' })
        );

        pendingSearch.resolveSecond?.([]);
      } finally {
        chrome.history.search = originalHistorySearch;
      }
    });

    it('ignores Enter, ArrowDown, Tab, and Escape while IME composition is active (isComposing / keyCode 229)', async () => {
      vi.mocked(chrome.search.query).mockClear();
      vi.mocked(chrome.tabs.update).mockClear();

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i) as HTMLInputElement;

      await act(async () => {
        fireEvent.change(input, { target: { value: 'nihongo' } });
      });

      // Composing Enter (confirming kanji in OS IME) must NOT submit or navigate
      await act(async () => {
        fireEvent.keyDown(input, {
          key: 'Enter',
          code: 'Enter',
          isComposing: true,
          keyCode: 229
        });
        fireEvent.keyDown(input, {
          key: 'Escape',
          code: 'Escape',
          isComposing: true,
          keyCode: 229
        });
      });

      expect(chrome.search.query).not.toHaveBeenCalled();
      expect(chrome.tabs.update).not.toHaveBeenCalled();
      expect(input.value).toBe('nihongo');
    });

    it('focus.js preserves windowId, openerTabId, and Tab Group membership, and falls back to location.replace if tabs.create fails', () => {
      const runFocusStub = new Function('chrome', 'window', focusScript);

      // Case 1: Grouped newtab in unfocused window 25 with openerTabId 7
      const createCalls: chrome.tabs.CreateProperties[] = [];
      const groupCalls: Array<{ groupId?: number; tabIds?: number | number[] }> = [];
      const removedTabIds: number[] = [];
      const replaceSpy = vi.fn();

      const fakeChromeSuccess = {
        runtime: {
          lastError: undefined,
          getURL: (p: string) => `chrome-extension://mock-extension-id/${p}`
        },
        tabs: {
          getCurrent: (cb: (t: Partial<chrome.tabs.Tab>) => void) =>
            cb({
              id: 50,
              windowId: 25,
              index: 3,
              openerTabId: 7,
              groupId: 4,
              active: true
            }),
          create: (
            props: chrome.tabs.CreateProperties,
            cb: (t?: Partial<chrome.tabs.Tab>) => void
          ) => {
            createCalls.push(props);
            cb({ id: 51, windowId: 25 });
          },
          group: (
            opts: { groupId?: number; tabIds?: number | number[] },
            cb: () => void
          ) => {
            groupCalls.push(opts);
            cb();
          },
          remove: (id: number, cb: () => void) => {
            removedTabIds.push(id);
            cb();
          }
        }
      };

      runFocusStub(fakeChromeSuccess, {
        close: vi.fn(),
        location: { replace: replaceSpy }
      });

      expect(createCalls).toEqual([
        {
          url: 'chrome-extension://mock-extension-id/command.html',
          active: true,
          index: 3,
          windowId: 25,
          openerTabId: 7
        }
      ]);
      expect(groupCalls).toEqual([{ groupId: 4, tabIds: [51] }]);
      expect(removedTabIds).toEqual([50]);
      expect(replaceSpy).not.toHaveBeenCalled();

      // Case 2: tabs.create fails with runtime.lastError -> must NOT close stub tab, falls back to location.replace
      const removedOnFail: number[] = [];
      const replaceOnFail = vi.fn();
      const fakeChromeFail = {
        runtime: {
          lastError: { message: 'Tab strip busy' },
          getURL: (p: string) => `chrome-extension://mock-extension-id/${p}`
        },
        tabs: {
          getCurrent: (cb: (t: Partial<chrome.tabs.Tab>) => void) =>
            cb({ id: 60, windowId: 25, index: 0, active: true }),
          create: (
            _props: chrome.tabs.CreateProperties,
            cb: (t?: Partial<chrome.tabs.Tab>) => void
          ) => cb(undefined),
          remove: (id: number, cb: () => void) => {
            removedOnFail.push(id);
            cb();
          }
        }
      };

      runFocusStub(fakeChromeFail, {
        close: vi.fn(),
        location: { replace: replaceOnFail }
      });

      expect(removedOnFail).toEqual([]);
      expect(replaceOnFail).toHaveBeenCalledWith(
        'chrome-extension://mock-extension-id/command.html'
      );
    });

    it('Close Duplicate Tabs protects bound Space tabs & distinct #/route SPA tabs, Sleep Tabs skips audible tabs, and Restore Tab handles empty session stack', async () => {
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        // Unbound Today's Tab at lower index duplicating a bound Space Tab at higher index
        {
          id: 2,
          windowId: 10,
          url: 'https://github.com/',
          title: 'GitHub Temp Duplicate',
          active: false
        } as chrome.tabs.Tab,
        // Bound Space Tab (must be protected!)
        {
          id: 3,
          windowId: 10,
          url: 'https://github.com',
          title: 'GitHub Bound Space Tab',
          active: false,
          audible: true
        } as chrome.tabs.Tab,
        // Two distinct hash-routed SPA pages (must NOT be treated as duplicates!)
        {
          id: 4,
          windowId: 10,
          url: 'https://app.example.com/#/inbox',
          title: 'App Inbox',
          active: false
        } as chrome.tabs.Tab,
        {
          id: 5,
          windowId: 10,
          url: 'https://app.example.com/#/settings',
          title: 'App Settings',
          active: false
        } as chrome.tabs.Tab
      ]);
      mockChrome.__setSessionStorage({
        bookmarkIdByTabId: { 3: 'bm-gh-space' }
      });

      vi.mocked(chrome.tabs.remove).mockClear();
      vi.mocked(chrome.tabs.discard).mockClear();

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      // 1. Close Duplicate Tabs closes unbound tab 2 while keeping bound tab 3 and distinct hash routes 4 & 5
      await act(async () => {
        fireEvent.change(input, { target: { value: '> close duplicate' } });
      });
      await act(async () => {
        fireEvent.click(await screen.findByText('Close Duplicate Tabs'));
      });

      expect(chrome.tabs.remove).toHaveBeenCalledTimes(1);
      expect(chrome.tabs.remove).toHaveBeenCalledWith(2);

      // 2. Sleep Inactive Background Tabs skips audible tab 3 and sleeps non-audible idle tabs 4 & 5
      await act(async () => {
        fireEvent.change(input, { target: { value: '> sleep' } });
      });
      await act(async () => {
        fireEvent.click(await screen.findByText('Sleep Inactive Background Tabs'));
      });

      expect(chrome.tabs.discard).not.toHaveBeenCalledWith(3);
      expect(chrome.tabs.discard).toHaveBeenCalledWith(4);
      expect(chrome.tabs.discard).toHaveBeenCalledWith(5);

      // 3. Reopen Last Closed Tab handles rejected chrome.sessions.restore() gracefully with a toast
      const origRestore = chrome.sessions.restore;
      chrome.sessions.restore = vi
        .fn()
        .mockRejectedValueOnce(new Error('There are no browser sessions to restore.'));
      try {
        await act(async () => {
          fireEvent.change(input, { target: { value: '> reopen last' } });
        });
        await act(async () => {
          fireEvent.click(await screen.findByText('Reopen Last Closed Tab'));
        });
        expect(
          await screen.findByText('No recently closed tabs to restore')
        ).toBeInTheDocument();
      } finally {
        chrome.sessions.restore = origRestore;
      }
    });

    it('Switch Space command passes windowId and activates the target space MRU tab when Side Panel is collapsed', async () => {
      await chrome.storage.local.set({
        spaces: [
          { id: 'home', name: 'Home' },
          { id: 'work', name: 'Work' }
        ],
        activeSpaceId: 'home',
        tabSpaceByTabId: {
          20: 'work',
          21: 'work'
        }
      });
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        {
          id: 20,
          windowId: 10,
          url: 'https://docs.example.com/older',
          title: 'Older Work Tab',
          active: false
        } as chrome.tabs.Tab,
        {
          id: 21,
          windowId: 10,
          url: 'https://docs.example.com/newer',
          title: 'Newer Work Tab',
          active: false
        } as chrome.tabs.Tab
      ]);
      // Side Panel is collapsed (openSidePanelWindowIds does not contain window 10)
      mockChrome.__setSessionStorage({
        openSidePanelWindowIds: [],
        tabLastActivatedAt: { 20: 1000, 21: 5000 }
      });

      vi.mocked(chrome.tabs.update).mockClear();
      vi.mocked(chrome.tabs.remove).mockClear();
      vi.mocked(chrome.runtime.sendMessage).mockClear();

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: '> Switch Space: Work' } });
      });
      await act(async () => {
        fireEvent.click(await screen.findByText('Switch Space: Work'));
      });

      expect((await chrome.storage.local.get(['activeSpaceId'])).activeSpaceId).toBe('work');
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'ACTIVATE_SPACE_MRU_TAB',
        spaceId: 'work',
        windowId: 10
      });
      // MRU tab 21 in Work space is activated directly and Command launcher tab 1 is closed
      expect(chrome.tabs.update).toHaveBeenCalledWith(21, { active: true });
      expect(chrome.tabs.remove).toHaveBeenCalledWith(1);
    });

    it('preserves distinct #fragment and #:~:text= bookmarks on the same base URL and does not hijack an open tab on a different #fragment', async () => {
      mockChrome.__setBookmarksTree([
        {
          id: '0',
          title: 'Root',
          children: [
            {
              id: '1',
              parentId: '0',
              title: 'Bookmarks Bar',
              children: [
                {
                  id: 'bm-rds-bhavkosh',
                  parentId: '1',
                  title: 'bhavkosh-db Database',
                  url: 'https://ap-south-1.console.aws.amazon.com/rds/home?region=ap-south-1#database:id=bhavkosh-db'
                },
                {
                  id: 'bm-hl-2',
                  parentId: '1',
                  title: 'Second Highlight Quote',
                  url: 'https://blog.example.com/post#:~:text=Second%20Highlight'
                }
              ]
            },
            { id: '2', parentId: '0', title: 'Other Bookmarks', children: [] }
          ]
        }
      ]);

      // Tab 2 has prod-db open on the same AWS RDS base URL; Tab 3 has the base blog post open
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          url: 'chrome-extension://mock-extension-id/command.html',
          title: 'Arctic Command',
          active: true
        } as chrome.tabs.Tab,
        {
          id: 2,
          windowId: 10,
          url: 'https://ap-south-1.console.aws.amazon.com/rds/home?region=ap-south-1#database:id=prod-db',
          title: 'prod-db Database',
          active: false
        } as chrome.tabs.Tab,
        {
          id: 3,
          windowId: 10,
          url: 'https://blog.example.com/post#:~:text=First%20Highlight',
          title: 'First Highlight Quote',
          active: false
        } as chrome.tabs.Tab
      ]);

      vi.mocked(chrome.tabs.update).mockClear();

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      // Second highlight bookmark is NOT hidden by open Tab 3 on the same article
      await act(async () => {
        fireEvent.change(input, { target: { value: 'Second Highlight' } });
      });
      expect(await screen.findByText('Second Highlight Quote')).toBeInTheDocument();

      // bhavkosh-db bookmark is NOT hidden by open Tab 2 (prod-db), and clicking it opens bhavkosh-db in Tab 1 instead of switching to prod-db Tab 2
      await act(async () => {
        fireEvent.change(input, { target: { value: 'bhavkosh' } });
      });
      const rdsRow = await screen.findByText('bhavkosh-db Database');
      expect(rdsRow).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(rdsRow);
      });

      expect(chrome.tabs.update).toHaveBeenCalledWith(1, {
        url: 'https://ap-south-1.console.aws.amazon.com/rds/home?region=ap-south-1#database:id=bhavkosh-db',
        active: true
      });
      expect(chrome.tabs.update).not.toHaveBeenCalledWith(2, { active: true });
    });

    it('clears stale Google suggestions when switching to an unrelated query and clamps selectedIndex when results shrink', async () => {
      let resolveUnrelatedFetch: ((val: Response) => void) | null = null;
      vi.mocked(globalThis.fetch)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ['quantum', ['quantum physics', 'quantum mechanics', 'quantum entanglement']]
        } as unknown as Response)
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveUnrelatedFetch = resolve;
            })
        );

      render(<App />);
      const input = screen.getByPlaceholderText(/type > for commands/i);

      await act(async () => {
        fireEvent.change(input, { target: { value: 'quantum' } });
      });
      expect(await screen.findByText('quantum entanglement')).toBeInTheDocument();

      // Move selection to the last Google suggestion (index 3)
      await act(async () => {
        fireEvent.keyDown(input, { key: 'ArrowUp', code: 'ArrowUp' });
      });

      // Switch to a completely unrelated query while network fetch is pending
      await act(async () => {
        fireEvent.change(input, { target: { value: 'pasta recipe' } });
      });

      // Stale "quantum *" suggestions must NOT bleed into "pasta recipe"
      expect(await screen.findByText('Search Web for "pasta recipe"')).toBeInTheDocument();
      expect(screen.queryByText('quantum physics')).not.toBeInTheDocument();
      expect(screen.queryByText('quantum entanglement')).not.toBeInTheDocument();

      await act(async () => {
        resolveUnrelatedFetch?.({
          ok: true,
          json: async () => ['pasta recipe', []]
        } as unknown as Response);
      });
    });
  });
});
