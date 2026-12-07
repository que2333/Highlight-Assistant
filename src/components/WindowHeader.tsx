import { useEffect, useRef, useState, type ReactNode } from "react";
import { Droplet, Minus, Pin, X } from "lucide-react";
import { api } from "../lib/tauri";

export function WindowHeader({ label, title, pinned, opacity, session, onPinned, onOpacity, onClose, children, onError, className = "" }: {
  label: string; title: ReactNode; pinned: boolean; opacity: number; session: string;
  onPinned: (value: boolean) => void; onOpacity: (value: number) => void; onClose: () => void;
  children?: ReactNode; onError: (message: string) => void;
  className?: string;
}) {
  const [showOpacity, setShowOpacity] = useState(false);
  const [pinSaving, setPinSaving] = useState(false);
  const [platform, setPlatform] = useState("windows");
  const opacityRef = useRef<HTMLDivElement>(null);
  useEffect(() => { void api.getPlatform().then((value) => { setPlatform(value); document.body.dataset.platform = value; }); }, []);
  useEffect(() => setShowOpacity(false), [session]);
  useEffect(() => {
    if (!showOpacity) return;
    const close = (event: PointerEvent) => { if (!opacityRef.current?.contains(event.target as Node)) setShowOpacity(false); };
    document.addEventListener("pointerdown", close); return () => document.removeEventListener("pointerdown", close);
  }, [showOpacity]);
  const togglePin = async () => {
    if (pinSaving) return;
    setPinSaving(true);
    try { await (label === "quick-ask" ? api.setQuickAskPinned(!pinned) : api.setActionPinned(!pinned)); onPinned(!pinned); }
    catch (error) { onError(String(error)); }
    finally { setPinSaving(false); }
  };
  return <>
    <header className={`window-header ${className}`} data-tauri-drag-region>
      <div className="window-title" data-tauri-drag-region>{title}</div>
      <div className="window-buttons">{children}
        <button className={`cs-icon-button ${pinned ? "is-pinned" : ""}`} disabled={pinSaving} aria-pressed={pinned} aria-label={pinned ? "取消置顶" : "置顶"} title={pinned ? "取消置顶" : "置顶"} onClick={() => void togglePin()}><Pin size={15} aria-hidden="true" /></button>
        <div ref={opacityRef}><button className="cs-icon-button" aria-label="窗口透明度" aria-expanded={showOpacity} title="透明度" onClick={() => setShowOpacity(!showOpacity)}><Droplet size={15} aria-hidden="true" /></button>
          {showOpacity && <div className="window-opacity" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setShowOpacity(false); } }}><output>{opacity}%</output><input type="range" className="cs-range" aria-label="当前窗口透明度" min={20} max={100} value={opacity} onChange={(event) => onOpacity(Number(event.target.value))} onPointerUp={() => setShowOpacity(false)} onKeyUp={(event) => { if (event.key.startsWith("Arrow")) setShowOpacity(false); }} /></div>}
        </div>
        {platform !== "macos" && <button className="cs-icon-button" aria-label="最小化" title="最小化" onClick={() => void api.minimizeWindow(label).catch((error) => onError(String(error)))}><Minus size={15} aria-hidden="true" /></button>}
        <button className="cs-icon-button danger" aria-label="关闭窗口" title="关闭 (Esc)" onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
    </header>
  </>;
}
