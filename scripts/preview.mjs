import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const wrapSource = await readFile(new URL("../src-tauri/src/wrap.rs", import.meta.url), "utf8");
const wrapModels = [...wrapSource.matchAll(/Model \{ id: "([^"]+)", name: ("(?:\\.|[^"\\])*"), kind: Kind::(Pc|Mobile)/g)]
  .map(([, id, name, kind]) => ({ id, name: JSON.parse(name), kind: kind.toLowerCase() }));
const previewModule = `
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
let settings = {
  apiKey: "", baseUrl: "https://api.example.com/v1", model: "演示模型",
  providers: [{ id: "preview", name: "演示供应商", baseUrl: "https://api.example.com/v1", apiKey: "", model: "演示模型" }, { id: "preview-secondary", name: "备用演示供应商", baseUrl: "https://api.example.com/v1", apiKey: "", model: "备用演示模型" }],
  activeProviderId: "preview", quickAskShortcut: "Alt+P", selectionEnabled: true,
  quickAskEnabled: true, quickAskTrayClick: true, quickAskReadClipboard: false, quickAskProviderId: "", quickAskTargetLang: null,
  autoPopupOnSelect: true, translateTargetLang: "zh-CN", blacklist: [], blacklistPresetsRemoved: true,
  whitelist: [], selectionFilterMode: "blacklist", toolbarCompact: true,
  selectionActions: ["explain", "translate", "ask", "copy"], launchAtLogin: true, showReasoning: true,
  translateReasoningEffort: "none", explainReasoningEffort: "none", quickAskReasoningEffort: "minimal",
  selectionTriggerMode: "selected", selectionShortcut: "Ctrl+Shift+Space", followToolbar: true,
  rememberWindowSize: true, actionWindowSize: [658.8571428571429, 505.14285714285717], autoClose: true, autoPin: true, quickAskPinned: false, windowOpacity: 100,
  selectionActionOrder: ["explain", "translate", "ask", "copy", "search", "summarize", "quote", "polish"],
  customActions: [], translateProviderId: "", searchUrl: "https://www.bing.com/search?q={{text}}",
  screenshotShortcut: "Alt+Z", scrollScreenshotShortcut: "Alt+C", screenshotHideWindows: false, screenshotSaveDir: "",
  screenshotAutoSave: true, screenshotRetentionDays: 7, screenshotProviderId: "", screenshotManualSaveDir: "",
  screenshotSaveChoosePath: true, screenshotToolShortcuts: { explain: "Space" }, screenshotColorFormat: "hex", screenshotQrAutoOpen: true
};
const cancelled = new Set();
let openQuickAssistantSettings = false;
const backslash = String.fromCharCode(92);
const defaultShotDir = ["C:", "Users", "演示", "Pictures", "划词助手"].join(backslash);
const savedShotPath = () => (settings.screenshotSaveDir || defaultShotDir) + backslash + "划词助手_20261201_120000.png";
let backdrop;
const loadBackdrop = () => backdrop ??= new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.src = "/docs/qa/baseline/settings.jpg";
});
const renderBackdrop = async (width, height) => {
  const image = await loadBackdrop();
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#f5f5f5"; context.fillRect(0, 0, width, height);
  const scale = Math.max(width / image.width, height / image.height);
  context.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2, image.width * scale, image.height * scale);
  return context.getImageData(0, 0, width, height).data.buffer;
};
let shotId = 0;
let shot = null;
const ensureShot = () => {
  if (shot) return shot;
  const width = Math.round(innerWidth * devicePixelRatio), height = Math.round(innerHeight * devicePixelRatio);
  const windowPreview = new URLSearchParams(location.search).get("screenshotPreview") === "window";
  shot = { id: ++shotId, width, height, monitors: [{ x: 0, y: 0, width, height }], windows: windowPreview ? [{ x: Math.round(width * .15), y: Math.round(height * .2), width: Math.round(width * .65), height: Math.round(height * .6) }] : [], cursor: windowPreview ? [Math.round(width * .5), Math.round(height * .5)] : null };
  return shot;
};
let pin = null;
let pinSize = null;
const ensurePin = async () => {
  if (!pin) {
    const width = Math.round(520 * devicePixelRatio), height = Math.round(320 * devicePixelRatio);
    pin = { width, height, rgba: await renderBackdrop(width, height) };
  }
  pinSize ??= { width: pin.width / devicePixelRatio, height: pin.height / devicePixelRatio };
  return pin;
};
const finishShot = async (pixels, headers) => {
  const action = headers["x-screenshot-action"];
  const width = Number(headers["x-screenshot-width"]), height = Number(headers["x-screenshot-height"]);
  if (!shot || String(shot.id) !== headers["x-screenshot-session"]) throw new Error("截图已结束");
  if (headers["x-screenshot-original"] === "true") {
    const source = new Uint8Array(await renderBackdrop(shot.width, shot.height));
    const left = Number(headers["x-screenshot-left"]), top = Number(headers["x-screenshot-top"]);
    pixels = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row++) {
      const offset = ((top + row) * shot.width + left) * 4;
      pixels.set(source.subarray(offset, offset + width * 4), row * width * 4);
    }
  }
  if (pixels.length !== width * height * 4) throw new Error("截图数据与选区大小不一致");
  shot = null;
  if (action === "pin") { pin = { width, height, rgba: pixels.slice().buffer }; pinSize = null; location.hash = "/pin"; return null; }
  if (action === "save") return savedShotPath();
  if (action === "explain" || action === "translate") {
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    actionContext = { action, text: "截图", image: canvas.toDataURL("image/png"), targetLang: settings.translateTargetLang, reasoningEffort: "none", pinned: false };
    location.hash = "/action"; return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  } catch (error) { console.warn("浏览器预览无法写入图片剪贴板", error); }
  return null;
};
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
const mockCurrentWindow = () => mockWindows(location.hash === "#/action" ? "action-preview" : location.hash === "#/pin" ? "pin-preview" : location.hash.slice(2) || "settings");
mockCurrentWindow();
mockIPC(async (command, payload = {}) => {
  switch (command) {
    case "get_platform": return "windows";
    case "get_settings": return structuredClone(settings);
    case "action_window_ready": return structuredClone(actionContext);
    case "get_action_image": return actionContext?.image ?? null;
    case "lazy_window_ready":
      if (location.hash === "#/tray-menu") await emit("tray-menu:open");
      if (location.hash === "#/quick-ask") await emit("quick-ask:focus", { readClipboard: settings.quickAskReadClipboard });
      if (location.hash === "#/settings" && openQuickAssistantSettings) {
        openQuickAssistantSettings = false;
        await emit("settings:quick-assistant");
      }
      return;
    case "action_window_presented": return;
    case "tray_menu_action": {
      const routes = { ask: settings.quickAskEnabled ? "/quick-ask" : "/settings", screenshot: "/screenshot", images: "/screenshots", settings: "/settings" };
      if (routes[payload.action]) location.hash = routes[payload.action];
      else if (payload.action === "quit") document.getElementById("root").hidden = true;
      return;
    }
    case "get_startup_warning": return null;
    case "check_for_updates": {
      const mode = new URLSearchParams(location.search).get("updatePreview") ?? "new";
      if (mode === "error") throw new Error("暂时无法连接 GitHub，请检查网络后重试，或前往发布页面下载。");
      if (mode === "empty") return { currentVersion: ${JSON.stringify(version)}, release: null };
      const latest = mode === "new" ? "0.5.1" : ${JSON.stringify(version)};
      return { currentVersion: ${JSON.stringify(version)}, release: { version: latest, name: "划词助手 v" + latest, notes: "新增版本检查、更新说明和安装包下载入口。\\n\\n此内容为界面演示，未访问真实发布服务。", publishedAt: "2026-12-02T08:00:00Z", pageUrl: "https://github.com/que2333/Highlight-Assistant/releases", status: mode === "new" ? "updateAvailable" : "upToDate", download: mode === "no-installer" ? null : { name: "Highlight-Assistant_" + latest + "_x64-setup.exe", url: "https://github.com/que2333/Highlight-Assistant/releases", size: 5600000, sha256: "a".repeat(64) } } };
    }
    case "plugin:app|version": return ${JSON.stringify(version)};
    case "save_app_settings": {
      const next = payload.newSettings;
      const bindings = [...(next.quickAskEnabled ? [["快捷助手", next.quickAskShortcut]] : []), ...(next.selectionEnabled && next.selectionTriggerMode === "shortcut" ? [["取词", next.selectionShortcut]] : []), ["截图", next.screenshotShortcut], ["长截图", next.scrollScreenshotShortcut]];
      const used = new Map();
      for (const [label, key] of bindings) {
        if (!key) continue;
        const normalized = key.trim().toLowerCase();
        if (used.has(normalized)) throw new Error(label + "快捷键与" + used.get(normalized) + "快捷键相同，请换一个组合键。");
        used.set(normalized, label);
      }
      if (new URLSearchParams(location.search).get("shortcutConflict") === "1" && next.screenshotShortcut !== settings.screenshotShortcut && next.screenshotShortcut === "Ctrl+Alt+F8") throw new Error("无法使用「Ctrl+Alt+F8」作为截图快捷键，可能已被其他应用占用或被系统保留。请换一个组合键。");
      if (payload.newSettings.screenshotSaveDir && !/^([a-zA-Z]:|[/]|[\\\\]{2})/.test(payload.newSettings.screenshotSaveDir)) throw new Error("截图保存位置必须是完整的文件夹路径");
      settings = { ...structuredClone(payload.newSettings), quickAskPinned: settings.quickAskPinned, quickAskTargetLang: settings.quickAskTargetLang };
      await emit("settings:updated", structuredClone(settings)); return structuredClone(settings);
    }
    case "set_quick_ask_pinned": settings.quickAskPinned = payload.pinned; return;
    case "set_action_pinned": if (actionContext) actionContext.pinned = payload.pinned; return;
    case "set_shortcut_recording": case "resize_toolbar": return;
    case "cancel_ai": cancelled.add(payload.requestId); return;
    case "run_selection_ai":
      demoResponse(payload.requestId, payload.action === "translate" ? "一个小工具，能为你的日常工作带来很大的改变。\\n\\n*这是固定的界面演示结果，没有调用真实 AI。*" : "这是固定的界面演示结果。\\n\\n- 可检查排版、复制、重新生成和停止功能。\\n- 真实 AI 需要在桌面版配置模型服务。"); return payload.requestId;
    case "run_quick_ask_ai": {
      const providerId = payload.providerId || (payload.action === "translate" && settings.translateProviderId) || settings.quickAskProviderId || settings.activeProviderId;
      const action = { ask: "回答", translate: "翻译（" + payload.targetLang + "）", summarize: "总结", explain: "解释" }[payload.action];
      const model = settings.providers.find(provider => provider.id === providerId)?.model ?? settings.model;
      demoResponse(payload.requestId, "演示" + action + " · " + model + "\\n\\n这是浏览器预览中的固定演示回答。");
      return payload.requestId;
    }
    case "open_settings":
      openQuickAssistantSettings = !!payload.quickAssistant;
      location.hash = "/settings";
      return;
    case "hide_window": location.hash = "/settings"; return;
    case "open_external": window.open(payload.url, "_blank", "noopener,noreferrer"); return;
    case "toggle_quick_ask_cmd": if (settings.quickAskEnabled) location.hash = "/quick-ask"; return;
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
    case "plugin:clipboard-manager|read_text": return navigator.clipboard.readText();
    case "get_screenshot_session": return location.hash === "#/screenshot" ? structuredClone(ensureShot()) : null;
    case "get_screenshot_image": if (!shot || shot.id !== payload.id) throw new Error("截图已结束"); return renderBackdrop(shot.width, shot.height);
    case "screenshot_ready": return;
    case "detect_screenshot_qr": return [];
    case "get_qr_result": return [{ content: "这是预览用的二维码文本", x: 0, y: 0, width: 100, height: 100 }];
    case "open_qr_result": location.hash = "/qrcode"; return;
    case "start_screenshot":
      if (payload.kind === "wrap") { location.hash = "/chooseWrap"; return; }
      if (payload.kind !== "screenshot") throw new Error("长截图需在桌面版验证");
      shot = null; location.hash = "/screenshot"; return;
    case "list_wrap_models": return ${JSON.stringify(wrapModels)};
    case "wrap_chooser_ready": return;
    case "open_mobile_wrap": throw new Error("拖动设备外壳截图需在桌面版操作。");
    case "wrap_fullscreen": throw new Error("带壳全屏截图需在桌面版操作。");
    case "open_screenshot_library": location.hash = "/screenshots"; return;
    case "list_screenshot_library": return new URLSearchParams(location.search).has("libraryPreview") ? [0, 1, 2].map(index => ({ path: "preview-image-" + index, created: Math.floor(Date.now() / 1000) - index * 86400, width: 880, height: 800 })) : [];
    case "get_screenshot_thumbnail": return "/docs/qa/baseline/settings.jpg";
    case "open_library_image": {
      if (new URLSearchParams(location.search).get("copyPreview") === "error" && payload.action === "copy") throw new Error("复制图片失败，请重试");
      if (payload.action === "edit") location.hash = "/screenshot";
      if (payload.action === "pin") location.hash = "/pin";
      return;
    }
    case "clear_screenshot_library": return;
    case "choose_screenshot_folder": return defaultShotDir;
    case "set_translate_target":
      settings[payload.quickAsk ? "quickAskTargetLang" : "translateTargetLang"] = payload.language;
      await emit("settings:updated", structuredClone(settings));
      return;
    case "edit_pin": location.hash = "/screenshot"; return;
    case "cancel_screenshot": if (shot && shot.id === payload.id) shot = null; return;
    case "get_pin_info": { const value = await ensurePin(); fit(); return { width: value.width, height: value.height }; }
    case "get_pin_image": return (await ensurePin()).rgba.slice(0);
    case "pin_ready": case "copy_pin": return;
    case "save_pin": return savedShotPath();
    case "get_screenshot_default_dir": return defaultShotDir;
    case "open_screenshot_folder": return;
    case "plugin:window|start_dragging": case "plugin:window|minimize": return;
    case "plugin:window|is_maximized": return false;
    case "plugin:window|toggle_maximize": return;
    case "plugin:window|set_size": if (location.hash === "#/pin") { const size = payload.value.size; pinSize = { width: size.width / devicePixelRatio, height: size.height / devicePixelRatio }; fit(); } return;
    case "plugin:window|close": if (location.hash === "#/pin") { pin = null; pinSize = null; location.hash = "/screenshot"; } return;
    default: throw new Error("此功能需要桌面版；浏览器预览未调用系统接口或模型服务。");
  }
}, { shouldMockEvents: true });
const mockedInvoke = window.__TAURI_INTERNALS__.invoke;
window.__TAURI_INTERNALS__.invoke = (command, payload, options) => command === "finish_screenshot" ? finishShot(payload, options?.headers ?? {}) : mockedInvoke(command, payload, options);
const notice = document.createElement("nav");
notice.style.cssText = "position:relative;z-index:1000;min-height:44px;box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 20px;background:#f0fdf4;color:#166534;border-bottom:1px solid #bbf7d0;font:12px system-ui";
const description = document.createElement("span");
description.textContent = "界面预览 · AI 为固定演示，设置仅本页暂存；系统功能需桌面版";
notice.append(description);
const navigation = document.createElement("span"); navigation.style.cssText = "display:flex;gap:10px;white-space:nowrap;flex-wrap:wrap";
for (const [route, label] of [["settings", "设置"], ["action", "结果窗口"], ["quick-ask", "快捷助手"], ["toolbar", "工具栏"], ["screenshot", "截图"], ["screenshots", "我的图片"], ["chooseWrap", "设备外壳"], ["tray-menu", "托盘菜单"], ["pin", "贴图"]]) {
  const link = document.createElement("a"); link.href = "#/" + route; link.textContent = label;
  if (route === "screenshot") link.addEventListener("click", (event) => {
    if (location.hash !== "#/screenshot") return;
    event.preventDefault();
    if (!shot) emit("screenshot:start", structuredClone(ensureShot()));
  });
  link.style.cssText = "color:inherit;text-decoration:underline"; navigation.append(link);
}
notice.append(navigation); document.body.prepend(notice);
const previewStyle = document.createElement("style");
previewStyle.textContent = ".wrap-body .wrap-chooser { position: relative; height: 100%; }";
document.head.append(previewStyle);
const fit = () => {
  mockCurrentWindow();
  const target = document.getElementById("root"); target.style.width = ""; target.style.height = "calc(100% - " + notice.getBoundingClientRect().height + "px)";
  const floating = location.hash !== "#/settings" && location.hash !== "";
  const expanded = new URLSearchParams(location.search).get("layout") === "full";
  const sized = floating && !expanded && location.hash !== "#/toolbar" && location.hash !== "#/screenshot";
  const pinned = location.hash === "#/pin" && pinSize;
  target.style.maxWidth = sized ? (pinned ? pinSize.width + "px" : location.hash === "#/action" ? "440px" : "640px") : "";
  target.style.maxHeight = sized ? (pinned ? pinSize.height + "px" : location.hash === "#/action" ? "380px" : "500px") : "";
  target.style.margin = floating && !expanded && location.hash !== "#/screenshot" ? "24px auto" : "0";
  target.style.boxShadow = location.hash === "#/pin" ? "0 4px 16px rgb(0 0 0 / 0.18)" : "";
  target.style.transform = location.hash === "#/pin" ? "translateZ(0)" : "";
  document.body.style.background = floating ? "var(--surface-subtle)" : "var(--surface)";
  if (location.hash === "#/tray-menu") { target.style.width = "208px"; target.style.height = "220px"; target.style.margin = "24px auto"; document.body.style.background = "var(--surface-subtle)"; }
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
