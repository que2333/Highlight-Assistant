# Cherry Studio 划词助手界面对照

本轮以 CherryHQ/cherry-studio 的源码为界面依据，而非仅凭截图猜测。

- 参考版本：`fa9b3be7ea0bc24a2ac37a43b1e195145f92e8b5`
- 仓库：<https://github.com/CherryHQ/cherry-studio>
- 设置页面：`src/renderer/pages/settings/SelectionAssistantSettings/`
- 设置通用组件：`src/renderer/components/SettingsPrimitives.tsx`
- 工具栏：`src/renderer/components/selection/SelectionToolbarView.tsx`
- 工具栏事件：`src/renderer/windows/selection/toolbar/SelectionToolbar.tsx`
- 功能窗口：`src/renderer/windows/selection/action/`
- 字体：`src/renderer/assets/styles/font.css`
- 颜色与组件令牌：`packages/ui/src/styles/`
- 对话顶部栏：`src/renderer/pages/home/components/ChatNavbar.tsx`
- 消息输入框：`src/renderer/components/composer/ComposerSurface.tsx`
- 对话空状态：`src/renderer/components/chat/primitives/EmptyState.tsx`

## 对照实现

设置采用「工具栏 / 功能窗口 / 功能 / 高级」分组，保留本项目模型供应商、快捷问答、开机启动和发布版本入口。
字体按 Windows 的 Microsoft YaHei UI / Microsoft YaHei / Segoe UI 回退栈设置；主题使用该版本默认绿色、明暗色令牌。
卡片内边距 16px、圆角 12px，内容外边距 24px，标题 15px，正文 14px。开关 44×22px，工具栏高 36px，结果窗口标题栏高 32px。

已接入取词触发方式、工具栏紧凑模式、动作启用与排序、自定义提示词、翻译模型、跟随位置、记住结果窗口大小、自动关闭、自动置顶与透明度。
复制后保留工具栏并显示成功状态；引用把所选内容放入本项目快捷问答输入框。

## 独立应用的范围

本项目继续使用 Tauri 与现有模型接口，并非把 Cherry Studio 的 Electron、数据库或 Agent 运行时整体移植。
应用名称保留「划词助手」，应用、托盘、工具栏、问 AI 与快捷问答统一使用蓝紫色对话图标。图形来源为 Lucide 0.511.0 的 `message-square-text`，许可见 `assets/LUCIDE-LICENSE`；应用图标源图为 `src-tauri/icons/app-icon.png`，网页使用同图缩小版本。
Cherry 主窗口的引用目标在这里对应快捷问答；「问 AI」仍是本项目对话功能，不冒充 Cherry Agent。
2026-11-30 按用户要求删除朗读与保存笔记入口及其实现，不放置 MCP、知识库、引用笔记、附件、语音输入或联网检索等未实现的聊天操作。
快捷问答采用用户最后一张 Cherry 截图的顶部助手/模型选择、居中欢迎状态、底部圆角输入框与工具行布局。模型选择接入当前请求的真实供应商设置，保留新对话、清空输入、思考强度、发送、停止及窗口控制。
自动下载安装更新的入口改为「查看发布版本」，打开 GitHub Releases，不再把尚未提供发布产物的更新流程呈现为可用功能。

`npm run dev:preview` 仅用于浏览器界面预览，演示 AI 结果固定，不读取真实模型凭证、不启动系统取词。
`npm run tauri:dev` 才运行真实桌面能力。两种入口相互独立，预览模拟器不会进入正式构建。
