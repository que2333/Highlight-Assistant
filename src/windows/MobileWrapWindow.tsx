import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type WheelEvent as ReactWheelEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, Download, X } from "lucide-react";
import { api, type WrapModel } from "../lib/tauri";

export function MobileWrapWindow() {
  const startedRef = useRef(false);
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  const [model, setModel] = useState<WrapModel | null>(null);
  const [frame, setFrame] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; title?: string; error?: boolean } | null>(null);

  const close = useCallback(() => void getCurrentWindow().close(), []);

  useEffect(() => {
    document.body.classList.add("wrap-body");
    let url: string | null = null;
    if (!startedRef.current) {
      startedRef.current = true;
      void (async () => {
        try {
          const info = await api.getMobileWrapInfo();
          url = URL.createObjectURL(new Blob([await api.getWrapFrame(info.id)], { type: "image/png" }));
          setModel(info);
          setFrame(url);
        } catch (error) {
          console.error(error);
          close();
        }
      })();
    }
    return () => {
      document.body.classList.remove("wrap-body");
      if (url) URL.revokeObjectURL(url);
    };
  }, [close]);

  const capture = useCallback(async (action: "copy" | "save") => {
    if (busy) return;
    setBusy(true);
    try {
      const path = await api.captureMobileWrap(action);
      if (action === "copy") { close(); return; }
      setToast({ text: "已保存", title: path ?? undefined });
    } catch (error) {
      setToast({ text: String(error), error: true });
    } finally {
      setBusy(false);
    }
  }, [busy, close]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (event.key === "Enter" || (event.ctrlKey && key === "c")) { event.preventDefault(); void capture("copy"); }
      else if (event.ctrlKey && key === "s") { event.preventDefault(); void capture("save"); }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [close, capture]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 3000 : 1800);
    return () => clearTimeout(timer);
  }, [toast]);

  const onMouseDown = (event: ReactMouseEvent) => {
    pressRef.current = null;
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    pressRef.current = { x: event.screenX, y: event.screenY };
  };

  const onMouseMove = (event: ReactMouseEvent) => {
    const press = pressRef.current;
    if (!press || !(event.buttons & 1)) { pressRef.current = null; return; }
    if (Math.hypot(event.screenX - press.x, event.screenY - press.y) < 3) return;
    pressRef.current = null;
    void getCurrentWindow().startDragging();
  };

  const onWheel = (event: ReactWheelEvent) => {
    if (!event.deltaY) return;
    const height = Math.round(window.innerHeight * (window.devicePixelRatio || 1) * (event.deltaY < 0 ? 1.08 : 1 / 1.08));
    void api.resizeMobileWrap(height).catch(() => undefined);
  };

  const screen = model ? {
    left: `${(model.screen[0] / model.width) * 100}%`, top: `${(model.screen[1] / model.height) * 100}%`,
    width: `${(model.screen[2] / model.width) * 100}%`, height: `${(model.screen[3] / model.height) * 100}%`,
  } : undefined;

  return <div className="mwrap-root" onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={() => { pressRef.current = null; }} onWheel={onWheel}
    onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest("button")) void capture("copy"); }} onContextMenu={(event) => event.preventDefault()}>
    {frame && <img className="mwrap-frame" src={frame} alt="" draggable={false} onLoad={() => void api.mobileWrapReady()} />}
    {screen && <div className="mwrap-screen" style={screen}>
      <span className="mwrap-hint">拖动外壳对准要截取的内容，滚轮缩放</span>
      <div className="mwrap-actions" role="toolbar" aria-label="带壳截图操作">
        <button type="button" className="mwrap-action" title="下载 Ctrl+S" aria-label="下载" disabled={busy} onClick={() => void capture("save")}><Download size={18} strokeWidth={1.8} /></button>
        <button type="button" className="mwrap-action" title="关闭 Esc" aria-label="关闭" onClick={close}><X size={18} strokeWidth={1.8} /></button>
        <button type="button" className="mwrap-action" data-primary="true" title="复制 Enter" aria-label="复制" disabled={busy} onClick={() => void capture("copy")}><Check size={18} strokeWidth={2} /></button>
      </div>
      {toast && <span className="mwrap-toast" role={toast.error ? "alert" : "status"} data-error={toast.error} title={toast.title}>{toast.text}</span>}
    </div>}
  </div>;
}
