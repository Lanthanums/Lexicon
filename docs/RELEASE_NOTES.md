# Lexicon v5.0

## 中文

- **分享与换机**　普通备份包含词库和学习记录，省略查词服务、地址和密钥。导入默认保留本机服务配置。换机时，如需一并迁移服务，请在导出和导入时分别勾选。完整备份可能含明文密钥，请妥善保管。
- **读取与恢复**　自动保存增加独立版本号。两份同版本的词库内容不同时，可对照查看并选择。读取异常时先以只读方式打开，可重试、搜索和另存。恢复导入前的词库时会检查两份副本。上次导入中断后，重启会核对恢复记录，无法确定时可稍后选择。
- **退出保护**　正常退出桌面版前会检查最后一次保存。磁盘写入失败时会说明浏览器副本是否可用，可重试、导出普通备份、留在窗口或确认退出。强制结束进程仍可能丢失未保存的修改。
- **分组与编辑**　一个词可以同时加入多个自定义组，形近组仍保持唯一。手写组名会一直保留，清空后恢复自动命名。只改笔记或顺序不会改写来源不明的旧组名。释义列表、成员或排序发生冲突时，可分别比较并选择，确认后再保存。
- **学习记录**　整轮题目全部跳过时显示「本轮未计分」，已有错题仍可重练。历史小数熟练度四舍五入到整数，答题记录和既有复习时间保持不变。
- **兼容与查词**　新版 JSON 带有格式版本，仍可读取旧版无版本号的词库。遇到不支持的格式会停止导入。桌面版与开发预览共用词典请求规则。

### Windows x64

桌面显示版本为 **v5.0**，程序和安装包版本为 **5.0.0**。覆盖安装沿用现有数据目录。升级前请关闭旧版并保留完整的旧资料副本。旧版可能无法识别多重自定义组和保存版本号。回退时请使用搭配旧版保留的资料副本。

本地安装包未签名，可使用 `SHA256SUMS.txt` 核对文件。

## English

- **Sharing and transfers**　Standard backups include your library and study history. They omit dictionary providers, custom endpoints and keys. Imports keep local services by default. Opt in on both export and import for a private transfer. Protect these files as they can contain plain-text credentials.
- **Recovery**　Autosaves carry their own revision. Compare conflicting copies with the same revision before selecting one. A read failure opens a read-only view with retry, search and export. Restore checks both pre-import copies. After an interruption, startup checks the recovery record and allows an uncertain decision to be deferred.
- **Closing the app**　Normal desktop exit checks the last save. If disk storage fails, the app reports whether the browser copy succeeded. Retry, export, stay in the app or confirm exit. Forced termination can still lose unsaved changes.
- **Grouping and editing**　A word may belong to multiple custom groups and keeps one spelling group. Clearing a manual name restores automatic naming. Notes and ordering changes preserve legacy names of uncertain origin. Review competing definitions and member order separately before saving.
- **Practice**　A fully skipped round is unscored. Previous mistakes remain available. Fractional mastery levels round to the nearest integer without rescheduling reviews or changing answer counts.
- **Compatibility**　JSON backups have a format version. Older unversioned documents remain readable. Unsupported versions cannot be imported. Desktop and development previews share dictionary request rules.

### Windows x64

The app displays **v5.0**. The installer and application use **5.0.0**. Close the old app and keep a full copy of its profile before upgrading in place. Use the matching old profile if rolling back, as earlier versions may interpret overlapping custom groups or autosave revisions differently.

The local installer is unsigned. Use `SHA256SUMS.txt` to verify it.

# Lexicon v4.1

## 中文

- **互动教学**　从练习目录选择单词分组、合并词组、成员排序或熟练度调整。每项操作都有演示，支持重试和跳过。练习使用临时示例词库，退出后返回原页面。
- **词库与搜索**　常规桌面窗口采用三列词卡。搜索结果标出匹配文字，定位后仅高亮目标单词。录入区和工具栏在滚动时保持可用。
- **词组编辑**　新建词组时，可直接搜索单词、音标或释义。使用方向键选择候选词，按下回车键添加。已选成员集中显示，支持移除和排序。
- **学习与复习**　今日学习采用无外框布局。综合抽查调整了选项排列，并修复未来七天图表的刻度裁切。
- **界面与启动**　统一深浅主题下的弹窗、菜单、悬浮提示和撤销通知。桌面启动时在后台读取词库快照，按需加载历史图表。

### Windows x64

首次使用可选择安装包，或完整解压免安装版后运行 `Lexicon.exe`。两种版本默认共用当前 Windows 用户的本地词库。新用户的词库为空，升级会继续使用已有词库。升级前建议在「设置」中导出 JSON 备份。

安装包未进行代码签名。可使用 `SHA256SUMS.txt` 核对下载文件。

## English

- **Interactive guide** — Choose any of four lessons on grouping, merging, ordering and mastery. Preview each gesture, retry or skip it. The temporary practice library is discarded when you return to your page.
- **Library and search** — A three-column layout fits typical desktop windows. Search highlights matching text, then briefly marks the selected word. Entry and sorting controls stay accessible while scrolling.
- **Group editor** — Search by word, pronunciation or definition. Use the arrow keys and Enter to add members, then remove or reorder them in one place.
- **Study and review** — A more open daily view, balanced quiz controls and fully visible axis labels in the seven-day forecast.
- **Interface and startup** — Dialogs, menus, tooltips and undo notifications share the same styling across themes. Desktop startup reads the library snapshot in the background and loads historical charts on demand.

### Windows x64

Run the installer or extract the portable ZIP in full and open `Lexicon.exe`. Both editions share the current Windows user's local library. New profiles start empty. Existing libraries remain available after upgrading. Export a JSON backup from Settings before upgrading.

The installer is unsigned. Use `SHA256SUMS.txt` to verify the downloads.
