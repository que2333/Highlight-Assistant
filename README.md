# 划词助手

跨平台（**macOS & Windows**）划词与桌面 AI 助手，基于 **Tauri v2 + Rust 原生划词 Hook** 构建。

## 核心功能

1. **划词悬浮胶囊（鼠标松开自动弹出 / 一键随时开关）**
   - 拖选、双击取词后显示工具栏；Windows 还可选 Ctrl 单键触发，两端均支持取词快捷键。
   - 支持解释、翻译、总结、搜索、复制、引用、优化、问 AI，以及自定义提示词；可拖动排序、启用和禁用。
   - 偏好设置页顶部与系统托盘菜单均支持**一键即时开启/关闭划词悬浮条显示**。
   - **双通道原生取词（借鉴 CherryStudio 方案）**：
     - **macOS**：`CGEventTap` 监听 + `AXUIElement` 辅助功能优先零剪贴板取词 + 剪贴板备份/还原兜底；部分应用可能限制选区读取。
     - **Windows**：`WH_MOUSE_LL` 监听 + `IUIAutomation TextPattern` 优先取词 + `Ctrl+C` 剪贴板备份/还原兜底 + `WS_EX_NOACTIVATE` 不抢焦点浮窗。
   - 设置页按「工具栏 / 功能窗口 / 功能 / 高级」分类，按 Cherry Studio 源码对照字体、颜色、尺寸和控件交互。设置自动保存。
   - 支持窗口跟随位置、记住大小、自动关闭、自动置顶、透明度，以及应用白名单 / 黑名单。黑名单默认为空，升级时移除旧版预设项，保留其他自定义项。
   - 解释、翻译等划词结果使用独立窗口；置顶保留的结果不会被下一次划词覆盖，每个窗口分别控制置顶、最小化、复制、重试和关闭。
2. **自定义模型供应商 & 任意模型 ID**
   - 内置 **OpenCode Go**（默认 `deepseek-v4.1-flash`，支持一键从本机 `~/.local/share/opencode/auth.json` 导入 Key）。
   - 支持**添加自定义 OpenAI 兼容供应商**（名称、Base URL、API Key、模型 ID），支持拉取模型列表与连接测试；可单独指定翻译模型。
3. **按场景自定义模型思考强度（Reasoning Effort）**
   - **划词翻译**：默认关闭思考（`none`），直出译文、极速响应。
   - **划词解释** & **桌面弹窗助手**：可在设置页按场景自由配置思考强度（`默认 / 关闭 / 轻度 / 低 / 中 / 高 / 最大`），快捷问答输入框底部也可临时切换。响应设置采用 Cherry 风格滑杆浮层，支持拖动、滚轮及键盘调节。是否支持由模型服务决定。
4. **全局快捷键桌面弹窗助手（Cherry 风格）**
   - 默认快捷键 `Option+Space`（macOS）/ `Alt+Space`（Windows），可在设置中自定义录制，支持多轮追问与 Markdown 渲染。快捷问答记住上次手动选择的置顶状态，关闭再打开或重启应用后保留。
   - 顶部可搜索并选择已配置模型；底部提供新对话、清空输入、思考强度、发送和停止。对话只在当前进程中保留。
   - 应用、托盘、悬浮工具栏品牌位与快捷问答左上角使用用户提供并去除外围背景的图标；问 AI 和中央欢迎状态使用独立的单色线性图标。配色按 Cherry 语义区分主题色、绿色开关/成功、红色错误/删除及蓝色链接，标题无灰色底块。
