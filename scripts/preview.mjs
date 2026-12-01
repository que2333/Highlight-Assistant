import { createServer } from "vite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const previewModule = `
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
let settings = {
  apiKey: "", baseUrl: "https://api.example.com/v1", model: "演示模型",
  providers: [{ id: "preview", name: "演示供应商", baseUrl: "https://api.example.com/v1", apiKey: "", model: "演示模型" }, { id: "preview-secondary", name: "备用演示供应商", baseUrl: "https://api.example.com/v1", apiKey: "", model: "备用演示模型" }],
  activeProviderId: "preview", quickAskShortcut: "Alt+Space", selectionEnabled: true,
  autoPopupOnSelect: true, translateTargetLang: "zh-CN", blacklist: [], blacklistPresetsRemoved: true,
  whitelist: [], selectionFilterMode: "blacklist", toolbarCompact: false,
  selectionActions: ["explain", "translate", "search", "copy"], launchAtLogin: false, showReasoning: false,
  translateReasoningEffort: "none", explainReasoningEffort: "low", quickAskReasoningEffort: "medium",
  selectionTriggerMode: "selected", selectionShortcut: "Ctrl+Shift+Space", followToolbar: true,
  rememberWindowSize: false, autoClose: true, autoPin: true, quickAskPinned: null, windowOpacity: 100,
  selectionActionOrder: ["explain", "translate", "summarize", "search", "copy", "quote", "polish", "ask"],
  customActions: [], translateProviderId: "", searchUrl: "https://www.bing.com/search?q={{text}}"
};
const cancelled = new Set();
const seedText = "A small tool can make a big difference in your daily workflow.";
let actionContext = new URLSearchParams(location.search).has("prepared") ? null : { action: "translate", text: seedText, targetLang: "zh-CN", reasoningEffort: "none", pinned: true };
const seed = () => {
  if (location.hash === "#/toolbar") emit("selection:update", { text: seedText, x: 0, y: 0, appId: "preview" });
};
const demoResponse = (requestId, text) => {
  let index = 0;
  const interval = setInterval(async () => {
    if (cancelled.has(requestId)) { clearInterval(interval); await emit("ai:done", { requestId, aborted: true }); return; }
    await emit("ai:chunk", { requestId, delta: text.slice(index, index + 4), reasoningDelta: "" });
    index += 4;
    if (index >= text.length) { clearInterval(interval); await emit("ai:done", { requestId, aborted: false }); }
  }, 35);
};
const mockCurrentWindow = () => mockWindows(location.hash === "#/action" ? "action-preview" : location.hash.slice(2) || "settings");
mockCurrentWindow();
mockIPC(async (command, payload = {}) => {
  switch (command) {
    case "get_platform": return "windows";
    case "get_settings": return structuredClone(settings);
    case "action_window_ready": return structuredClone(actionContext);
    case "get_startup_warning": return null;
    case "plugin:app|version": return "0.2.5";
    case "save_app_settings":
      if (payload.newSettings.quickAskShortcut === payload.newSettings.selectionShortcut) throw new Error("取词快捷键不能与快捷问答快捷键相同");
      settings = { ...structuredClone(payload.newSettings), quickAskPinned: settings.quickAskPinned };
      await emit("settings:updated", structuredClone(settings)); return structuredClone(settings);
    case "set_quick_ask_pinned": settings.quickAskPinned = payload.pinned; return;
    case "set_action_pinned": if (actionContext) actionContext.pinned = payload.pinned; return;
    case "set_shortcut_recording": case "resize_toolbar": return;
    case "cancel_ai": cancelled.add(payload.requestId); return;
    case "run_selection_ai":
      demoResponse(payload.requestId, payload.action === "translate" ? "一个小工具，能为你的日常工作带来很大的改变。\\n\\n*这是固定的界面演示结果，没有调用真实 AI。*" : "这是固定的界面演示结果。\\n\\n- 可检查排版、复制、重新生成和停止功能。\\n- 真实 AI 需要在桌面版配置模型服务。"); return payload.requestId;
    case "run_quick_ask_ai": demoResponse(payload.requestId, "当前演示模型：" + (settings.providers.find(provider => provider.id === payload.providerId)?.model ?? settings.model) + "。\\n\\n这是浏览器预览中的固定演示回答。真实模型调用、全局快捷键及系统取词请在桌面版验证。"); return payload.requestId;
    case "open_settings": case "hide_window": location.hash = "/settings"; return;
    case "open_external": window.open(payload.url, "_blank", "noopener,noreferrer"); return;
    case "toggle_quick_ask_cmd": location.hash = "/quick-ask"; return;
    case "trigger_selection_action":
      if (payload.action === "search") { window.open(settings.searchUrl.replace("{{text}}", encodeURIComponent(payload.text)), "_blank", "noopener,noreferrer"); return; }
      actionContext = { action: payload.action, text: payload.text, targetLang: "zh-CN", reasoningEffort: "low", pinned: settings.autoPin };
      if (payload.action === "ask" || payload.action === "quote") {
        location.hash = "/quick-ask";
        setTimeout(() => emit("quick-ask:seed", { text: payload.text }), 150);
      } else if (location.hash === "#/action") { await emit("action:open", structuredClone(actionContext)); }
      else { location.hash = "/action"; }
      return;
    case "plugin:clipboard-manager|write_text": return navigator.clipboard.writeText(payload.text);
    default: throw new Error("此功能需要桌面版；浏览器预览未调用系统接口或模型服务。");
  }
}, { shouldMockEvents: true });
const notice = document.createElement("nav");
notice.style.cssText = "min-height:44px;box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 20px;background:#f0fdf4;color:#166534;border-bottom:1px solid #bbf7d0;font:12px system-ui";
const description = document.createElement("span");
description.textContent = "界面预览 · AI 为固定演示，设置仅本页暂存；系统功能需桌面版";
notice.append(description);
const navigation = document.createElement("span"); navigation.style.cssText = "display:flex;gap:14px;white-space:nowrap";
for (const [route, label] of [["settings", "设置"], ["action", "结果窗口"], ["quick-ask", "快捷问答"], ["toolbar", "工具栏"]]) {
  const link = document.createElement("a"); link.href = "#/" + route; link.textContent = label;
  link.style.cssText = "color:inherit;text-decoration:underline"; navigation.append(link);
}
notice.append(navigation); document.body.prepend(notice);
const fit = () => {
  mockCurrentWindow();
  const target = document.getElementById("root"); target.style.height = "calc(100% - " + notice.getBoundingClientRect().height + "px)";
  const floating = location.hash !== "#/settings" && location.hash !== "";
  const expanded = new URLSearchParams(location.search).get("layout") === "full";
  target.style.maxWidth = floating && !expanded && location.hash !== "#/toolbar" ? (location.hash === "#/action" ? "440px" : "640px") : "";
  target.style.maxHeight = floating && !expanded && location.hash !== "#/toolbar" ? (location.hash === "#/action" ? "380px" : "500px") : "";
  target.style.margin = floating && !expanded ? "24px auto" : "0";
  document.body.style.background = floating ? "var(--surface-subtle)" : "var(--surface)";
};
window.addEventListener("hashchange", () => { fit(); setTimeout(seed, 180); });
window.addEventListener("resize", fit);
await import("/src/main.tsx"); fit(); setTimeout(seed, 250);
`;

const server = await createServer({
  root,
  plugins: [{
    name: "browser-preview-only",
    transformIndexHtml: { order: "pre", handler: (html) => html.replace(/src="\/src\/main\.tsx(?:\?[^\"]*)?"/g, 'src="/__preview.js"') },
    resolveId: (source) => source === "/__preview.js" ? "\0preview" : undefined,
    load: (id) => id === "\0preview" ? previewModule : undefined,
  }],
  server: { host: "127.0.0.1", port: Number(process.env.PORT || 1420), strictPort: true },
});
await server.listen();
server.printUrls();
