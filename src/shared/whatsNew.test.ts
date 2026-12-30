import { describe, it, expect, beforeEach } from 'vitest';
import {
  ARCTIC_RELEASES,
  LATEST_WHATS_NEW_VERSION,
  WHATS_NEW_LAST_SEEN_KEY,
  WHATS_NEW_UNREAD_VERSION_KEY,
  compareVersions,
  markWhatsNewAsSeen,
  normalizeUnreadWhatsNewVersion,
  reconcileWhatsNewVersionState
} from './whatsNew';
import { mockChrome } from '../test/setup';

describe("What's New version helpers and state reconciliation", () => {
  beforeEach(() => {
    mockChrome.__setLocalStorage({});
  });

  it('compares semantic version strings accurately', () => {
    expect(compareVersions('2.8.1', '2.8.0')).toBe(1);
    expect(compareVersions('2.8.0', '2.8.1')).toBe(-1);
    expect(compareVersions('2.10.0', '2.9.9')).toBe(1);
    expect(compareVersions('v2.8.1', '2.8.1')).toBe(0);
    expect(compareVersions('2.8', '2.8.0')).toBe(0);
    expect(compareVersions('3.0.0-beta.1', '2.9.5')).toBe(1);
  });

  it('keeps ARCTIC_RELEASES sorted in descending semantic version order', () => {
    expect(ARCTIC_RELEASES.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < ARCTIC_RELEASES.length; i++) {
      expect(
        compareVersions(ARCTIC_RELEASES[i - 1].version, ARCTIC_RELEASES[i].version)
      ).toBe(1);
    }
  });

  it('normalizes unread version values against lastSeenVersion', () => {
    expect(normalizeUnreadWhatsNewVersion(undefined)).toBeNull();
    expect(normalizeUnreadWhatsNewVersion(null)).toBeNull();
    expect(normalizeUnreadWhatsNewVersion('   ')).toBeNull();
    expect(normalizeUnreadWhatsNewVersion('2.8.1')).toBe('2.8.1');
    expect(normalizeUnreadWhatsNewVersion('2.8.1', '2.8.0')).toBe('2.8.1');
    expect(normalizeUnreadWhatsNewVersion('2.8.1', '2.8.1')).toBeNull();
    expect(normalizeUnreadWhatsNewVersion('2.8.0', '2.8.1')).toBeNull();
  });

  it('seeds baseline on fresh install without flagging an unread dot', async () => {
    await reconcileWhatsNewVersionState({ reason: 'install' }, '2.8.1');

    const stored = mockChrome.__getLocalStorage();
    expect(stored[WHATS_NEW_LAST_SEEN_KEY]).toBe('2.8.1');
    expect(stored[WHATS_NEW_UNREAD_VERSION_KEY]).toBeNull();
  });

  it('flags whatsNewUnreadVersion on extension update from an older version', async () => {
    await reconcileWhatsNewVersionState(
      { reason: 'update', previousVersion: '2.8.0' },
      '2.8.1'
    );

    const stored = mockChrome.__getLocalStorage();
    expect(stored[WHATS_NEW_LAST_SEEN_KEY]).toBe('2.8.0');
    expect(stored[WHATS_NEW_UNREAD_VERSION_KEY]).toBe('2.8.1');
  });

  it('does not trigger a false-positive dot on a silent hotfix when latest documented release was already seen', async () => {
    mockChrome.__setLocalStorage({
      [WHATS_NEW_LAST_SEEN_KEY]: '2.9.0',
      [WHATS_NEW_UNREAD_VERSION_KEY]: null
    });

    // Extension hotfix bumps manifest from 2.9.0 -> 2.9.1 without a new 2.9.1 What's New entry
    await reconcileWhatsNewVersionState(
      { reason: 'update', previousVersion: '2.9.0' },
      '2.9.0'
    );

    const stored = mockChrome.__getLocalStorage();
    expect(stored[WHATS_NEW_UNREAD_VERSION_KEY]).toBeNull();
  });

  it('still flags unread release notes when jumping across multiple versions into a hotfix', async () => {
    mockChrome.__setLocalStorage({
      [WHATS_NEW_LAST_SEEN_KEY]: '2.8.1',
      [WHATS_NEW_UNREAD_VERSION_KEY]: null
    });

    // User skipped 2.9.0 and jumped straight from 2.8.1 -> 2.9.1 while latest entry is 2.9.0
    await reconcileWhatsNewVersionState(
      { reason: 'update', previousVersion: '2.8.1' },
      '2.9.0'
    );

    const stored = mockChrome.__getLocalStorage();
    expect(stored[WHATS_NEW_UNREAD_VERSION_KEY]).toBe('2.9.0');
  });

  it('reconciles startup / unpacked reload only when a prior seen baseline exists', async () => {
    // Empty storage without install/update reason -> untouched
    await reconcileWhatsNewVersionState(undefined, '2.8.1');
    expect(mockChrome.__getLocalStorage()[WHATS_NEW_UNREAD_VERSION_KEY]).toBeUndefined();

    // Existing older baseline -> promotes unread
    mockChrome.__setLocalStorage({
      [WHATS_NEW_LAST_SEEN_KEY]: '2.8.0'
    });
    await reconcileWhatsNewVersionState(undefined, '2.8.1');
    expect(mockChrome.__getLocalStorage()[WHATS_NEW_UNREAD_VERSION_KEY]).toBe('2.8.1');
  });

  it('marks What’s New as seen without downgrading a newer recorded baseline', async () => {
    mockChrome.__setLocalStorage({
      [WHATS_NEW_LAST_SEEN_KEY]: '2.8.0',
      [WHATS_NEW_UNREAD_VERSION_KEY]: LATEST_WHATS_NEW_VERSION
    });

    await markWhatsNewAsSeen(LATEST_WHATS_NEW_VERSION);
    expect(mockChrome.__getLocalStorage()[WHATS_NEW_LAST_SEEN_KEY]).toBe(
      LATEST_WHATS_NEW_VERSION
    );
    expect(mockChrome.__getLocalStorage()[WHATS_NEW_UNREAD_VERSION_KEY]).toBeNull();

    // Calling with an older version string keeps the higher baseline
    await markWhatsNewAsSeen('2.7.0');
    expect(mockChrome.__getLocalStorage()[WHATS_NEW_LAST_SEEN_KEY]).toBe(
      LATEST_WHATS_NEW_VERSION
    );
  });
});
