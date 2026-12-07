import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type AppSettings, type SelectionPayload } from "../lib/tauri";
import { getActions, normalizeSettings } from "../lib/selection";
import { SelectionToolbar } from "../components/SelectionToolbar";

export function ToolbarWindow() {
  const [selectedText, setSelectedText] = useState("");
  const [copied, setCopied] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const listenersReady = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    void api.getSettings().then((value) => setSettings(normalizeSettings(value)));
    void api.getPlatform().then((value) => { document.body.dataset.platform = value; });
    const listeners = [
      listen<SelectionPayload>("selection:update", (event) => { setSelectedText(event.payload.text); setCopied(false); setError(""); }),
      listen<AppSettings>("settings:updated", (event) => setSettings(normalizeSettings(event.payload))),
    ];
    listenersReady.current = Promise.all(listeners);
    return () => listeners.forEach((listener) => void listener.then((unlisten) => unlisten()));
  }, []);
  useEffect(() => {
    if (!root.current || !settings) return;
    const resize = () => {
      const bounds = root.current?.firstElementChild?.getBoundingClientRect();
      if (bounds) void Promise.all([listenersReady.current, api.resizeToolbar(Math.ceil(bounds.width + 6), Math.ceil(bounds.height + 7))])
        .then(() => api.lazyWindowReady()).catch((reason) => setError(String(reason)));
    };
    const observer = new ResizeObserver(resize); observer.observe(root.current); resize();
    return () => observer.disconnect();
  }, [settings]);
  if (!settings) return null;
  const actions = getActions(settings).filter(({ id }) =>
    settings.selectionActions.includes(id) && (settings.quickAskEnabled || (id !== "ask" && id !== "quote")));
  const handleAction = async (action: string) => {
    if (!selectedText) return;
    try {
      if (action === "copy") {
        await api.copyText(selectedText);
        setCopied(true); setTimeout(() => setCopied(false), 2000);
      } else await api.triggerSelectionAction(action, selectedText);
    } catch (reason) { setError(String(reason)); }
  };
  return <div ref={root} style={{ width: "max-content" }} title={error || undefined}>
    <SelectionToolbar actions={actions} compact={settings.toolbarCompact} copied={copied} draggable onAction={(action) => void handleAction(action)} onPrepare={(action) => void api.prepareSelectionAction(action).catch(() => {})} />
  </div>;
}
