import { useCallback, useEffect, useRef, useState } from "react";
import { PhysicalPosition, PhysicalSize, currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { CircleCheck, CircleX, X } from "lucide-react";
import { api, type WrapModel } from "../lib/tauri";

const TOAST = { width: 340, height: 52 };

export function ChooseWrapWindow() {
  const startedRef = useRef(false);
  const [models, setModels] = useState<WrapModel[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);

  const close = useCallback(() => void getCurrentWindow().close(), []);

  useEffect(() => {
    document.body.classList.add("wrap-body");
    if (!startedRef.current) {
      startedRef.current = true;
      void api.listWrapModels().then((list) => {
        setModels(list);
        requestAnimationFrame(() => void api.wrapChooserReady());
      }).catch(() => close());
    }
    return () => document.body.classList.remove("wrap-body");
  }, [close]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); close(); } };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [close]);

  /** Turns this window into a small top-centred toast, then closes it. */
  const showResult = async (text: string, error = false) => {
    const window = getCurrentWindow();
    const monitor = await currentMonitor();
    const scale = monitor?.scaleFactor ?? 1;
    const width = Math.round(TOAST.width * scale);
    const height = Math.round(TOAST.height * scale);
    setToast({ text, error });
    await window.setSize(new PhysicalSize(width, height));
    if (monitor) await window.setPosition(new PhysicalPosition(monitor.position.x + Math.round((monitor.size.width - width) / 2), monitor.position.y + Math.round(80 * scale)));
    await window.show();
    setTimeout(close, error ? 3000 : 1800);
  };

  const choose = async (model: WrapModel) => {
    if (busy) return;
    setBusy(true);
    try {
      if (model.kind === "mobile") {
        await api.openMobileWrap(model.id);
        return;
      }
      await api.wrapFullscreen(model.id);
      await showResult("带壳全屏截图成功，已保存并复制");
    } catch (error) {
      if (model.kind === "pc") await showResult(String(error), true);
      else { setBusy(false); setToast({ text: String(error), error: true }); }
    }
  };

  if (toast && busy) return <div className="wrap-toast" data-error={toast.error} role={toast.error ? "alert" : "status"}>
    {toast.error ? <CircleX size={18} /> : <CircleCheck size={18} />}<span>{toast.text}</span>
  </div>;

  return <div className="wrap-chooser">
    <header className="wrap-header" data-tauri-drag-region>
      <span className="wrap-title" data-tauri-drag-region>点击选择模型</span>
      <button type="button" className="wrap-close" aria-label="关闭" title="关闭" onClick={close}><X size={20} strokeWidth={1.8} /></button>
    </header>
    <div className="wrap-content">
      <div className="wrap-grid">
        {models.map((model) => <button key={model.id} type="button" className="wrap-card" disabled={busy} onClick={() => void choose(model)}>
          <span className="wrap-card-image"><img src={`/wrappers/${model.id}.png`} alt="" draggable={false} /></span>
          <span className="wrap-card-name">{model.name}</span>
        </button>)}
      </div>
    </div>
    {toast && <span className="wrap-inline-toast" role="alert">{toast.text}</span>}
  </div>;
}
