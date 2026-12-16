<p align="center"><a href="README.md" lang="zh-CN">简体中文</a> · <strong>English</strong></p>

<p align="center">
  <img src="public/icons/icon128.png" width="80" height="80" alt="Marknest">
</p>
<h1 align="center">Marknest · Bookmark Manager</h1>
<p align="center">Save pages, find the bookmark for your current tab, and organize links with groups and tags in Chrome’s side panel.</p>
<p align="center">
  <a href="https://github.com/Monkey0803/marknest/releases/latest"><img src="https://img.shields.io/github/v/release/Monkey0803/marknest" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4" alt="Chrome Manifest V3">
  <img src="https://img.shields.io/badge/React-18-087EA4" alt="React 18">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6" alt="TypeScript 5">
</p>
<p align="center">
  <a href="https://github.com/Monkey0803/marknest/releases/latest"><strong>Download</strong></a> ·
  <a href="#installation">Installation</a> ·
  <a href="#features">Features</a> ·
  <a href="#user-guide">User guide</a> ·
  <a href="docs/releases/v2.6.0.md">Release notes and upgrade guide (Chinese)</a>
</p>

![Marknest shows your bookmarks alongside the page you’re browsing](store-assets/out/01-bookmarks.png)

## Features

| Task | How Marknest helps |
| --- | --- |
| Save a page | Start with the current title and URL, right-click a link to save it, or bookmark several tabs at once. |
| Find your place | Switch tabs to highlight the matching bookmark in its group. Select 已打开 to return to an open tab. |
| Resume a project | Save tabs by window or search result and reopen only missing pages. Bookmark selected pages in a new group for long-term use. |
| Review bookmarks | Open the workspace in a separate tab to browse groups, preview notes and move bookmarks without leaving the list. |
| Organize a large collection | Drag groups into a hierarchy, edit tags, titles and notes in bulk, and preview duplicates before merging. |
| Search by pinyin | Type `pgkf` to find 苹果开发者. Matching text is highlighted, and the most relevant results appear first. |
| Review cleanup suggestions | In 整理中心, preview suggested tags and groups, remove tracking parameters and retry failed link checks. |
| Reuse a search | Combine domains, groups, tags, dates and reading status, then save the query as a smart folder. |
| Choose where to keep your data | Use Chrome sync by default, or keep a large library on your device and compare and sync encrypted copies via WebDAV. |
| Recover an earlier version | Compare bookmark counts, restore one bookmark or group, or roll back the entire library. |

## Installation

