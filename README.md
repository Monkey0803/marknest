<p align="center"><strong>简体中文</strong> · <a href="README_EN.md" lang="en">English</a></p>

<p align="center">
  <img src="public/icons/icon128.png" width="80" height="80" alt="Marknest">
</p>
<h1 align="center">Marknest · 书签管家</h1>
<p align="center">在 Chrome 侧边栏收藏网页、定位当前书签，用分组和标签整理常用链接。</p>
<p align="center">
  <a href="https://github.com/Monkey0803/marknest/releases/latest"><img src="https://img.shields.io/github/v/release/Monkey0803/marknest" alt="最新版本"></a>
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4" alt="Chrome Manifest V3">
  <img src="https://img.shields.io/badge/React-18-087EA4" alt="React 18">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6" alt="TypeScript 5">
</p>
<p align="center">
  <a href="https://github.com/Monkey0803/marknest/releases/latest"><strong>立即下载</strong></a> ·
  <a href="#快速安装">安装指南</a> ·
  <a href="#核心特性">功能介绍</a> ·
  <a href="#使用指南">使用指南</a> ·
  <a href="docs/releases/v2.1.0.md">更新日志与升级指南</a>
</p>

![浏览网页时，在右侧的 Marknest 面板中查看和整理书签](store-assets/out/01-bookmarks.png)

## 核心特性

| 想做什么 | Marknest 能帮你 |
| --- | --- |
| 收藏当前网页 | 侧栏自动填入标题和网址，也可右键收藏链接或批量保存打开的标签页 |
| 找到正在看的页面 | 切换标签页时自动展开对应分组并高亮书签，点击「已打开」可回到已有标签页 |
| 整理大量书签 | 拖动多级分组，批量修改标签、标题和备注，预览并合并重复书签 |
| 重用常用搜索 | 组合域名、分组、标签、日期和阅读状态，把查询保存为智能文件夹 |
| 管理跨设备数据 | 默认使用 Chrome 同步，也可将大书签库迁至本机，按需通过 WebDAV 手动交换加密副本 |
| 找回误删或改错的书签 | 比较历史版本，按需恢复一条书签、一个分组的内容或整个书签库 |

## 快速安装

