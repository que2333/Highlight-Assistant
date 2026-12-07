# Cherry Studio 划词助手界面对照

本轮以 CherryHQ/cherry-studio 的源码为界面依据，而非仅凭截图猜测。

- 参考版本：`fa9b3be7ea0bc24a2ac37a43b1e195145f92e8b5`
- 仓库：<https://github.com/CherryHQ/cherry-studio>
- 设置页面：`src/renderer/pages/settings/SelectionAssistantSettings/`
- 设置通用组件：`src/renderer/components/SettingsPrimitives.tsx`
- 工具栏：`src/renderer/components/selection/SelectionToolbarView.tsx`
- 工具栏事件：`src/renderer/windows/selection/toolbar/SelectionToolbar.tsx`
- 功能窗口：`src/renderer/windows/selection/action/`
- 结果窗口创建与会话：`src/main/services/selection/SelectionService.ts`
- 字体：`src/renderer/assets/styles/font.css`
- 颜色与组件令牌：`packages/ui/src/styles/`
- 对话顶部栏：`src/renderer/pages/home/components/ChatNavbar.tsx`
- 消息输入框：`src/renderer/components/composer/ComposerSurface.tsx`
- 对话空状态：`src/renderer/components/chat/primitives/EmptyState.tsx`
- 响应设置浮层与强度滑杆：`src/renderer/components/ModelSpeedControl.tsx`、`ModelSpeedControl.css`
- 思考强度与文案：`src/renderer/utils/reasoning.ts`、`src/renderer/types/reasoning.ts`、`src/renderer/i18n/locales/zh-cn.json`
- 浮层与滑杆基础交互：`packages/ui/src/components/primitives/popover.tsx`、`slider.tsx`（Radix）

## 对照实现

设置采用「工具栏 / 功能窗口 / 功能 / 高级」分组，保留本项目模型供应商、快捷问答、开机启动和发布版本入口。
字体按 Windows 的 Microsoft YaHei UI / Microsoft YaHei / Segoe UI 回退栈设置；保留该版本明暗色表面与边框令牌，颜色按 Cherry 的组件语义分别映射，不统一改红。
卡片内边距 16px、圆角 12px，内容外边距 24px，标题 15px，正文 14px。开关 44×22px，工具栏高 36px，结果窗口标题栏高 32px。

已接入取词触发方式、工具栏紧凑模式、动作启用与排序、自定义提示词、翻译模型、跟随位置、记住结果窗口大小、自动关闭、自动置顶与透明度。
复制后保留工具栏并显示成功状态；引用把所选内容放入本项目快捷问答输入框。
2026-12-01 按用户要求改为独立多开的划词结果窗口，分别管理内容、置顶、模型请求与关闭清理；快捷问答的手动置顶选择持久保存。删除默认黑名单和恢复预设入口，升级时一次性移除原有预设项，保留其他用户自定义项。

## 独立应用的范围

本项目继续使用 Tauri 与现有模型接口，并非把 Cherry Studio 的 Electron、数据库或 Agent 运行时整体移植。
应用名称保留「划词助手」。应用、托盘、工具栏品牌位与快捷问答左上角使用用户提供的插画；原图保存在 `assets/app-icon-source.png`。`scripts/prepare-app-icon.py` 沿主体圆角轮廓去除外围背景并生成透明 PNG，保留主体内部的渐变，再由 Tauri 生成 ICO、ICNS 及各尺寸 PNG。
「问 AI」功能与快捷问答中央空状态改用 Lucide 0.511.0 的 `MessageCircleQuestion` 线性图标，使用正常前景色，不添加彩色底块。Lucide 许可见 `assets/LUCIDE-LICENSE`。快捷问答左上角标题不带灰色背景。
Cherry 主窗口的引用目标在这里对应快捷问答；「问 AI」仍是本项目对话功能，不冒充 Cherry Agent。
2026-11-30 按用户要求删除朗读与保存笔记入口及其实现，不放置 MCP、知识库、引用笔记、附件、语音输入或联网检索等未实现的聊天操作。
快捷问答采用用户最后一张 Cherry 截图的顶部助手/模型选择、居中欢迎状态、底部圆角输入框与工具行布局。模型选择接入当前请求的真实供应商设置，保留新对话、清空输入、思考强度、发送、停止及窗口控制。
思考入口使用 Cherry「响应设置」浮层与强度滑杆的结构、尺寸和交互，文案为「默认 / 关闭 / 轻度 / 低 / 中 / 高 / 最大」。支持鼠标拖动、滚轮、方向键、Home/End、默认/关闭快捷动作、Escape 和外部点击关闭；设置对话框内同样使用该控件。仅映射现有接口的 `default/none/minimal/low/medium/high/max`，不添加未支持的档位。滑杆与「更智能」共用 Cherry `primary`（默认 brand-500）；最大档按原源码使用主题色至紫色的渐变与紫色粒子。
模型入口改为可搜索浮层，支持键盘选择；列表来自本应用已配置的供应商与模型，没有增加未实现的 Cherry 模型能力。

## 快捷助手

参照 Cherry Studio 的快捷助手入口、方向键选择和四种操作。总结和解释使用其简体中文提示短句。翻译沿用标记原文范围、保留格式和同语言返回原文的规则，并适配本项目的 OpenAI 兼容请求。[快捷助手动作](https://github.com/CherryHQ/cherry-studio/blob/814fc928208e085e0bbd5b081c5fa0c7bc413bb9/src/renderer/components/quickAssistant/home/components/FeatureMenus.tsx) · [简体中文提示词](https://github.com/CherryHQ/cherry-studio/blob/814fc928208e085e0bbd5b081c5fa0c7bc413bb9/src/renderer/i18n/locales/zh-cn.json#L3953) · [翻译模板](https://github.com/CherryHQ/cherry-studio/blob/814fc928208e085e0bbd5b081c5fa0c7bc413bb9/src/shared/ai/prompts.ts#L47)

## 配色语义

以 UI token 的 primitive、providers、status-legacy 层和 `product.css`、`shadcn.css` 的角色映射为准：普通滑杆/强调文字用 `primary`，开关按 `switch.tsx` 固定为 brand-600，链接用 blue-600（深色 blue-400）。错误用 error，删除悬停用 destructive，成功状态用 success，启动警告用 warning。2026-11-30 按用户澄清撤销全局红色覆盖；已提供的图片图标和无灰底标题保留。
自动下载安装更新的入口改为「查看发布版本」，打开 GitHub Releases，不再把尚未提供发布产物的更新流程呈现为可用功能。

`npm run dev:preview` 仅用于浏览器界面预览，演示 AI 结果固定，不读取真实模型凭证、不启动系统取词。
`npm run tauri:dev` 才运行真实桌面能力。两种入口相互独立，预览模拟器不会进入正式构建。