5. **截图与贴图（Windows）**
   - 快捷键 `Alt+Z`（可在设置中修改）或托盘菜单开始截图，截图流程参考小旺 AI 截图：框选后在选区旁显示工具栏，工具参数在下方就近展开。
   - 标注支持矩形、圆形、六类箭头/五类线型、画笔、马赛克/模糊、文字、高亮、序号和取色。可选择旧对象移动、缩放、改参和撤销；序号带说明框，高亮支持多个清晰区域及独立的不透明度/模糊参数。
   - 长截图：快捷键 `Alt+C`、托盘菜单或截图工具栏按 `C` 开始，框选后自动滚动拼接，带实时预览。
   - 截图时悬停吸附鼠标下的应用窗口，单击确认，也可直接拖动自由框选。
   - 保存、快捷键、更多设置采用小旺式独立面板。自动归档与手动导出分别记住目录，手动导出可选择自动存入目录或每次选择；勾号复制并按设置自动归档。支持永久、30 天、15 天、7 天保留期限，只清理本程序记录的自动保存图片。
   - 截图解释（`J`）和翻译（`F`）使用合成后的截图与支持图片输入的自有模型，可在截图设置中选择。独立结果窗支持流式输出、复制、重试及 11 种翻译语言，换语言时复用当前截图并取消旧请求。
   - 选区停稳后自动识别二维码，有结果才显示入口；多码可分别选择，链接可按偏好直接跳转，文本结果可复制。取色支持 HEX/RGB 记忆和 Shift 切换，工具快捷键可修改。
   - 「我的图片」按日期展示自动归档截图，支持预览、缩放、拖动、旋转、翻转、复制、导出、贴图和继续编辑；旋转/翻转会作用于实际输出像素。
   - 带壳截图：托盘菜单或截图工具栏按 `K` 选择电脑、手机或平板外壳。外壳图片来自 [mockuphone](https://github.com/oursky/mockuphone)（Apache-2.0，见 [NOTICE](NOTICE)）。
   - OCR 和录屏仍暂缓，范围见 [FEATURE_SUPPORT.md](FEATURE_SUPPORT.md)。
6. **GitHub Releases 发布入口**
   - 设置页或托盘菜单的「查看发布版本」打开 GitHub Releases，当前 UI 不提供应用内自动下载安装更新。

本项目基于 [LiteAsk](https://github.com/DancingLi/LiteAsk) 开发，划词设置与窗口交互参考 [Cherry Studio](https://github.com/CherryHQ/cherry-studio) 源码，并按本项目的设置模型重新实现。

界面参考版本、对应源码与独立应用的差异见 [SOURCE_REFERENCES.md](SOURCE_REFERENCES.md)。
实际功能与限制见 [FEATURE_SUPPORT.md](FEATURE_SUPPORT.md)。不提供朗读、MCP、知识库、笔记引用、附件或语音输入等未接入的功能入口。

## 本地开发与发版

```bash
npm install
npm run dev:preview   # 浏览器查看界面，无需 Rust；AI 为固定演示
npm run tauri:dev      # 本地开发调试
npm run tauri:build    # 打包正式版
```

桌面开发需要 Rust 1.90 或更新版本；Windows 还需 MSVC C++ 工具、Windows SDK 和 WebView2。GitHub Actions 的 Check desktop app 会运行双平台构建与单元测试，并在通过后提供 Windows 预览程序。

### 在 GitHub 生成 Windows exe

在 Actions 中手动运行 `Build Windows exe` 工作流。完成后，`Highlight-Assistant-Windows-release` 产物包含 Release 模式的独立 `划词助手.exe` 和 NSIS 安装包；安装后的主程序也命名为 `划词助手.exe`。默认仅构建产物；勾选 `publish_release` 后，测试和构建成功才会把当前版本说明、EXE、安装包和 SHA-256 校验文件发布到 GitHub Releases。发布下载文件使用稳定的 `Highlight-Assistant.exe` 和版本化 Setup 名称，并保留中文标签。发布前先更新版本号和 `CHANGELOG.md`；已发布版本不覆盖。Windows 设置中的版本更新会在应用内下载并校验正式安装包，然后自动安装和重启。

设置 → 应用设置 → 版本 → 检查更新，可查看最新正式版本和更新说明。Windows 点击「立即更新」后应用内下载并校验安装包，之后自动关闭、安装和重启；其他平台可前往发布页面手动更新。版本检查不读取或上传供应商配置。

Windows 安装版和独立程序共用 `%APPDATA%\LiteAsk\settings.json` 中的本机配置，沿用旧目录以保留已有设置；覆盖安装不会清空供应商和快捷键，配置文件不会随安装包分发。没有配置时，首次启动还会尝试读取本机 OpenCode Go 已有凭据。

### 重新生成图标

保留用户原图 `assets/app-icon-source.png`，使用 Python 和 Pillow 执行 `python scripts/prepare-app-icon.py`，再执行 `npm exec tauri icon -- src-tauri/icons/app-icon.png`。该脚本保留主体的完整圆角边缘，将外围背景设为透明，不拉伸主体。

### 发布新版本（macOS + Windows 双端构建）
1. 同步更新 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 的 `version`。
2. 推送版本 Tag：
   ```bash
   git tag v0.2.1 && git push origin v0.2.1
   ```
3. 发版工作流会构建 macOS（Apple Silicon + Intel）和 Windows 安装包及 Tauri Updater 更新包；GitHub Release 同时上传 `latest.json`、`.sig` 和 macOS 更新归档。Windows 桌面版也可直接下载经 GitHub SHA-256 校验的 Setup 包、安装并重启。
