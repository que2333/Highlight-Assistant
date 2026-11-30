# 划词助手界面验收 · 2026-11-30 · 550edf8

本轮覆盖用户指定 App 图标、完整透明抠图、独立问 AI 图标、无灰底的快捷问答标题、Cherry 响应设置交互和红色强调色。上轮报告保存在 `docs/qa/previous-ui-qa.md`，其图标及绿色主题结论不适用于本轮。

## 对照依据与证据

- source visual truth path：用户提供的 `划词助手图标.png`，原始 1024×1536 图片保存在 `assets/app-icon-source.png`。按实际主体轮廓抠图，主体内部原有渐变保留，主体外透明。
- 标题灰底修改依据：用户提供的 `codex-clipboard-c84cd97f-d50e-47a5-8e42-4d282805a45a.png`，要求移除标题后灰色底块。
- Cherry 源码参考版本：`fa9b3be7ea0bc24a2ac37a43b1e195145f92e8b5`。响应设置依据 `ModelSpeedControl.tsx` / `.css`、中文 locale、Radix popover / slider 基础组件；完整路径见 `SOURCE_REFERENCES.md`。
- implementation screenshot path：`docs/qa/quick-ask-user-icon.png`、`reasoning-high.png`、`reasoning-max-red.png`、`reasoning-red-480.png`、`settings-reasoning-user-icon.png`、`native-reasoning-red.png`。最后一张来自实际 Windows 程序窗口。
- 图标对照：`docs/qa/app-icon-cutout-comparison.png`，在同一张图中核对原图局部、棋盘格透明底及深色底，检查圆角边缘、外部背景与主体内容。
- state：浅色主题、空对话；分别检查高/最大档、默认/关闭动作、设置原生 dialog、模型搜索。窄窗口 DOM 测量为快捷问答 480×600、设置 520×800，均无水平溢出。浏览器截图工具可能缩放输出，尺寸结论依据 DOM 实测，不依据截图像素推算。

## 视觉核对

| 表面 | 结果 |
| --- | --- |
| 字体与文案 | 保留现有 Windows 字体栈与 12px 工具控件字号。强度文案为默认、关闭、轻度、低、中、高、最大；入口名称为响应设置，不显示“高思考”等扩写。 |
| 布局与层级 | 响应浮层宽 288px、圆角 8px、内边距 12px、上侧优先、末端对齐、间距 8px；设置 dialog 内的浮层实际挂载到 dialog 中，无遮挡。 |
| 颜色 | 用户要求优先于 Cherry 默认绿色：滑杆 #e5484d，强调文字 #c93640，最大档渐变及粒子也保持红色系。浅色主题中实测滑杆 rgb(229,72,77)、“更智能” rgb(201,54,64)。深色主题配置了较亮红色，未切换系统主题做视觉测试。 |
| 图像与图标 | 左上角使用用户 App 图片；问 AI 与中央欢迎区使用 MessageCircleQuestion 线性图标。PNG 各角 alpha=0，主体轮廓完整，生成 ICO/ICNS 和应用内缩略图。标题背景实测 rgba(0,0,0,0)。 |
| 功能范围 | 只展示已有的七档接口值；未增加 MCP、知识库、笔记、语音或其他占位功能。模型浮层列表来自已配置供应商。 |

没有 Cherry 该版本响应浮层的运行截图，因此本报告只证明源码结构、文案与列明交互的对照情况，不声称该控件逐像素一致。用户指定图标、红色强调色和无灰底标题属于明确要求的视觉差异。

## 交互验证

- 滑杆支持鼠标拖动（低→高）、方向键（中→高）、End（最大）、滚轮增档。修复首次打开时监听器早于 Portal 挂载的问题，重新检查滚轮已生效。
- 默认与关闭按钮更新当前档位并保持浮层打开。Escape 关闭浮层并把焦点还给入口，不关闭快捷问答；设置 dialog 内 Escape 也保留外层对话框。
- 在设置中修改快捷问答档位后，浮层和入口同步更新；保存调用仍使用原来的设置 API。
- 模型浮层支持搜索“备用”并按 Enter 选择，入口随之显示备用演示模型。未发起真实 AI 请求。
- 480px 问答视口实测浮层左右边界约 131 / 419px；520px 设置视口约 198 / 483px，都在视口内。临时浏览器视口覆盖已恢复。

## 构建与边界

- `npm run build`、`git diff --check` 通过；检查 256/1024px 源图及 32/128px 平台 PNG 的四角完全透明。
- 代码提交 `550edf8` 已推送。双平台桌面检查运行 `46409807765` 的 Windows / macOS 前端构建与 Rust 测试全部通过，Windows 预览可执行程序构建成功。
- Windows 预览 artifact `15373084627` 下载后的 ZIP SHA256 与 GitHub digest 一致：`c4752b6bfc98e3480186c6175702e577dc2c3a417cfa52a11ed5eddd434ddf6c`。
- 实际启动 `Highlight-Assistant-preview-550edf8/liteask.exe`，停止的仅是代理启动的上一轮预览。核对新图标、无灰底标题、中央线性图标与红色响应浮层；通过桌面点击把轻度改为高，随后 Escape 只关闭浮层，快捷问答保持显示。没有发送真实模型请求。
- 不使用上一轮 `43ed7b8` 的 CI 或桌面截图证明本轮通过。不会为 UI 验证消耗真实模型额度。
- 本轮未完整重测系统取词、跨显示器位置、自动启动、macOS 桌面交互，也未验证所有模型服务对各档位的支持。

final result: 列明的浏览器与 Windows 桌面视觉/交互检查、双平台 CI 均通过；未覆盖项见本报告边界说明。
