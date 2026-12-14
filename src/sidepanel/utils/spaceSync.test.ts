import { describe, it, expect } from 'vitest';
import { mockChrome } from '../../test/setup';
import { reconcileSyncedSpacesInBackground } from './spaceSync';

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
});
