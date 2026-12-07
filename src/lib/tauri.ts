import { invoke } from "@tauri-apps/api/core";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";

export type QuickAssistantAction = "ask" | "translate" | "summarize" | "explain";

export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "max" | "default";

export const REASONING_EFFORT_OPTIONS: { value: ReasoningEffort; label: string; short: string }[] = [
  { value: "default", label: "默认", short: "默认" },
  { value: "none", label: "关闭", short: "关闭" },
  { value: "minimal", label: "轻度", short: "轻度" },
  { value: "low", label: "低", short: "低" },
  { value: "medium", label: "中", short: "中" },
  { value: "high", label: "高", short: "高" },
  { value: "max", label: "最大", short: "最大" },
];

export interface ProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  isBuiltin?: boolean;
}

export interface CustomAction {
  id: string;
  name: string;
  icon: string;
  prompt: string;
  providerId: string;
}

export interface AppSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  providers: ProviderConfig[];
  activeProviderId: string;
  quickAskShortcut: string;
  quickAskEnabled: boolean;
  quickAskTrayClick: boolean;
  quickAskReadClipboard: boolean;
  quickAskProviderId: string;
  quickAskTargetLang: string | null;
  selectionEnabled: boolean;
  autoPopupOnSelect: boolean;
  translateTargetLang: string;
  blacklist: string[];
  blacklistPresetsRemoved: boolean;
  whitelist: string[];
  selectionFilterMode: "off" | "whitelist" | "blacklist";
  toolbarCompact: boolean;
  selectionActions: string[];
  launchAtLogin: boolean;
  showReasoning: boolean;
  translateReasoningEffort: ReasoningEffort;
  explainReasoningEffort: ReasoningEffort;
  quickAskReasoningEffort: ReasoningEffort;
  selectionTriggerMode: "selected" | "ctrlkey" | "shortcut";
  selectionShortcut: string;
  followToolbar: boolean;
  rememberWindowSize: boolean;
  actionWindowSize: [number, number] | null;
  autoClose: boolean;
  autoPin: boolean;
  quickAskPinned: boolean | null;
  windowOpacity: number;
  selectionActionOrder: string[];
  customActions: CustomAction[];
  translateProviderId: string;
  searchUrl: string;
  screenshotShortcut: string;
  scrollScreenshotShortcut: string;
  screenshotHideWindows: boolean;
  screenshotSaveDir: string;
  screenshotAutoSave: boolean;
  screenshotRetentionDays: number;
  screenshotProviderId: string;
  screenshotManualSaveDir: string;
  screenshotSaveChoosePath: boolean;
  screenshotToolShortcuts: Record<string, string>;
  screenshotColorFormat: "hex" | "rgb";
  screenshotQrAutoOpen: boolean;
}

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenshotSession {
  id: number;
  width: number;
  height: number;
  monitors: ScreenRect[];
  windows: ScreenRect[];
  initial?: ScreenRect | null;
  scaleFactor?: number | null;
  cursor?: [number, number] | null;
}

export type ScreenshotAction = "copy" | "save" | "pin" | "explain" | "translate";

export interface ScreenshotQrCode extends ScreenRect { content: string }
export interface ScreenshotLibraryItem { path: string; created: number }

/** Long-screenshot overlay session; all rects are overlay physical pixels. */
export interface CaptureSession {
  id: number;
  width: number;
  height: number;
  monitors: ScreenRect[];
  windows: ScreenRect[];
  initial: ScreenRect | null;
}

