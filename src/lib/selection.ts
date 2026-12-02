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
    selectionTriggerMode: "selected", selectionShortcut: "Ctrl+Shift+Space",
    followToolbar: true, rememberWindowSize: false, autoClose: true, autoPin: true,
    quickAskPinned: null, blacklist: [], blacklistPresetsRemoved: true,
    windowOpacity: 100, selectionActionOrder: DEFAULT_ACTION_ORDER, customActions: [],
    translateProviderId: "", searchUrl: "https://www.bing.com/search?q={{text}}",
    screenshotShortcut: "Alt+Z", scrollScreenshotShortcut: "Alt+C", screenshotHideWindows: true, screenshotSaveDir: "",
    screenshotAutoSave: true, screenshotRetentionDays: 0, screenshotProviderId: "",
    screenshotManualSaveDir: "", screenshotSaveChoosePath: true, screenshotToolShortcuts: {}, screenshotColorFormat: "hex", screenshotQrAutoOpen: true,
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
