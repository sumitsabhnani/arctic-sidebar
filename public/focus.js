// @chrome-workaround(newtab-omnibox-focus): Chrome's chrome_url_overrides.newtab forces focus into the address bar; spawn command.html to focus the page search input directly.
if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.getCurrent) {
  chrome.tabs.getCurrent((currentTab) => {
    if (currentTab && currentTab.active === false) {
      if (typeof currentTab.id === 'number') {
        chrome.tabs.remove(currentTab.id, () => {
          void chrome.runtime.lastError;
        });
      } else {
        window.close();
      }
      return;
    }

      const commandUrl = chrome.runtime.getURL('command.html');
      const createProps = {
        url: commandUrl,
        active: true,
        index: currentTab ? currentTab.index : undefined
      };
      if (currentTab && typeof currentTab.windowId === 'number') {
        createProps.windowId = currentTab.windowId;
      }
      if (
        currentTab &&
        typeof currentTab.openerTabId === 'number' &&
        currentTab.openerTabId !== currentTab.id
      ) {
        createProps.openerTabId = currentTab.openerTabId;
      }

      chrome.tabs.create(createProps, (createdTab) => {
        if ((chrome.runtime && chrome.runtime.lastError) || !createdTab) {
          window.location.replace(commandUrl);
          return;
        }

        const removeStubTab = () => {
          if (currentTab && typeof currentTab.id === 'number') {
            chrome.tabs.remove(currentTab.id, () => {
              void chrome.runtime.lastError;
            });
          } else {
            window.close();
          }
        };

        if (
          currentTab &&
          typeof currentTab.groupId === 'number' &&
          currentTab.groupId >= 0 &&
          typeof createdTab.id === 'number' &&
          typeof chrome.tabs.group === 'function'
        ) {
          chrome.tabs.group(
            { groupId: currentTab.groupId, tabIds: [createdTab.id] },
            () => {
              void chrome.runtime.lastError;
              removeStubTab();
            }
          );
        } else {
          removeStubTab();
        }
      });
  });
} else {
  window.location.replace('command.html');
}