export interface WrapModel {
  id: string;
  name: string;
  kind: "pc" | "mobile";
  width: number;
  height: number;
  screen: [number, number, number, number];
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface SelectionPayload {
  text: string;
  x: number;
  y: number;
  appId: string;
}

export interface ActionOpenPayload {
  action: string;
  text: string;
  targetLang: string;
  reasoningEffort: ReasoningEffort;
  pinned: boolean;
  hasImage?: boolean;
  image?: string | null;
}

export interface AiChunkPayload {
  requestId: string;
  delta: string;
  reasoningDelta: string;
}

export interface AiDonePayload {
  requestId: string;
  aborted: boolean;
}

export interface AiErrorPayload {
  requestId: string;
  error: string;
}

export interface UpdateInfo {
  currentVersion: string;
  release: {
    version: string;
    name: string;
    notes: string;
    publishedAt: string | null;
    pageUrl: string;
    status: "updateAvailable" | "upToDate" | "ahead";
    download: { name: string; url: string; size: number; sha256: string | null } | null;
  } | null;
}

export function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const api = {
  lazyWindowReady: () => invoke<void>("lazy_window_ready"),
  trayMenuAction: (action: "ask" | "screenshot" | "images" | "settings" | "quit") => invoke<void>("tray_menu_action", { action }),
  finishSettingsClose: () => invoke<void>("finish_settings_close"),
  getPlatform: () => invoke<string>("get_platform"),
  checkForUpdates: () => invoke<UpdateInfo>("check_for_updates"),
  installUpdate: (url: string, sha256: string, size: number) => invoke<void>("install_update", { url, sha256, size }),
  getSettings: () => invoke<AppSettings>("get_settings"),
  actionWindowReady: () => invoke<ActionOpenPayload | null>("action_window_ready"),
  getActionImage: () => invoke<string>("get_action_image"),
  actionWindowPresented: () => invoke<void>("action_window_presented"),
  prepareSelectionAction: (action: string) => invoke<void>("prepare_selection_action", { action }),
  getStartupWarning: () => invoke<string | null>("get_startup_warning"),
  saveSettings: (newSettings: AppSettings) =>
    invoke<AppSettings>("save_app_settings", { newSettings }),
  setShortcutRecording: (recording: boolean) =>
    invoke<void>("set_shortcut_recording", { recording }),
  updateQuickAskShortcut: (shortcut: string) =>
    invoke<AppSettings>("update_quick_ask_shortcut", { shortcut }),
  setSelectionEnabled: (enabled: boolean) =>
    invoke<AppSettings>("set_selection_enabled", { enabled }),
  fetchAvailableModels: (baseUrl: string, apiKey: string) =>
    invoke<string[]>("fetch_available_models", { baseUrl, apiKey }),
  importOpencodeKey: () => invoke<string>("import_opencode_key"),
  testAiConnection: (settings: AppSettings) =>
    invoke<string>("test_ai_connection", { settings }),
  checkAccessibility: (prompt: boolean) =>
    invoke<boolean>("check_accessibility", { prompt }),
  openAccessibilitySettings: () => invoke<void>("open_accessibility_settings"),
  resetAccessibilityPermission: () => invoke<void>("reset_accessibility_permission"),
  setActionPinned: (pinned: boolean) => invoke<void>("set_action_pinned", { pinned }),
  setQuickAskPinned: (pinned: boolean) => invoke<void>("set_quick_ask_pinned", { pinned }),
  hideWindow: (label: string) => invoke<void>("hide_window", { label }),
  minimizeWindow: (label: string) => invoke<void>("minimize_window", { label }),
  resizeToolbar: (width: number, height: number) => invoke<void>("resize_toolbar", { width, height }),
  openSettings: (quickAssistant?: boolean) => invoke<void>("open_settings", { quickAssistant }),
  openExternal: (url: string) => invoke<void>("open_external", { url }),
  toggleQuickAsk: () => invoke<void>("toggle_quick_ask_cmd"),
  triggerSelectionAction: (action: string, text: string) =>
    invoke<void>("trigger_selection_action", { action, text }),
  runSelectionAi: (
    requestId: string,
    action: string,
    text: string,
    targetLang: string,
    reasoningEffort: ReasoningEffort,
    followUps: ChatMessage[],
  ) =>
    invoke<string>("run_selection_ai", {
      requestId,
      action,
      text,
      targetLang,
      reasoningEffort,
      followUps,
    }),
  runQuickAskAi: (
    requestId: string,
    messages: ChatMessage[],
    reasoningEffort: ReasoningEffort,
    providerId?: string,
    action?: QuickAssistantAction,
    targetLang?: string,
  ) => invoke<string>("run_quick_ask_ai", { requestId, messages, reasoningEffort, providerId, action, targetLang }),
  readClipboardText: readText,
  cancelAi: (requestId: string) => invoke<void>("cancel_ai", { requestId }),
  getScreenshotSession: () => invoke<ScreenshotSession | null>("get_screenshot_session"),
  getScreenshotImage: (id: number) => invoke<ArrayBuffer>("get_screenshot_image", { id }),
  screenshotReady: (id: number) => invoke<void>("screenshot_ready", { id }),
  cancelScreenshot: (id: number) => invoke<void>("cancel_screenshot", { id }),
  detectScreenshotQr: (id: number, rect: ScreenRect) => invoke<ScreenshotQrCode[]>("detect_screenshot_qr", { id, rect }),
  openQrResult: (codes: ScreenshotQrCode[]) => invoke<void>("open_qr_result", { codes }),
  getQrResult: () => invoke<ScreenshotQrCode[]>("get_qr_result"),
  startScreenshot: (kind: "screenshot" | "scroll" | "wrap") => invoke<void>("start_screenshot", { kind }),
  openScreenshotLibrary: () => invoke<void>("open_screenshot_library"),
  listScreenshotLibrary: () => invoke<ScreenshotLibraryItem[]>("list_screenshot_library"),
  getScreenshotThumbnail: (path: string, full = false) => invoke<string>("get_screenshot_thumbnail", { path, full }),
  deleteScreenshotLibraryItem: (path: string) => invoke<void>("delete_screenshot_library_item", { path }),
  clearScreenshotLibrary: () => invoke<void>("clear_screenshot_library"),
  openLibraryImage: (path: string, action: "pin" | "edit" | "copy" | "save", rotation = 0, flipX = false, flipY = false) => invoke<void>("open_library_image", { path, action, rotation, flipX, flipY }),
  finishScreenshot: (id: number, action: ScreenshotAction, rect: ScreenRect, pixels: Uint8Array, original = false, renderMs = 0) =>
    invoke<string | null>("finish_screenshot", pixels, {
      headers: {
        "x-screenshot-session": String(id),
        "x-screenshot-action": action,
        "x-screenshot-width": String(rect.width),
        "x-screenshot-height": String(rect.height),
        "x-screenshot-left": String(rect.x),
        "x-screenshot-top": String(rect.y),
        "x-screenshot-original": String(original),
        "x-screenshot-render-ms": String(Math.round(renderMs)),
      },
    }),
  getPinInfo: () => invoke<{ width: number; height: number }>("get_pin_info"),
  getPinImage: () => invoke<ArrayBuffer>("get_pin_image"),
  pinReady: () => invoke<void>("pin_ready"),
  editPin: () => invoke<void>("edit_pin"),
  copyPin: () => invoke<void>("copy_pin"),
  savePin: () => invoke<string>("save_pin"),
  getScreenshotDefaultDir: () => invoke<string>("get_screenshot_default_dir"),
  openScreenshotFolder: (manual = false) => invoke<void>("open_screenshot_folder", { manual }),
  setTranslateTarget: (language: string, quickAsk?: boolean) => invoke<void>("set_translate_target", { language, quickAsk }),
  chooseScreenshotFolder: (manual = false) => invoke<string | null>("choose_screenshot_folder", { manual }),
  screenshotHandoff: (id: number, target: "scroll" | "wrap", rect: ScreenRect | null) =>
    invoke<void>("screenshot_handoff", { id, target, rect }),
  getCaptureSession: () => invoke<CaptureSession | null>("get_capture_session"),
  captureReady: (id: number) => invoke<void>("capture_ready", { id }),
  cancelCapture: (id: number) => invoke<void>("cancel_capture", { id }),
  setCapturePassthrough: (id: number, passthrough: boolean, regions: ScreenRect[]) =>
    invoke<void>("set_capture_passthrough", { id, passthrough, regions }),
  startScrollCapture: (id: number, rect: ScreenRect) => invoke<void>("start_scroll_capture", { id, rect }),
  setScrollPaused: (id: number, paused: boolean) => invoke<void>("set_scroll_paused", { id, paused }),
  getScrollPreview: (id: number, maxWidth: number, maxHeight: number) =>
    invoke<ArrayBuffer>("get_scroll_preview", { id, maxWidth, maxHeight }),
  finishScrollCapture: (id: number, action: "copy" | "save", rect: ScreenRect) =>
    invoke<string | null>("finish_scroll_capture", { id, action, rect }),
  listWrapModels: () => invoke<WrapModel[]>("list_wrap_models"),
  getWrapFrame: (id: string) => invoke<ArrayBuffer>("get_wrap_frame", { id }),
  wrapChooserReady: () => invoke<void>("wrap_chooser_ready"),
  wrapFullscreen: (id: string) => invoke<string>("wrap_fullscreen", { id }),
  openMobileWrap: (id: string) => invoke<void>("open_mobile_wrap", { id }),
  getMobileWrapInfo: () => invoke<WrapModel>("get_mobile_wrap_info"),
  mobileWrapReady: () => invoke<void>("mobile_wrap_ready"),
  resizeMobileWrap: (height: number) => invoke<void>("resize_mobile_wrap", { height }),
  captureMobileWrap: (action: "copy" | "save") => invoke<string | null>("capture_mobile_wrap", { action }),
  copyText: async (text: string) => {
    try {
      await writeText(text);
    } catch {
      await navigator.clipboard.writeText(text);
    }
  },
};
