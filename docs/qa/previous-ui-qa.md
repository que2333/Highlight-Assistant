# 历史界面验收 · 2026-11-30 · 43ed7b8

本文件只记录上一轮界面，图标和强调色结论已由仓库根目录的最新 `design-qa.md` 替代，不作为后续版本的验收证据。

本报告覆盖本轮要求：删除不提供的功能入口、统一非绿色图标、修复帮助提示裁切/遮挡、按用户最后一张 Cherry 截图调整快捷问答。
视觉检查不代表 Cherry 全平台功能已移植，也不代表所有系统集成已通过端到端测试。

## 对照与证据

- source visual truth path：用户提供的 `C:/Users/huang/AppData/Local/Temp/codex-clipboard-cb7e13e9-9718-4b65-836e-79341ea1da59.png`，2711×1631。
- 对照源码：CherryHQ/cherry-studio `fa9b3be7ea0bc24a2ac37a43b1e195145f92e8b5`，路径见 `SOURCE_REFERENCES.md`。
- implementation screenshot path：`docs/qa/quick-ask-wide.jpg`、`docs/qa/native-quick-ask.jpg`。
- viewport：浏览器 1356×860；排除预览导航后应用区域 1350×810。参考截图按该区域等比近似缩放（长宽比差小于 0.3%），原截图系统缩放未知，不据此声称像素级一致。
- state：主要对照为浅色主题、空对话、输入框为空。桌面截图另记录输入读回状态，未发送真实模型请求。另检查设置提示、480px 问答窗口、520px 设置窗口、工具栏和演示对话。
- full-view comparison evidence：`docs/qa/cherry-comparison.jpg`。参考与当前实现已拼在同一张图中检查。
- focused region comparison evidence：`docs/qa/cherry-comparison-details.jpg`，比较顶部模型区域、输入框和居中欢迎状态。

## Findings

无待修复的 P0 / P1 / P2 视觉问题。以下差异是用户要求的功能范围与品牌调整：

- 应用头像从 Cherry 星形改为蓝紫色对话图标；不复制 Cherry 品牌。工具栏与问 AI、快捷问答标题和空状态引用同一张图片。
- 未放置侧栏历史、MCP、联网聊天工具、笔记引用、附件、语音等当前没有实现的按钮。占位文案不承诺 `/` 工具或 `@` 引用。
- 桌面窗口保留实际可用的设置、置顶、透明度、最小化和关闭控件；来源截图为 Cherry 主聊天区域，两者窗口控件不完全相同。
- 保留当前模型服务的思考强度选项，不将 Cherry 中本项目不支持的功能包装为已接入功能。

## 五项保真检查

| 表面 | 核对结果 |
| --- | --- |
| 字体与排版 | Windows 字体栈为 Microsoft YaHei UI / Microsoft YaHei / Segoe UI；正文 14px、欢迎语 16px、模型与工具控件 12px。检查了长模型名省略与完整 title 提示。未知参考截图系统缩放造成的小幅字形/抗锯齿差别记为 P3，不声称逐像素一致。 |
| 间距与布局 | 顶部助手/模型、中央欢迎、底部双层输入框布局一致；输入框圆角 20px，横向边距随宽度在 16–40px 调整。480×600 问答无水平溢出，520×800 设置无水平溢出。 |
| 颜色与令牌 | 白底、灰色细边框、低对比工具控件沿用 Cherry 源码方向。设置开关仍为 Cherry 绿色；用户要求的应用/悬浮图标改为 #6262d8，不使用绿色。 |
| 图像与图标 | Lucide 0.511.0 官方 message-square-text 图形，保留 ISC 许可；1024px 源图生成桌面 ICO、ICNS、PNG 与应用内缩略图，无截图拉伸或自绘近似图标。 |
| 文案与功能 | 删除朗读、保存笔记与对应命令。删除未具备发布产物的应用内自动升级入口，改为打开发布页面。功能边界记录在 FEATURE_SUPPORT.md。 |

## 交互与构建验证

- `npm run build` 通过；`git diff --check` 通过。
- 代码版本 `43ed7b8`，GitHub Actions run `46401388063`：Windows、macOS 的前端构建与 Rust 测试均通过，Windows 桌面预览构建成功。
- Windows 预览 ZIP 的 SHA256 已与 Actions artifact digest 核对：`3c45bcf266183b0d2c7b58f6b4d8c1f987641e23217680469e55faeec94b0a80`。
- 浏览器：选择备用模型后演示响应正确显示「备用演示模型」，说明所选供应商参数已传递；检查了输入、清空、Shift+Enter、发送、停止/结束后恢复、新对话、思考强度、工具栏问 AI 跳转。
- 工具栏测得高 36px；品牌图标与问 AI 图标的图片路径均为 `/app-icon.png`。证据：`docs/qa/toolbar-updated.jpg`。
- 设置帮助提示使用浏览器顶层 popover、固定定位及边界避让。默认宽度下提示 x=8、右边界=298；520px 窗口下模型帮助提示 x=8、右边界=280，完整处于视口内，且 `:popover-open` 为 true。证据：`docs/qa/tooltip-fixed.jpg`、`docs/qa/model-tooltip-520.jpg`。
- 结果页没有朗读/笔记按钮。证据：`docs/qa/result-updated.jpg`。
- 桌面：实际启动 `Highlight-Assistant-preview-43ed7b8/liteask.exe`，核对了正确进程路径、新图标、布局、长模型名与输入文字读回。未使用浏览器演示代替桌面截图。

## Patches Made

- 移除系统朗读、笔记状态与保存命令；不添加未实现的 Cherry 按钮。
- 创建统一 AppIcon，重新生成所有应用图标尺寸。
- 重排快捷问答，模型选择真正接入单次请求，不修改全局默认模型。
- 帮助提示提升到顶层并限制视口边界，支持键盘焦点与 Esc 关闭。
- 移除未配置完成的应用内更新 UI；修正快捷键冲突提示在保存其他设置后消失的问题。
- 增加最多 10 个自定义功能的 UI 限制；将问答最小高度提高至 300px，避免底部输入挤满窗口。

## Residual Test Gaps / P3

- 未为本轮 UI 验证发起真实 AI 请求，避免消耗用户模型额度；模型服务本身的兼容性不由静态视觉或固定演示证明。
- 系统取词、跨显示器位置、置顶失焦、记住大小、开机启动与 macOS 桌面交互没有在本轮重新执行完整矩阵测试。
- 桌面输入读回通过；后续坐标交互受到当前桌面输入/窗口状态影响，未把浏览器的清空、透明度验证表述为完整桌面验证。保留运行中的新版供用户查看。
- 旧安装版仍在后台，可能占用 Alt+Space；本轮仅停止先前由代理启动的旧预览，未结束用户安装的旧版。
- P3：参考截图的系统缩放、字体渲染和其对应 Cherry 运行版本不明，细微字形差异仍可后续调整。

## Implementation Checklist

- [x] 移除朗读和笔记入口及相关实现。
- [x] 应用、工具栏、问 AI、快捷问答共用非绿色图标。
- [x] 修复提示框边缘裁切与普通控件覆盖。
- [x] 以用户最后一张图调整快捷问答，只保留接通功能。
- [x] 构建、双平台 CI、浏览器对照与桌面显示核验。
- [x] 保存功能范围、对照截图与测试边界。

final result: passed