1. 从 [GitHub Releases](https://github.com/Monkey0803/marknest/releases/latest) 下载扩展包 `marknest-v2.1.0.zip`，跳过页面中的 Source code 源码包。
2. 解压到固定目录，找到直接包含 `manifest.json` 的文件夹。
3. 在 Chrome 地址栏输入 `chrome://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择上一步的文件夹。

点击工具栏扩展菜单中的 Marknest 打开侧边栏。首次使用可直接点「收藏当前页面」，或选「预览 Chrome 书签」批量导入。

> **升级前先备份，请勿先卸载。** 关闭侧栏和管理页，将新版解压到原目录，再到扩展管理页重新加载。升级后保留当前存储模式。本机库在首次写入时转换为新格式，旧版无法直接读取。降级前请先导出完整备份。[查看升级步骤](docs/releases/v2.1.0.md)

<details>
<summary>可选：在 macOS 校验下载文件</summary>

下载同一版本的 `.zip.sha256` 文件，与 ZIP 放在同一目录。在该目录运行以下命令，确认结果为 `OK` 后再解压。

```bash
shasum -a 256 -c marknest-v2.1.0.zip.sha256
```

</details>

## 界面一览

| 从当前标签页收藏 | 新建分组 |
| --- | --- |
| ![查看打开的标签页并选择收藏目标](store-assets/out/02-current-tabs.png) | ![为新分组设置名称和颜色](store-assets/out/03-new-group.png) |
| **同步诊断** | **分组配色** |
| ![查看存储占用和同步信息](store-assets/out/04-sync-diagnostic.png) | ![为分组选择自定义颜色](store-assets/out/05-color-picker.png) |

## 使用指南

在侧栏点「＋」收藏当前页，或在「当前标签页」选择窗口范围和「收藏到」分组，批量收藏时会跳过已有网址。需要更多空间时，点顶栏放大图标在独立标签页管理书签。

### 搜索与快捷键

在书签搜索框输入 `domain:github.com tag:开发 未读`，就能找到标有「开发」且仍在阅读清单中的 GitHub 链接。点「筛选与最近搜索」可将条件保存为智能文件夹。

| 默认快捷键 | 操作 |
| --- | --- |
| `⌘/Ctrl + K` | 搜索书签、分组和命令 |
| `/` | 聚焦书签搜索或标签页筛选 |
| `⌘/Ctrl + N` | 新建书签 |
| `⌘/Ctrl + Shift + L` | 定位当前页面所在的分组和书签 |
| `X` / `⌘/Ctrl + A` | 进入多选 / 全选筛选结果 |
| `⌘/Ctrl + Z` / `⌘/Ctrl + Shift + Z` | 撤销 / 重做 |

<details>
<summary>组合搜索、阅读清单与键盘导航</summary>

- 普通关键词可匹配标题、网址、备注、标签和分组路径。多个词可以命中不同字段，英文双引号可限定连续短语。
- 用 `group:工作 tag:"设计 系统"` 限定分组和标签，用 `after:2026-01-01 before:2026-07-01` 筛选日期。也可组合 `pinned`、`unread`、`untagged`。
- 按回车保存搜索历史。智能文件夹只保存搜索框内的条件，作用于全部可见书签。要保留分组限制，请在查询中写入 `group:` 条件。
- 在书签「…」菜单中加入「稍后阅读」，打开后自动移出清单。「最近访问」只统计通过 Marknest 打开的记录。
- 用方向键选择、回车打开、Esc 退出多选或关闭弹窗。常用按键可在「设置 → 快捷键」修改。大列表按需渲染，查找全部结果请用扩展内搜索。

</details>

<details>
<summary>分组、拖动、批量编辑与去重</summary>

- 在「分组」旁点「＋ 新建」，进入某个分组后点「＋ 子分组」。拖动分组到另一组即可嵌套，拖到「分组」标题可移回顶层。删除分组时，书签和子分组上移一级。
- 拖动书签调整顺序，拖到目标分组更改归属。按住 Shift 连选后，可批量移动、增删标签或点「编辑」预览备注、网址前缀和标题变更。
- 在「标签 → 管理」合并写法不同的标签。在「设置 → 自动标签」按域名或关键词配置规则。收藏时可清理追踪参数，在「设置 → 常规」中切换。
- 在「数据与整理 → 智能去重」核对保留项、标签和备注后合并。冗余项进入回收站，可撤销。常用编辑操作最多可连续撤销 20 步。
- 「整理与巡检」会推荐分组并列出闲置书签。「设置 → 分层存储」可预览、归档或取回书签。健康检查会访问可见网址，网络异常也可能导致失败，请复查后再删除。
- 可从分组设置导出只读 HTML 分享页。分享前请检查文件中包含的链接。

</details>

<details>
<summary>侧栏定位、显示与导航</summary>

- 侧栏默认跟随当前网页跳转并高亮。搜索、筛选、多选或编辑时暂停跳转。点准星可清除筛选并重新定位，独立大窗口需手动定位。
- 设置中可选择「仅高亮」或关闭定位，也可以切换紧凑模式和位置记忆。窄侧栏点左上角菜单展开导航，宽窗口可拖动分隔条。
- 支持列表和网格、浅色和深色或跟随浏览器。可按更新时间、标题或访问次数排序，手动排序时支持置顶。底栏「洞察」可查看常用域名、标签和收藏趋势。

</details>

## 存储与同步

在「数据与整理」查看当前模式和预计占用。**书签库有两种存储模式**，WebDAV 是本机模式下可选的手动备份方式。

| 方式 | 适用场景 | 更新方式 |
| --- | --- | --- |
| Chrome 同步存储（默认） | 多台 Chrome 共用书签库 | 同一扩展 ID、同一 Google 账户且开启同步后，由 Chrome 分发更新 |
| 本机存储 | 大量书签或仅在本机使用 | 写入当前浏览器配置的 IndexedDB，容量受浏览器配额和设备空间限制 |
| 本机存储 + WebDAV | 自行管理跨设备副本 | 手动上传加密文件，在另一台设备下载、预览并确认导入 |

**「设置 → 浏览器同步」单独控制 Chrome 原生书签的增量导入。** 开启后，浏览器书签的新增、改名、移动和删除会同步到 Marknest。首次导入已有书签请使用「预览 Chrome 书签」。

> **覆盖前请导出备份。** 完整 JSON 和加密备份恢复时会覆盖书签、分组、回收站和设置。PIN 只限制界面访问，本机库、历史副本、迁移快照和普通 JSON 均未加密。加密备份使用独立口令，遗失后无法找回。

<details>
<summary>比较历史版本，恢复单条书签、分组或整个库</summary>

打开 **「数据与整理 → 本地备份与恢复 → 历史备份与文件恢复」**。每天首次修改已有库前，以及导入覆盖、批量编辑或迁移等操作前，Marknest 会保留上一份已提交的版本。

- 选择副本，查看整库恢复预计新增、更新和移除的书签数量。点「导出此副本」可另存普通 JSON。
- 当前库可正常读取且两份数据的 PIN 设置一致时，可搜索历史书签或分组。局部恢复替换同 ID 书签并补齐缺失的父分组，保留其他书签和现有分组。
- 「恢复完整书签库」会覆盖当前库。Chrome 同步模式下，修改可能同步到其他设备。

历史副本仅存本机。每种模式默认保留 7 天、最多 128 MB，可选 7 或 30 天，以及 32、128 或 512 MB。达到空间上限时，旧副本可能提前清理。卸载扩展前请将加密备份另存到浏览器配置目录之外。

</details>

<details>
<summary>导入 Chrome、HTML 或 JSON，导出完整备份</summary>

- 在「数据与整理」预览新增、重复、分组和预计占用后再确认。预览期间书签库有变化时，请重新预览。
- Chrome 和 HTML 导入会跳过重复网址。两者都能保留多级目录，HTML 导入会区分不同父目录下的同名分组。开启浏览器增量同步后，原生书签删除默认进入回收站，关闭「删除同步到回收站」会永久移除对应书签。
- 通用 HTML 只导出可见书签，排除回收站和未解锁的私密分组。完整 JSON 包含私密分组和回收站，请妥善保存。
- 两种存储模式均可「导出加密备份」。输入独立口令加密完整副本，恢复时在同一区域读取文件并输入原口令。

</details>

<details>
<summary>迁移到本机或返回 Chrome</summary>

1. 关闭其他 Marknest 窗口，等待保存完成，处理未同步修改并导出完整备份。
2. 在「数据与整理」点「迁移到本机」。扩展校验快照后将书签库复制到本机，其他设备继续使用原 Chrome 库。
3. 返回时，选「迁移到 Chrome」会用本机内容覆盖同步库，容量不足或原版本已变化时会停止。选「切回并保留 Chrome 版本」则保留 Chrome 内容，本机修改不会上传。

「查看迁移前备份」可预览并恢复最近一次迁移前的快照。下次迁移会替换它。超出同步容量的大库请先切到本机模式再导入。

</details>

<details>
<summary>通过 WebDAV 手动传输加密副本</summary>

1. 在本机模式展开「加密备份与 WebDAV 手动同步」，填写备份口令、最终 HTTPS 文件地址和可选的用户名、应用密码。
2. 首次使用时授予目标主机访问权限。服务器须支持 GET、条件 PUT 和强 ETag。
3. 已有远端副本时先下载比较，再决定导入或上传。**上传会替换整个远端文件，两个版本不会自动合并。** 遇到版本冲突请重新下载并核对。

</details>

## 常见问题

<details>
<summary>显示「Chrome 存储」，为什么另一台设备还没收到更新？</summary>

该状态仅表示当前 Chrome 已接受写入或成功读取。扩展通过 `chrome.storage.sync` 保存压缩分片，并监听浏览器传来的变化。跨设备到达时间由 Chrome 决定。

确认两端都使用 Chrome 同步存储、登录同一账户并开启同步。在「数据与整理 → 同步诊断」对比扩展 ID、分片和占用。当前固定 ID 为 `ogmcaogpefjcmpblhbpcfmifipflecnb`。使用过不同 ID 的旧版时，请先从旧版导出数据，再切换版本。[旧版同步排查](同步问题修复说明.md)

</details>

<details>
<summary>同步空间不足，还能存多少条书签？</summary>

可用条数取决于网址、标题、备注等数据压缩后的大小。归档和移入回收站仍会占用空间。建议先导出备份，再按需清理回收站或迁移到本机模式。

</details>

<details>
<summary>读取失败、分片缺失或有未同步修改，如何恢复？</summary>

- 读取失败时会暂停写入。先等待 Chrome 同步并点「重新读取」。写入失败时，已落盘的修改会保留，可在解决容量或网络问题后重试。
- 书签库校验失败时，可点「查看与恢复」核对最近快照，也可展开「历史备份与文件恢复」，选择历史版本或读取普通 JSON、加密备份。确认内容后再恢复。重建本机库时会隔离损坏记录。
- 有未同步草稿时，可恢复本地修改，或选「保留云端版本」放弃所选草稿。版本已变化时请先核对最新内容。启用 PIN 后，查看、导出或恢复完整副本需要验证。
- 关闭浏览器前请等待保存完成。强制退出或磁盘空间不足时，最后一次编辑可能来不及保存。

</details>

## 开发指南

使用 Node.js 20+。完整验证还需安装 Google Chrome、`zip` 和 `unzip`。

```bash
git clone https://github.com/Monkey0803/marknest.git
cd marknest
npm ci
npm run build
```

在 `chrome://extensions` 加载仓库的 `dist/` 目录。修改源码后重新构建并重新加载扩展。

<details>
<summary>开发预览、测试与打包命令</summary>

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动 Vite 开发服务 |
| `npm run demo` | 用已有的 `dist/` 和模拟数据启动预览，刷新后重置 |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 运行 Vitest 单元测试 |
| `npm run test:browser` | 用已有的 `dist/` 运行预览和 Chrome 扩展回归测试 |
| `npm run package` | 构建、校验并输出 ZIP 和 SHA-256 文件到 `artifacts/` |
| `npm run verify` | 依次执行类型检查、单元测试、构建打包和浏览器回归 |

运行 `npm run demo` 后可打开 [浅色侧栏](http://127.0.0.1:8899/dev-preview/preview.html)、[深色侧栏](http://127.0.0.1:8899/dev-preview/preview-dark.html)、[独立大窗口](http://127.0.0.1:8899/dev-preview/options.html)、[当前标签页](http://127.0.0.1:8899/dev-preview/preview.html?view=tabs) 或 [设置](http://127.0.0.1:8899/dev-preview/preview.html?settings=1)。端口可通过 `PORT` 修改。

浏览器测试使用临时 Chrome 配置，覆盖旧版本机库升级、损坏恢复、事务回滚、HTML 多级目录导入、容量不足、双窗口冲突和本机大库等场景。WebDAV 使用模拟响应，实际服务器兼容性和跨设备 Chrome 同步需另行验证。

</details>

<details>
<summary>项目结构</summary>

```text
marknest/
├── public/          # MV3 清单、后台服务和扩展图标
├── src/
│   ├── components/  # 侧栏、管理页和对话框组件
│   ├── lib/         # 同步分片、本机库、导入、备份与 WebDAV
│   ├── store/       # 书签状态、同步调度与恢复
│   ├── styles/      # 界面样式和主题
│   └── App.tsx      # 主界面
├── index.html       # 侧边栏入口
├── options.html     # 独立管理页入口
├── dev-preview/     # 模拟数据预览页
├── tests/           # 浏览器测试和测试数据
├── scripts/         # 预览与打包脚本
├── docs/releases/   # 版本说明
└── dist/            # Chrome 可加载的构建产物
```

</details>
