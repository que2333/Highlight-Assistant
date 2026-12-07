import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { api } from "../lib/tauri";
import { AppIcon } from "./AppIcon";
import { StatusToast, type StatusMessage } from "./StatusToast";

export function AppWindow({ title, children }: { title: string; children: ReactNode }) {
  const [platform, setPlatform] = useState("");
  const [maximized, setMaximized] = useState(false);
  const [status, setStatus] = useState<StatusMessage | null>(null);
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void api.getPlatform().then(async value => {
      if (!active) return;
      setPlatform(value); document.body.dataset.platform = value;
      if (value !== "windows") return;
      const window = getCurrentWindow();
      const update = () => void window.isMaximized().then(value => { if (active) setMaximized(value); }).catch(() => undefined);
      update();
      const release = await window.onResized(update);
      if (active) unlisten = release; else release();
    }).catch(() => undefined);
    return () => { active = false; unlisten?.(); };
  }, []);
  const guard = (operation: Promise<unknown>) => void operation.catch(() => setStatus({ text: "窗口操作未完成，请重试。", error: true }));
  return <div className="app-window">
    {platform === "windows" && <header className="window-header" data-tauri-drag-region>
      <div className="window-title" data-tauri-drag-region><AppIcon size={20} /><span>划词助手 {title}</span></div>
      <div className="window-buttons">
        <button className="cs-icon-button" aria-label="最小化" title="最小化" onClick={() => guard(getCurrentWindow().minimize())}><Minus size={15} aria-hidden="true" /></button>
        <button className="cs-icon-button" aria-label={maximized ? "还原窗口" : "最大化"} title={maximized ? "还原窗口" : "最大化"} onClick={() => guard(getCurrentWindow().toggleMaximize())}>{maximized ? <Copy size={14} aria-hidden="true" /> : <Square size={14} aria-hidden="true" />}</button>
        <button className="cs-icon-button danger" aria-label="关闭窗口" title="关闭" onClick={() => guard(getCurrentWindow().close())}><X size={16} aria-hidden="true" /></button>
      </div>
    </header>}
    {children}
    <StatusToast status={status} onClose={() => setStatus(null)} />
  </div>;
}
