# 划词助手

跨平台（**macOS & Windows**）划词与桌面 AI 助手，基于 **Tauri v2 + Rust 原生划词 Hook** 构建。

## 核心功能

1. **划词悬浮胶囊（鼠标松开自动弹出 / 一键随时开关）**
   - 拖选、双击取词后显示工具栏；Windows 还可选 Ctrl 单键触发，两端均支持取词快捷键。
   - 支持解释、翻译、总结、搜索、复制、引用、优化、问 AI，以及自定义提示词；可拖动排序、启用和禁用。
   - 偏好设置页顶部与系统托盘菜单均支持**一键即时开启/关闭划词悬浮条显示**。
   - **双通道原生取词（借鉴 CherryStudio 方案）**：
     - **macOS**：`CGEventTap` 监听 + `AXUIElement` 辅助功能优先零剪贴板取词 + 剪贴板完整备份/还原兜底（完美支持 Chrome / Electron / PDF）。
     - **Windows**：`WH_MOUSE_LL` 监听 + `IUIAutomation TextPattern` 优先取词 + `Ctrl+C` 剪贴板备份/还原兜底 + `WS_EX_NOACTIVATE` 不抢焦点浮窗。
   - 设置页按「工具栏 / 功能窗口 / 功能 / 高级」分类，按 Cherry Studio 源码对照字体、颜色、尺寸和控件交互。设置自动保存。
   - 支持窗口跟随位置、记住大小、自动关闭、自动置顶、透明度，以及应用白名单 / 黑名单。
2. **自定义模型供应商 & 任意模型 ID**
   - 内置 **OpenCode Go**（默认 `deepseek-v4.1-flash`，支持一键从本机 `~/.local/share/opencode/auth.json` 导入 Key）。
   - 支持**添加自定义 OpenAI 兼容供应商**（名称、Base URL、API Key、模型 ID），支持拉取模型列表与连接测试；可单独指定翻译模型。
3. **按场景自定义模型思考强度（Reasoning Effort）**
   - **划词翻译**：默认关闭思考（`none`），直出译文、极速响应。
   - **划词解释** & **桌面弹窗助手**：可在设置页按场景自由配置思考强度（`关闭 / 极简 / 低 / 中 / 高 / 最高 / 默认`），浮窗顶部也支持随时临时切换。
4. **全局快捷键桌面弹窗助手（豆包 / Spotlight 风格）**
   - 默认快捷键 `Option+Space`（macOS）/ `Alt+Space`（Windows），可在设置中自定义录制，支持多轮追问与 Markdown 渲染。
5. **内置 GitHub Releases 自动更新**
   - 基于 Tauri v2 Updater 签名校验机制，可在设置页或托盘菜单检查更新。发布与签名配置完成后才能使用在线升级。

本项目基于 [LiteAsk](https://github.com/DancingLi/LiteAsk) 开发。划词应用筛选默认名单参考 [Cherry Studio](https://github.com/CherryHQ/cherry-studio) 的选择助手预设，并按本项目的设置模型重新实现。

界面参考版本、对应源码与独立应用的差异见 [SOURCE_REFERENCES.md](SOURCE_REFERENCES.md)。

## 本地开发与发版

```bash
npm install
npm run dev:preview   # 浏览器查看界面，无需 Rust；AI 为固定演示
npm run tauri:dev      # 本地开发调试
npm run tauri:build    # 打包正式版
```

桌面开发需要 Rust 1.90 或更新版本；Windows 还需 MSVC C++ 工具、Windows SDK 和 WebView2。GitHub Actions 的 Check desktop app 会运行双平台构建与单元测试，并在通过后提供 Windows 预览程序。

### 发布新版本（自动触发 macOS + Windows 双端构建与热更新）
1. 同步更新 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 的 `version`。
2. 推送版本 Tag：
   ```bash
   git tag v0.2.1 && git push origin v0.2.1
   ```
3. GitHub Actions 将自动编译、签名并发布 macOS（Apple Silicon + Intel）和 Windows 安装包及 `latest.json`，所有已安装客户端即可一键自动更新。
