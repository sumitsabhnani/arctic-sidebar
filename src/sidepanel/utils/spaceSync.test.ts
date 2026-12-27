import { describe, it, expect, vi } from 'vitest';
import { mockChrome } from '../../test/setup';
import {
  mergeRemoteSyncedSpaces,
  parseSyncedSpaces,
  reconcileSyncedSpacesInBackground,
  toSyncedSpaces
} from './spaceSync';

describe('spaceSync background reconciliation', () => {
  it('reconciles remote storage.sync space renames into storage.local and Arctic folders without touching external bookmark folders', async () => {
    mockChrome.__setBookmarksTree([
      {
        id: '0',
        title: 'Root',
        children: [
          {
            id: '1',
            title: 'Bookmarks Bar',
            children: [
              {
                id: 'ext-ws',
                title: 'External Client Folder',
                children: []
              }
            ]
          },
          {
            id: '2',
            title: 'Other Bookmarks',
            children: [
              {
                id: '10',
                title: 'Arctic',
                children: [
                  { id: '12', title: 'Home', children: [] },
                  { id: '20', title: 'Work', children: [] }
                ]
              }
            ]
          }
        ]
      }
    ]);

    mockChrome.__setLocalStorage({
      spaces: [
        { id: 'home', name: 'Home', folderId: '12', quickAccessFolderId: '11', icon: 'home' },
        { id: 'space-20', name: 'Work', folderId: '20', quickAccessFolderId: '21', icon: 'briefcase' },
        { id: 'space-ext', name: 'Client', folderId: 'ext-ws', icon: 'folder' }
      ],
      spacesUpdatedAt: 100,
      activeSpaceId: 'space-20',
      tabSpaceByTabId: { 42: 'space-20' }
    });

    mockChrome.__setSyncStorage({
      spaces: [
        { id: 'home', name: 'Main', icon: 'home', prevName: 'Home' },
        { id: 'space-remote-work', name: 'Engineering', icon: 'code', prevName: 'Work' },
        { id: 'space-ext', name: 'Acme Client', icon: 'briefcase', prevName: 'Client' }
      ],
      spacesUpdatedAt: 500
    });

    const updated = await reconcileSyncedSpacesInBackground();
    expect(updated).toBe(true);

    const local = mockChrome.__getLocalStorage();
    expect(local.spacesUpdatedAt).toBe(500);
    expect(local.activeSpaceId).toBe('space-remote-work');
    expect((local.tabSpaceByTabId as Record<number, string>)[42]).toBe('space-remote-work');
    expect(local.spaces).toEqual([
      expect.objectContaining({ id: 'home', name: 'Main', folderId: '12' }),
      expect.objectContaining({ id: 'space-remote-work', name: 'Engineering', folderId: '20' }),
      expect.objectContaining({ id: 'space-ext', name: 'Acme Client', folderId: 'ext-ws' })
    ]);

    // Arctic-owned folders renamed, external Bookmarks Bar folder title preserved
    const arcticChildren = await chrome.bookmarks.getChildren('10');
    expect(arcticChildren.map((c) => c.title)).toEqual(['Main', 'Engineering']);
    const [extSub] = await chrome.bookmarks.getSubTree('ext-ws');
    expect(extSub.title).toBe('External Client Folder');
  });

  it('matches exact IDs before prevName/name fallbacks so chain renames cannot steal another space folderId', () => {
    const result = mergeRemoteSyncedSpaces({
      localSpaces: [
        { id: 'home', name: 'Home', folderId: '12', quickAccessFolderId: '11', icon: 'home' },
        {
          id: 'space-b',
          name: 'Engineering',
          folderId: '30',
          quickAccessFolderId: '31',
          icon: 'code'
        }
      ],
      remoteSpaces: [
        { id: 'home', name: 'Home', icon: 'home' },
        // Earlier new remote space now named 'Engineering' (prevName 'Alpha')
        { id: 'space-a', name: 'Engineering', prevName: 'Alpha', icon: 'briefcase' },
        // Later remote space with exact ID 'space-b' renamed from 'Engineering' -> 'Platform'
        { id: 'space-b', name: 'Platform', prevName: 'Engineering', icon: 'code' }
      ]
    });

    expect(result.mergedSpaces).toEqual([
      expect.objectContaining({ id: 'home', name: 'Home', folderId: '12' }),
      expect.objectContaining({ id: 'space-a', name: 'Engineering', folderId: '' }),
      expect.objectContaining({ id: 'space-b', name: 'Platform', folderId: '30' })
    ]);
    expect(result.renamedLocalFolders).toEqual([{ folderId: '30', newTitle: 'Platform' }]);
    expect(result.idRedirects).toEqual({});
    expect(result.allMatchedWithFolderIds).toBe(false);
  });

  it('normalizes empty non-Home space names to Untitled in toSyncedSpaces so parseSyncedSpaces never drops them', () => {
    const synced = toSyncedSpaces([
      { id: 'home', name: '   ', folderId: '12', icon: 'home' },
      { id: 'space-empty', name: '   ', folderId: '20', icon: 'folder' }
    ]);
    expect(synced).toEqual([
      { id: 'home', name: 'Home', icon: 'home' },
      { id: 'space-empty', name: 'Untitled', icon: 'folder' }
    ]);
    expect(parseSyncedSpaces(synced)).toHaveLength(2);
  });

  it('uses shallow chrome.bookmarks.get instead of full-tree getSubTree when available during background reconciliation', async () => {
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
                children: [{ id: '12', title: 'Home', children: [] }]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({
      spaces: [{ id: 'home', name: 'Home', folderId: '12', icon: 'home' }],
      spacesUpdatedAt: 10
    });
    mockChrome.__setSyncStorage({
      spaces: [{ id: 'home', name: 'Basecamp', prevName: 'Home', icon: 'home' }],
      spacesUpdatedAt: 20
    });

    const getSpy = vi.fn(async (id: string) => {
      if (id === '12') return [{ id: '12', parentId: '10', title: 'Home' }];
      if (id === '10') return [{ id: '10', parentId: '2', title: 'Arctic' }];
      return [];
    });
    const origGet = (chrome.bookmarks as unknown as Record<string, unknown>).get;
    (chrome.bookmarks as unknown as Record<string, unknown>).get = getSpy;
    vi.mocked(chrome.bookmarks.getSubTree).mockClear();

    try {
      const updated = await reconcileSyncedSpacesInBackground();
      expect(updated).toBe(true);
      expect(getSpy).toHaveBeenCalledWith('12');
      expect(getSpy).toHaveBeenCalledWith('10');
      expect(chrome.bookmarks.getSubTree).not.toHaveBeenCalled();
    } finally {
      (chrome.bookmarks as unknown as Record<string, unknown>).get = origGet;
    }
  });
});