1. Download the extension ZIP (for example, `marknest-v2.6.0.zip`) from [GitHub Releases](https://github.com/Monkey0803/marknest/releases/latest). Skip the **Source code** archives.
2. Extract it to a permanent location. Find the folder that directly contains `manifest.json`.
3. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select that folder.

Open Marknest from Chrome’s Extensions menu. **The extension interface is in Simplified Chinese.** To get started, save the current page (收藏当前页面) or preview your Chrome bookmarks (预览 Chrome 书签) for import.

> **Back up your library before upgrading. Keep the existing extension installed.** Close the side panel and management tab, extract the new files over the old ones, then reload Marknest on the extensions page. Your storage mode stays the same. Versions v2.1.0 through v2.5.0 use the same bookmark format as v2.6.0. If you are upgrading from v2.0.0, the first local write converts the library to a format that v2.0.0 cannot read. Export a full backup before downgrading. [Upgrade guide in Chinese](docs/releases/v2.6.0.md)

<details>
<summary>Optional download verification on macOS</summary>

Download the matching `.zip.sha256` file alongside the ZIP. From that directory, run the following command with your release filename and check for `OK` before extracting.

```bash
shasum -a 256 -c marknest-v2.6.0.zip.sha256
```

</details>

## Screenshots

| Save open tabs | Create a group |
| --- | --- |
| ![Choose where to save open tabs](store-assets/out/02-current-tabs.png) | ![Name a group and pick a color](store-assets/out/03-new-group.png) |
| **Sync diagnostics** | **Group colors** |
| ![Check storage usage and sync details](store-assets/out/04-sync-diagnostic.png) | ![Choose a custom group color](store-assets/out/05-color-picker.png) |

## User guide

Click **＋** to save the current page. To save several tabs, open 当前标签页, choose which windows to include, and select a destination group under 收藏到. Bulk saves skip existing URLs. For more space, click the expand icon at the top to manage bookmarks in a separate tab.

### Work sessions and page capture (v2.6.0)

| Filter tabs | Preview a session | Edit bookmark details |
| --- | --- | --- |
| ![Filter tabs](docs/images/tabs-v2.6.0.png) | ![Preview a session](docs/images/sessions-v2.6.0.png) | ![Edit bookmark details](docs/images/capture-v2.6.0.png) |

- Open 当前标签页, choose the current window or all windows, then optionally filter by title or URL. Open 工作会话 and name the project to save the matching tabs. Expand a saved session to inspect its URLs before restoring.
- Restore opens missing pages in separate windows, preserving pinned tabs and tab groups where possible. Already open URLs and repeated URLs are skipped. Grant access to tab groups to include names, colors and collapsed states. 查看最近关闭 reads up to 25 entries from Chrome’s recent history on request.
- Saved sessions stay on this device, outside bookmark backups and WebDAV. They contain titles, URLs and layout information, including any query parameters. They exclude incognito and non-web tabs. Uninstalling removes them.
- Click the pencil to review a page before saving. Choose 读取网页描述 to grant site access and fill descriptions automatically for future saves on this origin. 关闭本站自动填入 disables the preference. 附加选中文字 appends selected text only on request. Click 已收藏 to edit an existing bookmark.
- 批量收藏 shows duplicates before saving. Select pages and choose a destination or create a new group in the preview.

### Management workspace

![Group navigation, bookmark list and details in the management workspace](docs/images/workspace-v2.2.0.png)

On wide screens, choose a group on the left and click a bookmark in the middle to preview notes, tags and visit history on the right. Use the arrow keys to browse, then double-click or press Enter to open a page. You can also edit, move, pin or save a bookmark for later from the details pane.

Click 详情 in the toolbar to hide the pane. Marknest remembers your choice. With the pane hidden or in a narrow window, click a bookmark to open it or use its details button to preview it. The side panel still opens links with one click.

Choose a theme and layout under 设置 → 外观与导航. To review backups or restore data, go to 设置 → 存储与备份 → 管理存储与备份.

### Search and shortcuts

Search Chinese titles by full pinyin or initials. For example, `bilibili` and `blbl` match 哔哩哔哩, and `pgkf` matches 苹果开发者. Ordinary keywords support typo tolerance. Use double quotes to require an exact phrase. Results are ranked by match quality, visit count and recency. Use the sort menu to override this order. Combine `最近一周` (last seven days) and `未分类` (ungrouped) to find new bookmarks to organize.

Try `domain:github.com tag:dev unread` to find GitHub pages tagged `dev` that are still on your reading list. Open 筛选与最近搜索 to save the query as a smart folder.

| Default shortcut | Action |
| --- | --- |
| `⌘/Ctrl + K` | Search bookmarks, groups and commands |
| `/` | Focus bookmark search or the tab filter |
| `⌘/Ctrl + N` | Add a bookmark |
| `⌘/Ctrl + Shift + L` | Locate the current page in your bookmarks |
| `X` / `⌘/Ctrl + A` | Enter selection mode / select all filtered results |
| `⌘/Ctrl + Z` / `⌘/Ctrl + Shift + Z` | Undo / redo |

<details>
<summary>Search filters, reading list and keyboard navigation</summary>

- Search titles, URLs, notes, tags and group paths. Terms can match different fields. Put a phrase in double quotes to match it as a unit.
- Try `group:work tag:"design system"` or a date range such as `after:2026-01-01 before:2026-07-01`. Combine these with `pinned`, `unread` or `untagged`.
- Press Enter to save a search to your history. Smart folders apply the query to all visible bookmarks. Include `group:` in the query to keep a group restriction.
- Choose 稍后阅读 from a bookmark’s **…** menu to read it later. Opening the link in Marknest removes it from the list. Recent visits only include pages opened through Marknest.
- Use the arrow keys to navigate, Enter to open and Esc to leave selection mode or close a dialog. Customize shortcuts under 设置 → 快捷键. Large lists render on demand, so use Marknest search to cover all results.

</details>

<details>
<summary>Groups, drag and drop, bulk edits and duplicates</summary>

- Select ＋ 新建 next to 分组 to create a group, or open a group and choose ＋ 子分组 to nest one inside it. Drag a group onto another group to nest it, or onto the 分组 heading to move it to the top level. Deleting a group moves its contents up one level.
- Drag bookmarks to reorder them or drop them onto a group. Shift-click to select a range, then move it, change tags or choose 编辑 to preview changes to notes, URL prefixes and titles.
- Merge tag variants under 标签 → 管理. Set up domain and keyword rules under 设置 → 自动标签. Toggle tracking parameter removal under 设置 → 外观与导航.
- Open 整理中心 → 智能去重 to review which entry to keep, along with its tags and notes. Merging moves redundant entries to the trash. You can undo up to 20 recent edits.
- Open 整理中心 to review suggested groups and tags, clean tracking parameters, fix missing titles, consolidate similar groups and archive idle bookmarks. Select items to apply a change or ignore them for this visit. Use 设置 → 闲置归档 to preview, archive or retrieve bookmarks. Health checks visit visible URLs. Review failures before deleting anything, as a network issue may be temporary.
- Export a group as a standalone, read-only HTML page from group settings. Check the links before sharing the file.

</details>

<details>
<summary>Side panel navigation and appearance</summary>

- The side panel highlights the current page and scrolls to its bookmark. It pauses automatic navigation while you search, filter, select or edit. Click the crosshair to clear filters and locate the page manually. The separate management tab uses manual navigation.
- In settings, choose highlight only (仅高亮), disable automatic navigation, enable compact mode or change whether the panel remembers your position. Use the top-left menu in narrow panels or drag the divider in wide windows.
- Choose list or grid view and a light, dark or browser-matched theme. Sort by update time, title or visit count. Pin bookmarks in manual order. Open 洞察 for popular domains, tags and collection trends.

</details>

## Storage and sync

Open **数据与整理** (Data and organization) to check your storage mode and estimated usage. Marknest has two storage modes. Local mode also supports optional WebDAV sync.

| Option | Best for | How updates travel |
| --- | --- | --- |
| Chrome sync (default) | Sharing a library across Chrome profiles | Chrome distributes changes when both profiles use the same extension ID and Google account with sync enabled. |
| Local storage | Large libraries or single-device use | Changes stay in IndexedDB in the current Chrome profile. Available space depends on browser quotas and free disk space. |
| Local storage with WebDAV | Managing your own copies | Compare changes and resolve conflicts before enabling automatic sync. |

**Chrome’s built-in bookmarks have a separate import setting.** Enable 设置 → 浏览器同步 to bring new bookmarks, renames, moves and deletions from Chrome into Marknest. For existing bookmarks, start with 预览 Chrome 书签.

> **Export a backup before replacing data.** Restoring a full JSON or encrypted backup replaces bookmarks, groups, trash and settings. A PIN limits access in the interface. The local library, history, migration snapshots and ordinary JSON files remain unencrypted. Encrypted backups use a separate passphrase that cannot be recovered.

<details>
<summary>Compare and restore earlier versions</summary>

Open **数据与整理 → 本地备份与恢复 → 历史备份与文件恢复**. Marknest saves the last committed version before the first edit of the day and before operations such as replacing a library, bulk editing or migration.

- Choose a copy to see how many bookmarks a full restore would add, update or remove. Select **导出此副本** to export it as plain JSON.
- When the current library is readable and both PIN settings match, search for a bookmark or group. A partial restore replaces bookmarks with matching IDs and recreates missing parent groups. Other bookmarks and existing groups stay in place.
- **恢复完整书签库** replaces the entire active library. In Chrome mode, the change can reach other devices.

History stays on this device. Each mode defaults to 7 days and 128 MB. Choose 7 or 30 days and 32, 128 or 512 MB. Older copies can expire early when the size limit is reached. Export an encrypted backup outside the browser profile before uninstalling.

</details>

<details>
<summary>Import from Chrome, HTML or JSON and export a full backup</summary>

- Under 数据与整理, review additions, duplicates, group changes and estimated storage use. Refresh the preview if your library changes.
- Chrome and HTML imports skip duplicate URLs. Both preserve nested folders. HTML import keeps same-named folders under different parents separate. With incremental import enabled, Chrome deletions move matching entries to the trash by default. Turning off 删除同步到回收站 makes those deletions permanent in Marknest.
- HTML exports include visible bookmarks only, excluding trash and locked private groups. Full JSON backups include private groups and trash. Keep these files private.
- In either mode, select 导出加密备份 and enter a separate passphrase. To restore, open the backup in the same section and enter the original passphrase.

</details>

<details>
<summary>Move a library to this device or switch back to Chrome</summary>

1. Close other Marknest windows, wait for saves to finish, resolve pending drafts and export a full backup.
2. Under 数据与整理, select 迁移到本机. Marknest verifies a snapshot and copies your library to this device. Other devices continue using the original Chrome library.
3. To return, 迁移到 Chrome **replaces the synced library** with your local data. It stops if the library exceeds the quota or the Chrome version of the data has changed. Choose 切回并保留 Chrome 版本 to use the Chrome copy without uploading local edits.

Select 查看迁移前备份 to preview and restore the most recent pre-migration snapshot. The next migration replaces it. Switch to local mode before importing a library that exceeds the sync quota.

</details>

<details>
<summary>Compare and sync with WebDAV</summary>

1. In local mode, open 数据与整理 → 加密备份与 WebDAV 同步. Enter the backup passphrase, final HTTPS file URL, username and app password. Grant access to the target host. Use 测试连接 to check the file. The server needs GET, conditional PUT and strong ETags.
2. Choose 比较与同步. The first sync keeps records with different IDs, even if their URLs match. Review duplicates in 整理中心 after syncing. Later comparisons use the last encrypted baseline, including deletions. Bookmarks, trash and groups sync together. Each device keeps its settings and browser bindings. Choose a side for conflicting edits before confirming. If you use a privacy PIN, set the same PIN on both devices.
3. Select 本页开启自动同步 to sync after local saves, on reconnect and at the selected interval (1, 5, 15, 30 or 60 minutes). Keep this page open. Conflicts pause automatic sync. Reloading or closing the page removes the session credentials. Saving the connection stores only the address, username and interval on this device.
4. 上传加密副本 replaces the remote file with a full encrypted backup. Use 下载并比较 to preview a full restore. Back up first. Clearing the comparison baseline makes the next sync a first pairing and may bring back deleted records.

</details>

## FAQ

<details>
<summary>Why does another device still show old data when the badge says Chrome 存储?</summary>

The badge confirms a successful local read or a write accepted by Chrome. Marknest stores compressed chunks in `chrome.storage.sync` and listens for changes. Chrome controls when other devices receive updates.

Check that both devices use Chrome sync storage and the same Google account with sync enabled. Compare extension IDs, chunk counts and storage usage under 数据与整理 → 同步诊断. The fixed ID is `ogmcaogpefjcmpblhbpcfmifipflecnb`. If an older installation has a different ID, export its data before switching. [Legacy sync troubleshooting in Chinese](同步问题修复说明.md)

</details>

<details>
<summary>How many bookmarks fit in Chrome sync?</summary>

Capacity depends on the compressed size of URLs, titles, notes and other data. Archived bookmarks and trash still count. Export a backup before emptying the trash or moving your library to local mode.

</details>

<details>
<summary>How do I recover from read failures, missing chunks or unsynced changes?</summary>

- A failed read pauses writes. Wait for Chrome to sync, then select 重新读取 to retry. If a write fails, saved local changes remain available. Retry after resolving network or quota issues.
- If the library fails verification, use 查看与恢复 to inspect the latest snapshot or open 历史备份与文件恢复 to select a previous version or load a JSON or encrypted backup. Verify the contents before restoring. Marknest isolates damaged local records during a rebuild.
- Restore a local draft or choose 保留云端版本 to discard the selected draft and keep the synced copy. Check for newer changes first. If a PIN is enabled, you’ll need it to view, export or restore a full copy.
- Wait for saving to finish before closing Chrome. A forced shutdown or insufficient disk space can prevent the last draft from being saved.

</details>

## Development

Use Node.js 20 or later. The full verification suite also requires Google Chrome, `zip` and `unzip`.

```bash
git clone https://github.com/Monkey0803/marknest.git
cd marknest
npm ci
npm run build
```

Load `dist/` as an unpacked extension at `chrome://extensions`. Rebuild and reload the extension after editing the source.

<details>
<summary>Preview, test and package commands</summary>

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run demo` | Preview the existing `dist/` with sample data that resets on refresh |
| `npm run typecheck` | Run TypeScript checks |
| `npm test` | Run Vitest unit tests |
| `npm run test:browser` | Run preview and Chrome extension tests against the existing `dist/` |
| `npm run package` | Build, verify and write the ZIP and SHA-256 checksum to `artifacts/` |
| `npm run verify` | Run type checks, unit tests, packaging and browser regression tests in order |

After `npm run demo`, open the [light panel](http://127.0.0.1:8899/dev-preview/preview.html), [dark panel](http://127.0.0.1:8899/dev-preview/preview-dark.html), [management tab](http://127.0.0.1:8899/dev-preview/options.html), [open tabs](http://127.0.0.1:8899/dev-preview/preview.html?view=tabs) or [settings](http://127.0.0.1:8899/dev-preview/preview.html?settings=1). Set `PORT` to change the port.

Browser tests use temporary Chrome profiles and cover local format upgrades, corruption recovery, transaction rollback, nested HTML imports, quota exhaustion, conflicting edits across windows and large local libraries. WebDAV tests cover simulated errors and two Chrome profiles connected to a local HTTPS test server. Verify compatibility with your server and Chrome sync across devices separately.

</details>

<details>
<summary>Project layout</summary>

```text
marknest/
├── public/          # MV3 manifest, background service and icons
├── src/
│   ├── components/  # Side panel, management tab and dialogs
│   ├── lib/         # Sync chunks, local storage, imports, backups and WebDAV
│   ├── store/       # Bookmark state, sync scheduling and recovery
│   ├── styles/      # Styles and themes
│   └── App.tsx      # Main interface
├── index.html       # Side panel entry point
├── options.html     # Management tab entry point
├── dev-preview/     # Sample data and preview pages
├── tests/           # Browser tests and fixtures
├── scripts/         # Preview and packaging scripts
├── docs/releases/   # Release notes
└── dist/            # Unpacked Chrome extension
```

</details>
