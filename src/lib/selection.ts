import {
  Bot, ClipboardCopy, FileQuestion, Languages, ListCollapse, MessageSquare,
  Quote, Search, WandSparkles, Sparkles, BookOpen, Code, PenLine, ScanText,
} from "lucide-react";
import type { ComponentType } from "react";
import { AskAiIcon } from "../components/AskAiIcon";
import type { AppSettings, CustomAction } from "./tauri";

export interface SelectionAction {
  id: string;
  name: string;
  icon: ComponentType<{ size?: number; className?: string }>;
}

export const ACTION_ICONS: Record<string, SelectionAction["icon"]> = {
  "sparkles": Sparkles, "file-question": FileQuestion, "languages": Languages,
  "list-collapse": ListCollapse, "search": Search, "clipboard-copy": ClipboardCopy,
  "quote": Quote, "wand-sparkles": WandSparkles, "bot": Bot,
  "book-open": BookOpen, "code": Code, "pen-line": PenLine, "message-square": MessageSquare, "scan-text": ScanText,
};

export const BUILTIN_ACTIONS: SelectionAction[] = [
  { id: "explain", name: "解释", icon: FileQuestion },
  { id: "translate", name: "翻译", icon: Languages },
  { id: "summarize", name: "总结", icon: ScanText },
  { id: "search", name: "搜索", icon: Search },
  { id: "copy", name: "复制", icon: ClipboardCopy },
  { id: "quote", name: "引用", icon: Quote },
  { id: "polish", name: "优化", icon: WandSparkles },
  { id: "ask", name: "问 AI", icon: AskAiIcon },
];

export const DEFAULT_ACTION_ORDER = BUILTIN_ACTIONS.map((action) => action.id);

export function normalizeSettings(settings: Partial<AppSettings>): AppSettings {
  return {
    quickAskShortcut: "Alt+P", selectionTriggerMode: "selected", selectionShortcut: "Ctrl+Shift+Space",
    quickAskEnabled: true, quickAskTrayClick: true, quickAskReadClipboard: false, quickAskProviderId: "", quickAskTargetLang: null,
    followToolbar: true, rememberWindowSize: true, actionWindowSize: [658.8571428571429, 505.14285714285717], autoClose: true, autoPin: true,
    quickAskPinned: false, blacklist: [], blacklistPresetsRemoved: true,
    toolbarCompact: true, selectionActions: ["explain", "translate", "ask", "copy"], launchAtLogin: true, showReasoning: true,
    translateReasoningEffort: "none", explainReasoningEffort: "none", quickAskReasoningEffort: "minimal",
    windowOpacity: 100, selectionActionOrder: ["explain", "translate", "ask", "copy", "search", "summarize", "quote", "polish"], customActions: [],
    translateProviderId: "", searchUrl: "https://www.bing.com/search?q={{text}}",
    screenshotShortcut: "Alt+Z", scrollScreenshotShortcut: "Alt+C", screenshotHideWindows: false, screenshotSaveDir: "",
    screenshotAutoSave: true, screenshotRetentionDays: 7, screenshotProviderId: "",
    screenshotManualSaveDir: "", screenshotSaveChoosePath: true, screenshotToolShortcuts: { explain: "Space" }, screenshotColorFormat: "hex", screenshotQrAutoOpen: true,
    ...settings,
  } as AppSettings;
}

export function getActions(settings: AppSettings): SelectionAction[] {
  const customActions = (settings.customActions ?? []).map((action: CustomAction) => ({
    id: action.id, name: action.name, icon: ACTION_ICONS[action.icon] ?? Sparkles,
  }));
  const actions = [...BUILTIN_ACTIONS, ...customActions];
  const order = [...new Set([...(settings.selectionActionOrder ?? []), ...actions.map((action) => action.id)])];
  return order.flatMap((id) => {
    const action = actions.find((item) => item.id === id);
    return action ? [action] : [];
  });
}
