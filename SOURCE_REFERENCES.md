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

## 对照实现

设置采用「工具栏 / 功能窗口 / 功能 / 高级」分组，保留本项目模型供应商、快捷问答、启动与更新设置。
字体按 Windows 的 Microsoft YaHei UI / Microsoft YaHei / Segoe UI 回退栈设置；主题使用该版本默认绿色、明暗色令牌。
卡片内边距 16px、圆角 12px，内容外边距 24px，标题 15px，正文 14px。开关 44×22px，工具栏高 36px，结果窗口标题栏高 32px。

已接入取词触发方式、工具栏紧凑模式、动作启用与排序、自定义提示词、翻译模型、跟随位置、记住结果窗口大小、自动关闭、自动置顶与透明度。
复制后保留工具栏并显示成功状态；引用把所选内容放入本项目快捷问答输入框。

## 独立应用的范围

本项目继续使用 Tauri 与现有模型接口，并非把 Cherry Studio 的 Electron、数据库或 Agent 运行时整体移植。
应用名称、图标保留「划词助手」。Cherry 主窗口的引用目标在这里对应快捷问答；「问 AI」仍是本项目对话功能，不冒充 Cherry Agent。
朗读按钮使用系统 Web Speech 服务；笔记保存为「文档/Highlight-Assistant」中的 Markdown 文件。Cherry 的 Agent 工作区和内置笔记数据库尚未迁移，因此不能宣称整个 Cherry Studio 的所有交互或功能已完全一致。

`npm run dev:preview` 仅用于浏览器界面预览，演示 AI 结果固定，不读取真实模型凭证、不启动系统取词。
`npm run tauri:dev` 才运行真实桌面能力。两种入口相互独立，预览模拟器不会进入正式构建。
