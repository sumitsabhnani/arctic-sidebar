import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useBookmarks } from './useBookmarks';
import { mockChrome } from '../../test/setup';

describe('useBookmarks hook', () => {
  beforeEach(() => {
    mockChrome.__resetAll();
  });

  it('initializes default folder hierarchy and keeps only 1 default space (Home) on fresh install', async () => {
    const { result } = renderHook(() => useBookmarks());

    // Wait until loading completes
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.spaces.length).toBe(1);
    expect(result.current.spaces.map((s) => s.name)).toEqual(['Home']);
    expect(result.current.activeSpaceId).toBe('home');
    expect(result.current.quickAccessNode).toBeDefined();
    expect(result.current.workspaceNode).toBeDefined();
  });

  it('migrates legacy "Workspace" folder to "Home" automatically', async () => {
    // Seed tree with legacy 'Workspace'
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
                title: 'Arctic Sidebar',
                children: [
                  { id: '11', title: 'Quick Access', children: [] },
                  { id: '12', title: 'Workspace', children: [] }
                ]
              }
            ]
          }
        ]
      }
    ]);

    renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Check that bookmark title was renamed to Home and root normalized to Arctic
    const tree = mockChrome.__getBookmarksTree();
    const otherBookmarks = tree[0].children?.find((c) => c.id === '2');
    const arctic = otherBookmarks?.children?.find((c) => c.title === 'Arctic');
    expect(arctic).toBeDefined();
    const home = arctic?.children?.find((c) => c.id === '12');
    expect(home?.title).toBe('Home');
  });

  it('automatically deduplicates, merges, and cleans up messy/duplicate folders in Arctic bookmarks', async () => {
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
                title: 'Arctic Sidebar',
                children: [
                  {
                    id: '11',
                    title: 'Quick Access',
                    children: [{ id: '111', title: 'Gmail', url: 'https://mail.google.com/' }]
                  },
                  {
                    id: '12',
                    title: 'Quick Access',
                    children: [
                      { id: '121', title: 'Gmail', url: 'https://mail.google.com/' },
                      { id: '122', title: 'GitHub', url: 'https://github.com/' }
                    ]
                  },
                  {
                    id: '13',
                    title: 'Home',
                    children: [{ id: '131', title: 'SnapTrade', url: 'https://snaptrade.com/' }]
                  },
                  {
                    id: '14',
                    title: 'Workspace',
                    children: [{ id: '141', title: 'Sheets', children: [{ id: '142', title: 'Budget', url: 'https://docs.google.com/spreadsheets' }] }]
                  },
                  {
                    id: '20',
                    title: 'Learning',
                    children: [{ id: '201', title: 'Course 1', url: 'https://example.com/course1' }]
                  },
                  { id: '21', title: 'Quick Access (Learning)', children: [] },
                  { id: '22', title: 'Quick Access (Learning)', children: [{ id: '221', title: 'Docs', url: 'https://docs.example.com' }] },
                  { id: '30', title: 'Work', children: [] },
                  { id: '31', title: 'Work', children: [] },
                  { id: '32', title: 'Work', children: [] },
                  { id: '33', title: 'Quick Access (Work)', children: [] },
                  { id: '34', title: 'Quick Access (Work)', children: [] },
                  { id: '40', title: 'Personal', children: [] },
                  { id: '41', title: 'Personal', children: [] }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const tree = mockChrome.__getBookmarksTree();
    const otherBookmarks = tree[0].children?.find((c) => c.id === '2');
    const arctic = otherBookmarks?.children?.find((c) => c.title === 'Arctic');
    expect(arctic).toBeDefined();

    const folderTitles = (arctic?.children || []).map((c) => c.title);
    // Under Arctic root, only space folders remain (Home and Learning)!
    // Root-level Quick Access and Quick Access (Learning) are migrated into Home/Quick Access and Learning/Quick Access,
    // and all 4x empty Work / Quick Access (Work) / Personal folders are removed!
    expect(folderTitles).toEqual(['Home', 'Learning']);

    // Verify Learning space was automatically discovered and appears in spaces!
    expect(result.current.spaces.map((s) => s.name)).toEqual(['Home', 'Learning']);

    // Verify Home / Quick Access merged both Gmail and GitHub without duplicating Gmail
    const qaUrls = (result.current.quickAccessNode?.children || []).map((c) => c.url);
    expect(qaUrls).toEqual(['https://mail.google.com/', 'https://github.com/']);

    // Verify Home merged both SnapTrade and Sheets subfolder from Workspace, plus its Quick Access child folder
    const homeTitles = (result.current.workspaceNode?.children || []).map((c) => c.title);
    expect(homeTitles).toContain('Quick Access');
    expect(homeTitles).toContain('SnapTrade');
    expect(homeTitles).toContain('Sheets');

    // Verify Learning / Quick Access received the Docs bookmark from Quick Access (Learning)
    const learningFolder = arctic?.children?.find((c) => c.title === 'Learning');
    const learningQa = learningFolder?.children?.find((c) => c.title === 'Quick Access');
    expect(learningQa).toBeDefined();
    expect((learningQa?.children || []).map((c) => c.url)).toEqual(['https://docs.example.com']);
  });

  it('allows creating, renaming, and deleting spaces (positive and negative)', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Positive: Create a new Space "Study"
    await act(async () => {
      await result.current.createSpace('Study', 'book');
    });

    expect(result.current.spaces.some((s) => s.name === 'Study')).toBe(true);
    const studySpace = result.current.spaces.find((s) => s.name === 'Study')!;
    expect(result.current.activeSpaceId).toBe(studySpace.id);

    // Positive: Rename space
    await act(async () => {
      await result.current.renameSpace(studySpace.id, 'Advanced Study');
    });
    expect(result.current.spaces.find((s) => s.id === studySpace.id)?.name).toBe('Advanced Study');

    // Negative: Creating empty space does nothing
    const countBefore = result.current.spaces.length;
    await act(async () => {
      await result.current.createSpace('   ');
    });
    expect(result.current.spaces.length).toBe(countBefore);

    // Positive: Delete space
    await act(async () => {
      await result.current.deleteSpace(studySpace.id);
    });
    expect(result.current.spaces.some((s) => s.id === studySpace.id)).toBe(false);

    // Negative: Cannot delete when only 1 space remains
    // First remove other spaces until only 1 remains
    while (result.current.spaces.length > 1) {
      const spaceToDelete = result.current.spaces[result.current.spaces.length - 1];
      await act(async () => {
        await result.current.deleteSpace(spaceToDelete.id);
      });
    }
    expect(result.current.spaces.length).toBe(1);
    const lastSpaceId = result.current.spaces[0].id;
    await act(async () => {
      await result.current.deleteSpace(lastSpaceId);
    });
    expect(result.current.spaces.length).toBe(1);
    expect(result.current.spaces[0].id).toBe(lastSpaceId);
  });

  it('switches active space and loads its folder contents', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Create Work space
    await act(async () => {
      await result.current.createSpace('Work', 'briefcase');
    });

    const workSpace = result.current.spaces.find((s) => s.name === 'Work');
    expect(workSpace).toBeDefined();

    await act(async () => {
      await result.current.selectSpace(workSpace!.id);
    });

    expect(result.current.activeSpaceId).toBe(workSpace!.id);
    expect(result.current.activeFolderIds.workspaceId).toBe(workSpace!.folderId);
    expect(result.current.activeFolderIds.quickAccessId).toBe(workSpace!.quickAccessFolderId);
    const homeSpace = result.current.spaces.find((s) => s.id === 'home');
    expect(result.current.activeFolderIds.quickAccessId).not.toBe(homeSpace?.quickAccessFolderId);
  });

  it('supports moving bookmarks or folders to another space root (moveNodeToSpace)', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Create Work space
    await act(async () => {
      await result.current.createSpace('Work', 'briefcase');
    });

    const homeFolderId = result.current.activeFolderIds.workspaceId!;
    const workSpace = result.current.spaces.find((s) => s.name === 'Work')!;

    // Create a bookmark in Home
    await act(async () => {
      await result.current.createBookmark(homeFolderId, 'Test Doc', 'https://docs.google.com');
    });

    const matches = await mockChrome.bookmarks.search('Test Doc');
    expect(matches.length).toBe(1);
    const bookmarkId = matches[0].id;
    expect(matches[0].parentId).toBe(homeFolderId);

    // Move to Work space
    await act(async () => {
      await result.current.moveNodeToSpace(bookmarkId, workSpace.folderId);
    });

    const moved = await mockChrome.bookmarks.getSubTree(bookmarkId);
    expect(moved[0].parentId).toBe(workSpace.folderId);
  });

  it('automatically discovers existing Space folders under Arctic root on reinstall and nests Quick Access under each Space folder', async () => {
    // Seed existing Arctic folder with user spaces (e.g. Learning and Links)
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
                  { id: '11', title: 'Quick Access', children: [{ id: '111', title: 'Gmail', url: 'https://mail.google.com' }] },
                  { id: '12', title: 'Home', children: [] },
                  { id: '20', title: 'Learning', children: [{ id: '201', title: 'Jira', url: 'https://jira.com' }] },
                  { id: '21', title: 'Quick Access (Learning)', children: [] }
                ]
              }
            ]
          }
        ]
      }
    ]);

    // Ensure storage.local is completely empty as happens after uninstalling an extension
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Both Home and Learning spaces are automatically discovered from Arctic root folders
    expect(result.current.spaces.map((s) => s.name)).toEqual(['Home', 'Learning']);
    const homeSpace = result.current.spaces.find((s) => s.name === 'Home')!;
    const learningSpace = result.current.spaces.find((s) => s.name === 'Learning')!;
    expect(learningSpace.folderId).toBe('20');
    expect(learningSpace.quickAccessFolderId).not.toBe(homeSpace.quickAccessFolderId);

    // Switch to Learning space and verify its bookmarks and separate Quick Access
    await act(async () => {
      await result.current.selectSpace(learningSpace.id);
    });
    expect(result.current.workspaceNode?.children?.some((c) => c.title === 'Jira')).toBe(true);
    expect(result.current.quickAccessNode?.children?.length).toBe(0);
  });

  it('cleans up empty legacy Work and Personal space folders on fresh/reinstalled startup and allows deleting any remaining spaces', async () => {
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
                  { id: '11', title: 'Quick Access', children: [] },
                  { id: '12', title: 'Home', children: [] },
                  { id: '20', title: 'Work', children: [] },
                  { id: '21', title: 'Quick Access (Work)', children: [] },
                  { id: '30', title: 'Personal', children: [] },
                  { id: '31', title: 'Quick Access (Personal)', children: [] }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Empty legacy Work & Personal folders are automatically removed, leaving only Home
    expect(result.current.spaces.length).toBe(1);
    expect(result.current.spaces[0].name).toBe('Home');
  });

  it('toggles folder collapse (folders default to closed/collapsed, first toggle expands to false) and persists in storage.local', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.collapsedFolderIds['test-folder-1']).toBeUndefined();

    // First toggle opens the folder (sets collapsed = false)
    await act(async () => {
      result.current.toggleFolderCollapse('test-folder-1');
    });

    expect(result.current.collapsedFolderIds['test-folder-1']).toBe(false);
    expect(mockChrome.__getLocalStorage()['collapsedFolderIds']).toEqual({ 'test-folder-1': false });

    // Second toggle closes the folder (sets collapsed = true)
    await act(async () => {
      result.current.toggleFolderCollapse('test-folder-1');
    });
    expect(result.current.collapsedFolderIds['test-folder-1']).toBe(true);
  });

  it('createSpace nests Quick Access subfolder directly inside the created space folder and avoids root-level QA folders', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Create a new space named "Projects" with icon "code"
    await act(async () => {
      await result.current.createSpace('Projects', 'code');
    });

    const projectSpace = result.current.spaces.find((s) => s.name === 'Projects');
    expect(projectSpace).toBeDefined();
    expect(projectSpace?.icon).toBe('code');

    // Inspect the actual Chrome bookmarks tree
    const tree = mockChrome.__getBookmarksTree();
    const otherBookmarks = tree[0].children?.find((c) => c.id === '2');
    const arctic = otherBookmarks?.children?.find((c) => c.title === 'Arctic');
    expect(arctic).toBeDefined();

    // The Arctic root should only contain space folders (Home and Projects), NOT a root-level Quick Access (Projects)
    const arcticChildTitles = (arctic?.children || []).map((c) => c.title);
    expect(arcticChildTitles).toContain('Projects');
    expect(arcticChildTitles.some((t) => t.toLowerCase().includes('quick access'))).toBe(false);

    // Inside the Projects folder, there must be a nested Quick Access subfolder
    const projectsFolder = arctic?.children?.find((c) => c.title === 'Projects');
    expect(projectsFolder).toBeDefined();
    const nestedQa = projectsFolder?.children?.find((c) => c.title === 'Quick Access');
    expect(nestedQa).toBeDefined();
    expect(projectSpace?.quickAccessFolderId).toBe(nestedQa?.id);
    expect(projectSpace?.folderId).toBe(projectsFolder?.id);
  });

  it('deleteSpace deletes the space folder and its nested Quick Access folder completely', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Create space "Design"
    await act(async () => {
      await result.current.createSpace('Design', 'sparkles');
    });

    const designSpace = result.current.spaces.find((s) => s.name === 'Design')!;
    expect(designSpace).toBeDefined();
    const designFolderId = designSpace.folderId;
    const designQaId = designSpace.quickAccessFolderId;

    // Delete "Design" space
    await act(async () => {
      await result.current.deleteSpace(designSpace.id);
    });

    // Verify it was removed from spaces state and fallback to Home
    expect(result.current.spaces.some((s) => s.name === 'Design')).toBe(false);
    expect(result.current.activeSpaceId).toBe('home');

    // Verify both Design folder and nested QA folder were removed from Chrome bookmarks
    const tree = mockChrome.__getBookmarksTree();
    const otherBookmarks = tree[0].children?.find((c) => c.id === '2');
    const arctic = otherBookmarks?.children?.find((c) => c.title === 'Arctic');
    const designNode = arctic?.children?.find((c) => c.id === designFolderId);
    expect(designNode).toBeUndefined();

    const qaMatches = await mockChrome.bookmarks.search('Quick Access');
    expect(qaMatches.some((m) => m.id === designQaId)).toBe(false);
  });

  it('createFolder reuses existing Quick Access subfolder rather than duplicating it', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const homeFolderId = result.current.activeFolderIds.workspaceId!;

    // Count Quick Access folders before
    const treeBefore = mockChrome.__getBookmarksTree();
    const otherBookmarksBefore = treeBefore[0].children?.find((c) => c.id === '2');
    const arcticBefore = otherBookmarksBefore?.children?.find((c) => c.title === 'Arctic');
    const homeBefore = arcticBefore?.children?.find((c) => c.id === homeFolderId);
    const qaCountBefore = (homeBefore?.children || []).filter((c) => c.title === 'Quick Access').length;
    expect(qaCountBefore).toBe(1);

    // Attempt to create another folder named "Quick Access" inside Home
    await act(async () => {
      await result.current.createFolder(homeFolderId, 'Quick Access');
    });

    // Should still have only 1 Quick Access folder inside Home
    const treeAfter = mockChrome.__getBookmarksTree();
    const otherBookmarksAfter = treeAfter[0].children?.find((c) => c.id === '2');
    const arcticAfter = otherBookmarksAfter?.children?.find((c) => c.title === 'Arctic');
    const homeAfter = arcticAfter?.children?.find((c) => c.id === homeFolderId);
    const qaCountAfter = (homeAfter?.children || []).filter((c) => c.title === 'Quick Access').length;
    expect(qaCountAfter).toBe(1);
  });

  it('automatically recovers an orphaned Quick Access (<Space>) by creating the Space folder and moving bookmarks', async () => {
    // Seed tree with an orphaned "Quick Access (Cooking)" with bookmarks but no "Cooking" folder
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
                  { id: '11', title: 'Quick Access', children: [] },
                  { id: '12', title: 'Home', children: [] },
                  {
                    id: '30',
                    title: 'Quick Access (Cooking)',
                    children: [
                      { id: '301', title: 'NYT Cooking', url: 'https://cooking.nytimes.com' },
                      { id: '302', title: 'Bon Appetit', url: 'https://bonappetit.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // A "Cooking" space should have been recovered and discovered
    expect(result.current.spaces.map((s) => s.name)).toEqual(['Home', 'Cooking']);
    const cookingSpace = result.current.spaces.find((s) => s.name === 'Cooking')!;
    expect(cookingSpace).toBeDefined();

    // Switch to Cooking space and verify its quick access bookmarks
    await act(async () => {
      await result.current.selectSpace(cookingSpace.id);
    });

    const qaUrls = (result.current.quickAccessNode?.children || []).map((c) => c.url);
    expect(qaUrls).toEqual(['https://cooking.nytimes.com', 'https://bonappetit.com']);

    // Check tree structure: "Quick Access (Cooking)" at root is gone, replaced by Cooking/Quick Access
    const tree = mockChrome.__getBookmarksTree();
    const otherBookmarks = tree[0].children?.find((c) => c.id === '2');
    const arctic = otherBookmarks?.children?.find((c) => c.title === 'Arctic');
    expect(arctic?.children?.some((c) => c.title === 'Quick Access (Cooking)')).toBe(false);
    const cookingFolder = arctic?.children?.find((c) => c.title === 'Cooking');
    expect(cookingFolder).toBeDefined();
    expect(cookingFolder?.children?.some((c) => c.title === 'Quick Access')).toBe(true);
  });

  it('infers appropriate icons for automatically discovered space folders', async () => {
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
                  { id: '11', title: 'Quick Access', children: [] },
                  { id: '12', title: 'Home', children: [] },
                  { id: '20', title: 'Dev Code', children: [{ id: '201', title: 'b1', url: 'https://dev.com' }] },
                  { id: '30', title: 'Study Research', children: [{ id: '301', title: 'b2', url: 'https://edu.com' }] },
                  { id: '40', title: 'Work Office', children: [{ id: '401', title: 'b3', url: 'https://work.com' }] },
                  { id: '50', title: 'Personal Vault', children: [{ id: '501', title: 'b4', url: 'https://personal.com' }] },
                  { id: '60', title: 'Misc', children: [{ id: '601', title: 'b5', url: 'https://misc.com' }] }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const spaceIcons = result.current.spaces.reduce<Record<string, string | undefined>>((acc, s) => {
      acc[s.name] = s.icon;
      return acc;
    }, {});

    expect(spaceIcons['Home']).toBe('home');
    expect(spaceIcons['Dev Code']).toBe('code');
    expect(spaceIcons['Study Research']).toBe('book');
    expect(spaceIcons['Work Office']).toBe('briefcase');
    expect(spaceIcons['Personal Vault']).toBe('user');
    expect(spaceIcons['Misc']).toBe('folder');
  });

  it('does NOT create a Development folder or sample links on fresh install', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const homeChildren = result.current.workspaceNode?.children || [];
    const devFolder = homeChildren.find(
      (c) => c.title.toLowerCase() === 'development' || c.title.toLowerCase() === 'tailwind css docs'
    );
    expect(devFolder).toBeUndefined();
  });

  it('moveBookmarks moves multiple bookmarks into target folder', async () => {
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
                  { id: '11', title: 'Quick Access', children: [] },
                  {
                    id: '12',
                    title: 'Home',
                    children: [
                      { id: 'b1', title: 'Link 1', url: 'https://example1.com' },
                      { id: 'b2', title: 'Link 2', url: 'https://example2.com' },
                      {
                        id: 'targetFolder',
                        title: 'Target Folder',
                        children: []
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

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.moveBookmarks(['b1', 'b2'], 'targetFolder');
    });

    const tree = mockChrome.__getBookmarksTree();
    const otherBookmarks = tree[0].children?.find((c) => c.id === '2');
    const arctic = otherBookmarks?.children?.find((c) => c.id === '10');
    const home = arctic?.children?.find((c) => c.id === '12');
    const targetFolder = home?.children?.find((c) => c.id === 'targetFolder');

    expect(targetFolder?.children?.map((c) => c.id)).toContain('b1');
    expect(targetFolder?.children?.map((c) => c.id)).toContain('b2');
  });

  it('preserves Scratchpad Backup bookmark under Arctic and ignores its bookmark change events', async () => {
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
                    url: 'https://arctic.local/scratchpad#initial%20note'
                  },
                  {
                    id: '12',
                    title: 'Home',
                    children: [
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'b1', title: 'Example', url: 'https://example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);

    renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Scratchpad Backup bookmark should remain untouched under Arctic (not moved into Home)
    const treeBefore = mockChrome.__getBookmarksTree();
    const arcticBefore = treeBefore[0].children?.find((c) => c.id === '2')?.children?.find((c) => c.id === '10');
    expect(arcticBefore?.children?.some((c) => c.id === 'bm-scratch')).toBe(true);

    vi.mocked(chrome.bookmarks.getTree).mockClear();

    // Updating the Scratchpad Backup bookmark URL should NOT trigger loadBookmarks (getTree)
    await act(async () => {
      await chrome.bookmarks.update('bm-scratch', {
        url: 'https://arctic.local/scratchpad#updated%20note'
      });
    });

    expect(chrome.bookmarks.getTree).not.toHaveBeenCalled();
  });

  it('exposes allSpaceBookmarkNodes ordered with the active Space first and reorders on selectSpace', async () => {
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
                      {
                        id: '11',
                        title: 'Quick Access',
                        children: [{ id: 'bm-home-qa', title: 'Gmail', url: 'https://gmail.com' }]
                      },
                      { id: 'bm-home', title: 'Home Doc', url: 'https://docs.google.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: 'bm-work-qa', title: 'Linear', url: 'https://linear.app' }]
                      },
                      { id: 'bm-work', title: 'Datadog', url: 'https://datadoghq.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Initially Home ('11', '12') is first, followed by Work ('21', '20')
    expect(result.current.allSpaceBookmarkNodes.map((n) => n.id)).toEqual(['11', '12', '21', '20']);

    const workSpace = result.current.spaces.find((s) => s.name === 'Work')!;
    expect(workSpace).toBeDefined();

    // Switch active space to Work
    await act(async () => {
      await result.current.selectSpace(workSpace.id);
    });

    // Now Work ('21', '20') is prioritized ahead of Home ('11', '12')
    expect(result.current.allSpaceBookmarkNodes.map((n) => n.id)).toEqual(['21', '20', '11', '12']);
  });

  it('removeBookmarkOrFolder cleans up persistedBindingsByBookmarkId for both single bookmarks and nested folders', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'bm-single', title: 'Single Link', url: 'https://single.com' },
                      { id: 'bm-keep', title: 'Keep Link', url: 'https://keep.com' },
                      {
                        id: 'folder-nested',
                        title: 'Nested Folder',
                        children: [
                          { id: 'bm-child-1', title: 'Child 1', url: 'https://child1.com' },
                          {
                            id: 'subfolder',
                            title: 'Subfolder',
                            children: [
                              { id: 'bm-child-2', title: 'Child 2', url: 'https://child2.com' }
                            ]
                          }
                        ]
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

    mockChrome.__setLocalStorage({
      persistedBindingsByBookmarkId: {
        'bm-single': {
          bookmarkId: 'bm-single',
          originalUrl: 'https://single.com',
          currentUrl: 'https://single.com/page',
          currentTitle: 'Single',
          isNavigatedAway: true,
          updatedAt: 1
        },
        'bm-child-1': {
          bookmarkId: 'bm-child-1',
          originalUrl: 'https://child1.com',
          currentUrl: 'https://child1.com/a',
          currentTitle: 'Child 1',
          isNavigatedAway: true,
          updatedAt: 1
        },
        'bm-child-2': {
          bookmarkId: 'bm-child-2',
          originalUrl: 'https://child2.com',
          currentUrl: 'https://child2.com/b',
          currentTitle: 'Child 2',
          isNavigatedAway: true,
          updatedAt: 1
        },
        'bm-keep': {
          bookmarkId: 'bm-keep',
          originalUrl: 'https://keep.com',
          currentUrl: 'https://keep.com/x',
          currentTitle: 'Keep',
          isNavigatedAway: true,
          updatedAt: 1
        }
      }
    });

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Remove single bookmark
    await act(async () => {
      await result.current.removeBookmarkOrFolder('bm-single');
    });

    let persisted = mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<
      string,
      unknown
    >;
    expect(persisted['bm-single']).toBeUndefined();
    expect(persisted['bm-child-1']).toBeDefined();
    expect(persisted['bm-keep']).toBeDefined();

    // Remove nested folder -> cleans up all nested descendant bookmark persisted bindings
    await act(async () => {
      await result.current.removeBookmarkOrFolder('folder-nested');
    });

    persisted = mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<
      string,
      unknown
    >;
    expect(persisted['bm-child-1']).toBeUndefined();
    expect(persisted['bm-child-2']).toBeUndefined();
    expect(persisted['bm-keep']).toBeDefined();
  });

  it('moveBookmarks reorders folders within Active Space including moving to the very last position and blocks circular moves', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      {
                        id: 'folder-a',
                        title: 'Folder A',
                        children: [{ id: 'sub-a1', title: 'Sub A1', children: [] }]
                      },
                      { id: 'bm-mid', title: 'Mid Link', url: 'https://mid.example.com' },
                      { id: 'folder-b', title: 'Folder B', children: [] }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Move Folder A (index 1) to the very end after Folder B (pre-removal slot 4 = children.length)
    await act(async () => {
      await result.current.moveBookmarks(['folder-a'], '12', 4);
    });

    expect(result.current.workspaceNode?.children?.map((c) => c.id)).toEqual([
      '11',
      'bm-mid',
      'folder-b',
      'folder-a'
    ]);

    // 2. Move Folder A upward right before Folder B (pre-removal slot 2)
    await act(async () => {
      await result.current.moveBookmarks(['folder-a'], '12', 2);
    });

    expect(result.current.workspaceNode?.children?.map((c) => c.id)).toEqual([
      '11',
      'bm-mid',
      'folder-a',
      'folder-b'
    ]);

    // 3. Attempting to move Folder A into its own child subfolder (sub-a1) is safely ignored
    await act(async () => {
      await result.current.moveBookmarks(['folder-a'], 'sub-a1');
    });

    expect(result.current.workspaceNode?.children?.map((c) => c.id)).toEqual([
      '11',
      'bm-mid',
      'folder-a',
      'folder-b'
    ]);
  });

  it('setWorkspaceFolderId and setQuickAccessFolderId on a non-Home space do not corrupt Home and persist custom external folders across reloads', async () => {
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
                id: 'ext-work-ws',
                title: 'External Work Folder',
                children: [{ id: 'ext-bm-1', title: 'Client App', url: 'https://client.example.com' }]
              },
              {
                id: 'ext-work-qa',
                title: 'External Work QA',
                children: [{ id: 'ext-qa-1', title: 'Slack', url: 'https://slack.com' }]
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
                  {
                    id: '12',
                    title: 'Home',
                    children: [{ id: '11', title: 'Quick Access', children: [] }]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const initialHomeFolderId = result.current.spaces.find((s) => s.id === 'home')?.folderId;
    const initialHomeQaId = result.current.spaces.find((s) => s.id === 'home')?.quickAccessFolderId;

    // Create and stay on a non-Home space "Work"
    await act(async () => {
      await result.current.createSpace('Work', 'briefcase');
    });

    // Customize Work's workspace and Quick Access folders to external folders outside Arctic
    await act(async () => {
      await result.current.setWorkspaceFolderId('ext-work-ws');
      await result.current.setQuickAccessFolderId('ext-work-qa');
    });

    // Global Home storage keys must NOT have been overwritten
    expect(mockChrome.__getLocalStorage().workspaceFolderId).toBeUndefined();
    expect(mockChrome.__getLocalStorage().quickAccessFolderId).toBeUndefined();

    // Home space keeps its original folders; Work retains its custom external folders even after reload
    const homeSpace = result.current.spaces.find((s) => s.id === 'home');
    const workSpace = result.current.spaces.find((s) => s.name === 'Work');
    expect(homeSpace?.folderId).toBe(initialHomeFolderId);
    expect(homeSpace?.quickAccessFolderId).toBe(initialHomeQaId);
    expect(workSpace?.folderId).toBe('ext-work-ws');
    expect(workSpace?.quickAccessFolderId).toBe('ext-work-qa');
    expect(result.current.workspaceNode?.id).toBe('ext-work-ws');
    expect(result.current.quickAccessNode?.id).toBe('ext-work-qa');
  });

  it('skips redundant storage.sync writes on unchanged bookmark reloads and skips getTree on selectSpace', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.createSpace('Work', 'briefcase');
    });

    const workId = result.current.spaces.find((s) => s.name === 'Work')!.id;
    const workFolderId = result.current.activeFolderIds.workspaceId!;

    vi.mocked(chrome.storage.sync.set).mockClear();
    vi.mocked(chrome.bookmarks.getTree).mockClear();

    // Creating a bookmark inside Work does not alter spaces/activeSpaceId -> zero storage.sync writes
    await act(async () => {
      await result.current.createBookmark(workFolderId, 'Docs', 'https://docs.example.com');
    });
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();

    // Switching space skips redundant chrome.bookmarks.getTree() when folder list is already loaded
    vi.mocked(chrome.bookmarks.getTree).mockClear();
    await act(async () => {
      await result.current.selectSpace('home');
    });
    expect(chrome.bookmarks.getTree).not.toHaveBeenCalled();
    expect(result.current.activeSpaceId).toBe('home');

    await act(async () => {
      await result.current.selectSpace(workId);
    });
    expect(chrome.bookmarks.getTree).not.toHaveBeenCalled();
    expect(result.current.activeSpaceId).toBe(workId);
  });

  it('deleteSpace cleans up persistedBindingsByBookmarkId and renameSpace on Home preserves a single Home space without duplicating folders', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'bm-home-keep', title: 'Keep', url: 'https://keep.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'TempSpace',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: 'bm-temp-qa', title: 'Temp QA', url: 'https://qa.example.com' }]
                      },
                      { id: 'bm-temp-ws', title: 'Temp Link', url: 'https://temp.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({
      persistedBindingsByBookmarkId: {
        'bm-home-keep': {
          bookmarkId: 'bm-home-keep',
          originalUrl: 'https://keep.example.com',
          currentUrl: 'https://keep.example.com/1',
          currentTitle: 'Keep',
          isNavigatedAway: true,
          updatedAt: 1
        },
        'bm-temp-qa': {
          bookmarkId: 'bm-temp-qa',
          originalUrl: 'https://qa.example.com',
          currentUrl: 'https://qa.example.com/1',
          currentTitle: 'Temp QA',
          isNavigatedAway: true,
          updatedAt: 1
        },
        'bm-temp-ws': {
          bookmarkId: 'bm-temp-ws',
          originalUrl: 'https://temp.example.com',
          currentUrl: 'https://temp.example.com/1',
          currentTitle: 'Temp Link',
          isNavigatedAway: true,
          updatedAt: 1
        }
      }
    });

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const tempSpace = result.current.spaces.find((s) => s.name === 'TempSpace')!;
    expect(tempSpace).toBeDefined();

    // 1. Deleting TempSpace cleans up persisted bindings for both its QA and workspace bookmarks
    await act(async () => {
      await result.current.deleteSpace(tempSpace.id);
    });

    const persisted = mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<
      string,
      unknown
    >;
    expect(persisted['bm-temp-qa']).toBeUndefined();
    expect(persisted['bm-temp-ws']).toBeUndefined();
    expect(persisted['bm-home-keep']).toBeDefined();

    // 2. Renaming the built-in Home space keeps a single space named "Main" without spawning a duplicate Home folder
    await act(async () => {
      await result.current.renameSpace('home', 'Main');
    });

    expect(result.current.spaces).toHaveLength(1);
    expect(result.current.spaces[0].id).toBe('home');
    expect(result.current.spaces[0].name).toBe('Main');
    expect(result.current.spaces[0].folderId).toBe('12');
  });

  it('never resurrects an optimistically deleted bookmark when an older in-flight loadBookmarks resolves, and prunes moveNodeToSpace synchronously', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'bm-1', title: 'First URL', url: 'https://first.example.com' },
                      { id: 'bm-2', title: 'Second URL', url: 'https://second.example.com' },
                      { id: 'bm-3', title: 'Third URL', url: 'https://third.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Engineering',
                    children: [
                      { id: '21', title: 'Quick Access', children: [] },
                      { id: 'bm-eng', title: 'Eng Wiki', url: 'https://eng.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      (result.current.workspaceNode?.children || []).filter((c) => c.url).map((c) => c.id)
    ).toEqual(['bm-1', 'bm-2', 'bm-3']);

    // Hold removeTree open so an in-flight refreshBookmarks() reads a stale Chrome tree still containing bm-2
    let finishRemoveTree!: () => void;
    const origRemoveTree = chrome.bookmarks.removeTree;
    const removeTreeSpy = vi.spyOn(chrome.bookmarks, 'removeTree').mockImplementation(
      (id: string) =>
        new Promise<void>((resolve) => {
          finishRemoveTree = () => {
            void origRemoveTree(id).then(() => resolve());
          };
        }) as unknown as Promise<void>
    );

    let deletePromise!: Promise<void>;
    act(() => {
      deletePromise = result.current.removeBookmarkOrFolder('bm-2');
    });

    // Optimistically pruned immediately in frame 0
    expect(
      (result.current.workspaceNode?.children || []).filter((c) => c.url).map((c) => c.id)
    ).toEqual(['bm-1', 'bm-3']);

    // Simulate a concurrent loadBookmarks() finishing BEFORE removeTree mutates Chrome's backend tree
    await act(async () => {
      await result.current.refreshBookmarks({ skipFolderListRefresh: true });
    });

    // bm-2 must NOT flash back into workspaceNode!
    expect(
      (result.current.workspaceNode?.children || []).filter((c) => c.url).map((c) => c.id)
    ).toEqual(['bm-1', 'bm-3']);

    removeTreeSpy.mockRestore();
    await act(async () => {
      finishRemoveTree();
      await deletePromise;
    });

    expect(
      (result.current.workspaceNode?.children || []).filter((c) => c.url).map((c) => c.id)
    ).toEqual(['bm-1', 'bm-3']);

    // Moving bm-1 to Work space also optimistically prunes bm-1 synchronously in frame 0 before IPC resolves
    let finishMove!: () => void;
    const origMove = chrome.bookmarks.move;
    const moveSpy = vi.spyOn(chrome.bookmarks, 'move').mockImplementation(
      (id: string, destination: chrome.bookmarks.BookmarkDestinationArg) =>
        new Promise<chrome.bookmarks.BookmarkTreeNode>((resolve) => {
          finishMove = () => {
            void Promise.resolve(origMove(id, destination)).then(resolve);
          };
        }) as unknown as Promise<chrome.bookmarks.BookmarkTreeNode>
    );

    let movePromise!: Promise<void>;
    act(() => {
      movePromise = result.current.moveNodeToSpace('bm-1', '20');
    });

    expect(
      (result.current.workspaceNode?.children || []).filter((c) => c.url).map((c) => c.id)
    ).toEqual(['bm-3']);

    moveSpy.mockRestore();
    await act(async () => {
      finishMove();
      await movePromise;
    });
  });

  it('syncs Home and non-Home space renames across machines with different local bookmark folder IDs via storage.sync without echoing or corrupting folderIds', async () => {
    // Machine A state: Home (folder '12') & Work (folder '20')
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
                    children: [{ id: '11', title: 'Quick Access', children: [] }]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      { id: '21', title: 'Quick Access', children: [] },
                      { id: 'bm-work-a', title: 'Roadmap', url: 'https://roadmap.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const machineA = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const machineAWorkId = machineA.result.current.spaces.find((s) => s.name === 'Work')!.id;

    // Machine A renames Home -> Main and Work -> Platform
    await act(async () => {
      await machineA.result.current.renameSpace('home', 'Main');
      await machineA.result.current.renameSpace(machineAWorkId, 'Platform');
    });

    const syncedPayload = { ...mockChrome.__getSyncStorage() };
    expect(Array.isArray(syncedPayload.spaces)).toBe(true);
    // Synced payload must NOT leak device-local folderIds
    for (const entry of syncedPayload.spaces as Array<Record<string, unknown>>) {
      expect(entry.folderId).toBeUndefined();
      expect(entry.quickAccessFolderId).toBeUndefined();
    }
    machineA.unmount();

    // Now simulate Machine B with DIFFERENT local bookmark IDs ('52' for Home, '60' for Work) and older local storage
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
                id: '50',
                title: 'Arctic',
                children: [
                  {
                    id: '52',
                    title: 'Home',
                    children: [{ id: '51', title: 'Quick Access', children: [] }]
                  },
                  {
                    id: '60',
                    title: 'Work',
                    children: [
                      { id: '61', title: 'Quick Access', children: [] },
                      { id: 'bm-work-b', title: 'Roadmap', url: 'https://roadmap.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({
      spaces: [
        { id: 'home', name: 'Home', folderId: '52', quickAccessFolderId: '51', icon: 'home' },
        { id: 'space-60', name: 'Work', folderId: '60', quickAccessFolderId: '61', icon: 'briefcase' }
      ],
      spacesUpdatedAt: 100,
      activeSpaceId: 'space-60',
      tabSpaceByTabId: { 777: 'space-60' }
    });
    mockChrome.__setSyncStorage(syncedPayload);

    vi.mocked(chrome.storage.sync.set).mockClear();

    const machineB = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Machine B adopts synced names & aligned space ID while preserving its own local folderIds ('52', '60')
    expect(machineB.result.current.spaces).toEqual([
      expect.objectContaining({
        id: 'home',
        name: 'Main',
        folderId: '52',
        quickAccessFolderId: '51'
      }),
      expect.objectContaining({
        id: machineAWorkId,
        name: 'Platform',
        folderId: '60',
        quickAccessFolderId: '61'
      })
    ]);
    expect(machineB.result.current.activeSpaceId).toBe(machineAWorkId);
    expect(
      (mockChrome.__getLocalStorage().tabSpaceByTabId as Record<number, string>)[777]
    ).toBe(machineAWorkId);
    // Machine B must NOT echo redundant storage.sync.set back
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();

    // Live storage.sync update arriving while Machine B's Side Panel is already open
    await act(async () => {
      await chrome.storage.sync.set({
        spaces: [
          { id: 'home', name: 'HQ', icon: 'home', prevName: 'Main' },
          { id: machineAWorkId, name: 'Core Infra', icon: 'code', prevName: 'Platform' }
        ],
        spacesUpdatedAt: Number(syncedPayload.spacesUpdatedAt) + 5000
      });
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(machineB.result.current.spaces.map((s) => ({ id: s.id, name: s.name, folderId: s.folderId }))).toEqual([
      { id: 'home', name: 'HQ', folderId: '52' },
      { id: machineAWorkId, name: 'Core Infra', folderId: '60' }
    ]);
    machineB.unmount();
  });

  it('preserves synced space names on a fresh Machine B install without spawning a duplicate Home folder or clobbering storage.sync', async () => {
    // Bookmarks already synced from Machine A where Home was renamed to "Personal Hub"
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
                id: '80',
                title: 'Arctic',
                children: [
                  {
                    id: '82',
                    title: 'Personal Hub',
                    children: [
                      { id: '81', title: 'Quick Access', children: [] },
                      { id: 'bm-hub', title: 'Mail', url: 'https://mail.example.com' }
                    ]
                  },
                  {
                    id: '90',
                    title: 'Client Ops',
                    children: [{ id: '91', title: 'Quick Access', children: [] }]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    // Fresh install on Machine B: storage.local is completely empty, storage.sync has Machine A's spaces
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({
      spaces: [
        { id: 'home', name: 'Personal Hub', icon: 'home', prevName: 'Home' },
        { id: 'space-client', name: 'Client Ops', icon: 'briefcase' }
      ],
      spacesUpdatedAt: 1700000000000
    });

    vi.mocked(chrome.storage.sync.set).mockClear();

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.spaces).toHaveLength(2);
    expect(result.current.spaces[0]).toEqual(
      expect.objectContaining({
        id: 'home',
        name: 'Personal Hub',
        folderId: '82',
        quickAccessFolderId: '81'
      })
    );
    expect(result.current.spaces[1]).toEqual(
      expect.objectContaining({
        id: 'space-client',
        name: 'Client Ops',
        folderId: '90',
        quickAccessFolderId: '91'
      })
    );
    // Did NOT spawn an extra 'Home' folder under Arctic
    const arcticChildren = await chrome.bookmarks.getChildren('80');
    expect(arcticChildren.map((c) => c.title)).toEqual(['Personal Hub', 'Client Ops']);
    // Did NOT overwrite storage.sync with default 'Home'
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();
  });

  it('adopts Chrome Bookmarks Sync folder title renames on Arctic folders for both Home and non-Home spaces', async () => {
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
                    children: [{ id: '11', title: 'Quick Access', children: [] }]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      { id: '21', title: 'Quick Access', children: [] },
                      { id: 'bm-work-a', title: 'Roadmap', url: 'https://roadmap.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.spaces.map((s) => s.name)).toEqual(['Home', 'Work']);

    // Simulate Chrome Bookmarks Sync renaming folders '12' and '20' externally
    await act(async () => {
      await chrome.bookmarks.update('12', { title: 'Basecamp' });
      await chrome.bookmarks.update('20', { title: 'Studio' });
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(result.current.spaces.map((s) => ({ id: s.id, name: s.name }))).toEqual([
      { id: 'home', name: 'Basecamp' },
      expect.objectContaining({ name: 'Studio' })
    ]);
  });

  it('switches activeSpaceId, workspaceNode, and quickAccessNode synchronously in frame 0 without torn intermediate frames or bookmark IPC roundtrips', async () => {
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
                      {
                        id: '11',
                        title: 'Quick Access',
                        children: [{ id: 'qa-home', title: 'Home QA', url: 'https://home-qa.example.com' }]
                      },
                      { id: 'bm-home', title: 'Home Doc', url: 'https://home.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Engineering',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: 'qa-eng', title: 'Eng QA', url: 'https://eng-qa.example.com' }]
                      },
                      { id: 'bm-eng', title: 'Eng Doc', url: 'https://eng.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const engSpace = result.current.spaces.find((s) => s.name === 'Engineering')!;
    expect(engSpace).toBeDefined();

    vi.mocked(chrome.bookmarks.getSubTree).mockClear();
    vi.mocked(chrome.bookmarks.getChildren).mockClear();

    // Hold storage.local.set open to verify state already switched synchronously before any IPC resolves
    let finishStorageSet!: () => void;
    const origSet = chrome.storage.local.set;
    const setSpy = vi.spyOn(chrome.storage.local, 'set').mockImplementation(
      (items: Record<string, unknown>) =>
        new Promise<void>((resolve) => {
          finishStorageSet = () => {
            void origSet(items).then(() => resolve());
          };
        }) as unknown as Promise<void>
    );

    let selectPromise!: Promise<void>;
    act(() => {
      selectPromise = result.current.selectSpace(engSpace.id);
    });

    // Synchronously updated in one atomic batch with zero torn state!
    expect(result.current.activeSpaceId).toBe(engSpace.id);
    expect(result.current.workspaceNode?.id).toBe('20');
    expect(result.current.quickAccessNode?.id).toBe('21');
    expect(result.current.activeFolderIds.workspaceId).toBe('20');
    expect(result.current.activeFolderIds.quickAccessId).toBe('21');
    expect(result.current.allSpaceBookmarkNodes.map((n) => n.id)).toEqual(['21', '20', '11', '12']);

    setSpy.mockRestore();
    await act(async () => {
      finishStorageSet();
      await selectPromise;
    });

    // Zero chrome.bookmarks IPC calls executed on cached space switch
    expect(chrome.bookmarks.getSubTree).not.toHaveBeenCalled();
    expect(chrome.bookmarks.getChildren).not.toHaveBeenCalled();
  });

  it('deleteSpace preserves external user Chrome folders, blocks deleting Home, remaps tabSpaceByTabId, and prunes collapsedFolderIds', async () => {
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
                id: 'ext-work-ws',
                title: 'Company Bookmarks',
                children: [{ id: 'ext-bm', title: 'Handbook', url: 'https://company.example.com' }]
              },
              {
                id: 'ext-work-qa',
                title: 'Company Quick',
                children: [{ id: 'ext-qa-bm', title: 'Mail', url: 'https://mail.example.com' }]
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
                  {
                    id: '12',
                    title: 'Home',
                    children: [{ id: '11', title: 'Quick Access', children: [] }]
                  },
                  {
                    id: '30',
                    title: 'OwnedSpace',
                    children: [
                      { id: '31', title: 'Quick Access', children: [] },
                      { id: '32', title: 'Subfolder', children: [] }
                    ]
                  }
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
        {
          id: 'space-ext',
          name: 'Client',
          folderId: 'ext-work-ws',
          quickAccessFolderId: 'ext-work-qa',
          icon: 'briefcase'
        },
        {
          id: 'space-owned',
          name: 'OwnedSpace',
          folderId: '30',
          quickAccessFolderId: '31',
          icon: 'folder'
        }
      ],
      spacesUpdatedAt: 100,
      activeSpaceId: 'space-ext',
      collapsedFolderIds: { '30': false, '32': false, '12': false },
      tabSpaceByTabId: { 101: 'space-ext', 202: 'space-owned' }
    });
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // 1. deleteSpace('home') is ignored even when multiple spaces exist
    const countBefore = result.current.spaces.length;
    await act(async () => {
      await result.current.deleteSpace('home');
    });
    expect(result.current.spaces.length).toBe(countBefore);
    expect(result.current.spaces.some((s) => s.id === 'home')).toBe(true);

    // 2. Deleting a Space backed by external Bookmarks Bar folders removes the Space entry
    // without deleting the external Chrome bookmark folders, and remaps its tabSpaceByTabId
    await act(async () => {
      await result.current.deleteSpace('space-ext');
    });
    expect(result.current.spaces.some((s) => s.id === 'space-ext')).toBe(false);
    const [extWs] = await chrome.bookmarks.getSubTree('ext-work-ws');
    const [extQa] = await chrome.bookmarks.getSubTree('ext-work-qa');
    expect(extWs.children?.map((c) => c.id)).toEqual(['ext-bm']);
    expect(extQa.children?.map((c) => c.id)).toEqual(['ext-qa-bm']);
    expect(
      (mockChrome.__getLocalStorage().tabSpaceByTabId as Record<number, string>)[101]
    ).toBe('home');

    // 3. Deleting an Arctic-owned Space removes its Arctic folder AND prunes its collapsedFolderIds
    await act(async () => {
      await result.current.deleteSpace('space-owned');
    });
    const collapsedAfter = mockChrome.__getLocalStorage().collapsedFolderIds as Record<
      string,
      boolean
    >;
    expect(collapsedAfter['30']).toBeUndefined();
    expect(collapsedAfter['32']).toBeUndefined();
    expect(collapsedAfter['12']).toBe(false);
    expect(
      (mockChrome.__getLocalStorage().tabSpaceByTabId as Record<number, string>)[202]
    ).toBe('home');
  });

  it('blocks colliding or reserved Space names in createSpace/renameSpace so user Spaces are never merged or deleted', async () => {
    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.createSpace('Work', 'briefcase');
      await result.current.createSpace('Study', 'book');
    });

    const studySpace = result.current.spaces.find((s) => s.name === 'Study')!;
    const workSpace = result.current.spaces.find((s) => s.name === 'Work')!;

    // Disallow creating Spaces with reserved structural names
    await act(async () => {
      await result.current.createSpace('Quick Access');
      await result.current.createSpace('Quick Access (Extra)');
      await result.current.createSpace('Workspace');
    });
    expect(result.current.spaces.map((s) => s.name)).toEqual(['Home', 'Work', 'Study']);

    // Creating a space named 'Home' selects existing 'home' without duplicating it
    await act(async () => {
      await result.current.createSpace('Home');
    });
    expect(result.current.activeSpaceId).toBe('home');
    expect(result.current.spaces.filter((s) => s.name === 'Home')).toHaveLength(1);

    // Disallow renaming Study to collide with Work or to reserved structural names
    await act(async () => {
      await result.current.renameSpace(studySpace.id, 'work');
      await result.current.renameSpace(studySpace.id, 'Quick Access');
      await result.current.renameSpace(studySpace.id, 'Workspace');
      await result.current.renameSpace(studySpace.id, 'Home');
    });
    expect(result.current.spaces.map((s) => s.name)).toEqual(['Home', 'Work', 'Study']);

    // No-op rename with identical name does not trigger storage.sync writes
    vi.mocked(chrome.storage.sync.set).mockClear();
    await act(async () => {
      await result.current.renameSpace(workSpace.id, 'Work');
    });
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();

    // Case-only rename of the SAME space is still allowed
    await act(async () => {
      await result.current.renameSpace(workSpace.id, 'WORK');
    });
    expect(result.current.spaces.find((s) => s.id === workSpace.id)?.name).toBe('WORK');
  });

  it('does not revert selectSpace when an earlier loadBookmarks is mid-flight, and preserves external events arriving during reads', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'bm-h1', title: 'Home Link', url: 'https://home.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      { id: '21', title: 'Quick Access', children: [] },
                      { id: 'bm-w1', title: 'Work Link', url: 'https://work.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const workSpace = result.current.spaces.find((s) => s.name === 'Work')!;
    expect(result.current.activeSpaceId).toBe('home');

    // Hold getChildren('0') inside refreshBookmarks so selectSpace runs mid-flight
    let releaseGetChildren!: () => void;
    const origGetChildren = chrome.bookmarks.getChildren;
    let intercepted = false;
    const getChildrenSpy = vi.spyOn(chrome.bookmarks, 'getChildren').mockImplementation((id: string) => {
      if (!intercepted && id === '0') {
        intercepted = true;
        return new Promise<chrome.bookmarks.BookmarkTreeNode[]>((resolve) => {
          releaseGetChildren = () => {
            void Promise.resolve(origGetChildren(id)).then(resolve);
          };
        });
      }
      return origGetChildren(id);
    });

    let refreshPromise!: Promise<void>;
    act(() => {
      refreshPromise = result.current.refreshBookmarks({ skipFolderListRefresh: true });
    });

    // Wait a microtask so loadBookmarks has read stale settings.activeSpaceId = 'home' and paused in getChildren('0')
    await act(async () => {
      await Promise.resolve();
    });

    // While loadBookmarks is mid-read: 1) user clicks Work space, AND 2) an external bookmark is created in Work
    let selectPromise!: Promise<void>;
    await act(async () => {
      selectPromise = result.current.selectSpace(workSpace.id);
      await chrome.bookmarks.create({
        parentId: '20',
        title: 'External Added',
        url: 'https://external.example.com'
      });
    });

    getChildrenSpy.mockRestore();
    await act(async () => {
      releaseGetChildren();
      await refreshPromise;
      await selectPromise;
      await new Promise((r) => setTimeout(r, 80));
    });

    // User's switch to Work must be preserved (NOT reverted to 'home') AND external bookmark must be loaded
    expect(result.current.activeSpaceId).toBe(workSpace.id);
    expect(mockChrome.__getLocalStorage().activeSpaceId).toBe(workSpace.id);
    expect(
      (result.current.workspaceNode?.children || []).some((c) => c.title === 'External Added')
    ).toBe(true);
  });

  it('serializes concurrent fresh-install mounts so only one Arctic hierarchy is created', async () => {
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const hookA = renderHook(() => useBookmarks());
    const hookB = renderHook(() => useBookmarks());

    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const otherChildren = await chrome.bookmarks.getChildren('2');
    const arcticFolders = otherChildren.filter((c) => !c.url && c.title === 'Arctic');
    expect(arcticFolders).toHaveLength(1);
    const arcticChildren = await chrome.bookmarks.getChildren(arcticFolders[0].id);
    expect(arcticChildren.filter((c) => !c.url && c.title === 'Home')).toHaveLength(1);

    hookA.unmount();
    hookB.unmount();
  });

  it('reuses unchanged BookmarkTreeNode references across reloads via structural sharing', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      {
                        id: 'folder-a',
                        title: 'Folder A',
                        children: [{ id: 'bm-a1', title: 'A1', url: 'https://a1.example.com' }]
                      },
                      {
                        id: 'folder-b',
                        title: 'Folder B',
                        children: [{ id: 'bm-b1', title: 'B1', url: 'https://b1.example.com' }]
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
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    const wsBefore = result.current.workspaceNode!;
    const folderABefore = wsBefore.children!.find((c) => c.id === 'folder-a')!;
    const folderBBefore = wsBefore.children!.find((c) => c.id === 'folder-b')!;

    // Reload with zero changes -> exact same workspaceNode reference
    await act(async () => {
      await result.current.refreshBookmarks({ skipFolderListRefresh: true });
    });
    expect(result.current.workspaceNode).toBe(wsBefore);

    // Mutate only a bookmark inside Folder A -> Folder B keeps exact same object reference
    await act(async () => {
      await result.current.renameBookmarkOrFolder('bm-a1', 'A1 Renamed');
    });
    const wsAfter = result.current.workspaceNode!;
    const folderAAfter = wsAfter.children!.find((c) => c.id === 'folder-a')!;
    const folderBAfter = wsAfter.children!.find((c) => c.id === 'folder-b')!;

    expect(folderAAfter).not.toBe(folderABefore);
    expect(folderBAfter).toBe(folderBBefore);
  });

  it('setAllFoldersCollapsed works with includeAllFolders: false, repairs deleted custom Home workspaceFolderId, handles untitled folders without sync loops, and cleans up external removals', async () => {
    mockChrome.__setBookmarksTree([
      {
        id: '0',
        title: 'Root',
        children: [
          {
            id: '1',
            title: 'Bookmarks Bar',
            children: [{ id: 'bar-unrelated', title: 'Unrelated Bar Folder', children: [] }]
          },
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
                      { id: '11', title: 'Quick Access', children: [] },
                      {
                        id: 'f-arctic',
                        title: 'Arctic Subfolder',
                        children: [{ id: 'bm-ext-del', title: 'To Delete', url: 'https://del.example.com' }]
                      }
                    ]
                  },
                  {
                    id: '99',
                    title: '   ',
                    children: [{ id: '991', title: 'Quick Access', children: [] }]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({
      workspaceFolderId: 'deleted-custom-ws-id',
      persistedBindingsByBookmarkId: {
        'bm-ext-del': {
          bookmarkId: 'bm-ext-del',
          originalUrl: 'https://del.example.com',
          currentUrl: 'https://del.example.com/1',
          currentTitle: 'To Delete',
          isNavigatedAway: true,
          updatedAt: 1
        }
      }
    });
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks({ includeAllFolders: false }));
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Deleted custom workspaceFolderId was repaired in activeFolderIds, spaces, and storage.local
    expect(result.current.activeFolderIds.workspaceId).toBe('12');
    expect(result.current.spaces.find((s) => s.id === 'home')?.folderId).toBe('12');
    expect(mockChrome.__getLocalStorage().workspaceFolderId).toBeUndefined();

    // 2. Untitled folder got normalized to 'Untitled' and does not echo storage.sync on subsequent reload
    expect(result.current.spaces.some((s) => s.name === 'Untitled' && s.folderId === '99')).toBe(
      true
    );
    vi.mocked(chrome.storage.sync.set).mockClear();
    await act(async () => {
      await result.current.refreshBookmarks({ skipFolderListRefresh: true });
    });
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();

    // 3. setAllFoldersCollapsed works even with includeAllFolders: false and ignores unrelated Bookmarks Bar folders
    act(() => {
      result.current.setAllFoldersCollapsed(false);
    });
    expect(result.current.collapsedFolderIds['f-arctic']).toBe(false);
    expect(result.current.collapsedFolderIds['bar-unrelated']).toBeUndefined();

    // 4. External bookmark folder removal prunes collapsedFolderIds AND persistedBindingsByBookmarkId
    await act(async () => {
      await chrome.bookmarks.removeTree('f-arctic');
      await new Promise((r) => setTimeout(r, 80));
    });
    expect(result.current.collapsedFolderIds['f-arctic']).toBeUndefined();
    const persisted = mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<
      string,
      unknown
    >;
    expect(persisted['bm-ext-del']).toBeUndefined();
  });

  it('moveBookmarks continues moving remaining items when one bookmark throws during move', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'bm-1', title: 'Link 1', url: 'https://1.example.com' },
                      { id: 'bm-2', title: 'Link 2', url: 'https://2.example.com' },
                      { id: 'dest', title: 'Dest', children: [] }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    const { result } = renderHook(() => useBookmarks());
    await act(async () => {
      await Promise.resolve();
    });

    // Reject both the initial indexed move and the unindexed retry for bm-1; bm-2 should still succeed
    vi.mocked(chrome.bookmarks.move)
      .mockRejectedValueOnce(new Error('Bookmark missing'))
      .mockRejectedValueOnce(new Error('Bookmark missing'));

    await act(async () => {
      await result.current.moveBookmarks(['bm-1', 'bm-2'], 'dest', 0);
    });

    const [destSub] = await chrome.bookmarks.getSubTree('dest');
    expect(destSub.children?.map((c) => c.id)).toContain('bm-2');
  });
});
