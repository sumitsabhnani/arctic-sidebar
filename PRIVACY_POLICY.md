# Privacy Policy for Arctic Sidebar

**Effective Date:** October 31, 2026  
**Extension:** Arctic Sidebar (Google Chrome Extension)  
**Developer:** Sumit Sabhnani  

Arctic Sidebar is committed to protecting your privacy. This Privacy Policy explains our practices regarding user data and how permissions are utilized.

---

### 1. Summary: Zero Data Collection

* **Arctic Sidebar does not collect, transmit, store, or sell any personal data.**
* **Zero external servers:** The extension does not connect to any external server, cloud database, analytics service, or advertising network.
* **100% on-device processing:** All tabs, bookmarks, history searches, and settings are handled exclusively within your local Google Chrome browser.

---

### 2. Permissions & How They Are Used

Arctic Sidebar only requests the minimum necessary permissions required to provide vertical tab and workspace functionality:

* **`sidePanel`**: Allows the extension interface to be rendered inside Google Chrome's native Side Panel.
* **`bookmarks`**: Allows you to view, organize, create, rename, and manage your pinned tabs and workspace folders directly from the sidebar. Your bookmarks remain standard Google Chrome bookmarks and sync only via your own Google Account if Chrome Sync is enabled.
* **`tabs`**: Required to display open tabs in the sidebar, activate/switch between tabs, close tabs, hibernate/sleep background tabs to save system memory, and bind open tabs to bookmarks.
* **`storage`**: Uses Chrome's local storage (`chrome.storage.local` and `chrome.storage.session`) strictly to remember your preferences (such as your chosen color theme, dark/light mode preference, auto-archive timer, and collapsed folder states).
* **`history`**: Used solely on the New Tab Command Bar page to provide instant local autocomplete suggestions from your browsing history while you type. History data is queried locally on your machine and is never transmitted anywhere.
* **`favicon`**: Uses Google Chrome's internal favicon provider (`chrome://favicon/`) to display website icons next to your tabs, bookmarks, and search suggestions.
* **`search`**: Uses Chrome's native `chrome.search` API to execute web searches from the Command Bar and Sidebar address bar using your configured default browser search engine.
* **`alarms` & `notifications`**: Used strictly to trigger your scheduled local Tab Reminders and display native desktop reminder notifications.
* **`sessions`**: Used strictly for the `> Reopen Last Closed Tab` command action.
* **`scripting` & `optional_host_permissions` (`http://*/*`, `https://*/*`, `file://*/*`)**: Optional, opt-in permissions requested **only** if you explicitly enable on-page features (such as the **Edge Quick Access Stripe**, **On-Page Highlight Pill**, or **Center-Screen URL Editor**). When you explicitly click **Translate** in the On-Page Highlight Pill, only the selected text snippet is sent directly to Google Translate (`https://translate.googleapis.com`) to render the inline translation popup and is never stored, logged, or tracked by Arctic Sidebar.
* **`host_permissions` (`https://suggestqueries.google.com/*`)**: Used exclusively on the New Tab Command Bar to fetch live Google search suggestions when a typed query is not found in your local bookmarks or history. Queries are sent directly to Google's public autocomplete endpoint only to display completions and are never collected, stored, or tracked by Arctic Sidebar.

---

### 3. Third-Party Services & Analytics

Arctic Sidebar does not include any third-party tracking scripts, cookies, telemetry, or analytics (such as Google Analytics, Mixpanel, or Sentry). Aside from fetching search suggestions directly from Google's autocomplete endpoint when searching in the command bar—and translating a user-selected snippet directly via Google Translate when you explicitly click **Translate** in the On-Page Highlight Pill—no network requests are made by the extension.

---

### 4. Chrome Web Store Compliance

Arctic Sidebar adheres strictly to the **Google Chrome Web Store User Data Policy**, including the Limited Use requirements.

---

### 5. Open Source Transparency

Arctic Sidebar is open-source software. You can audit the complete source code, dependencies, and implementation on GitHub:  
[https://github.com/sumitsabhnani/arctic-sidebar](https://github.com/sumitsabhnani/arctic-sidebar)

---

### 6. Contact & Inquiries

If you have any questions or feedback regarding this Privacy Policy, please open an issue on the GitHub repository or contact:  
**Email:** sumitsabhnani@gmail.com  
**GitHub:** [https://github.com/sumitsabhnani](https://github.com/sumitsabhnani)
