import { useCallback, useEffect, useRef, useState } from "react";
import { PhysicalPosition, PhysicalSize, currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { Loader2, Monitor, Smartphone, X } from "lucide-react";
import { api, type WrapModel } from "../lib/tauri";
import { AppIcon } from "../components/AppIcon";
import { StatusToast } from "../components/StatusToast";

const TOAST = { width: 340, height: 52 };

export function ChooseWrapWindow() {
  const startedRef = useRef(false);
  const [models, setModels] = useState<WrapModel[]>([]);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState("all");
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

  if (toast && busy) return <StatusToast status={toast} inline />;

  return <div className="wrap-chooser">
    <header className="window-header" data-tauri-drag-region>
      <div className="window-title" data-tauri-drag-region><AppIcon size={20} /><span>带壳截图 · 选择模型</span></div>
      <div className="window-buttons"><button type="button" className="cs-icon-button danger" aria-label="关闭" title="关闭" onClick={close}><X size={13} /></button></div>
    </header>
    <div className="wrap-content">
      <div className="wrap-intro"><h1>选择设备外壳</h1><p>电脑外壳截取全屏，手机外壳可拖动对准内容。</p></div>
      <div className="wrap-filters" role="group" aria-label="设备类型">{[{ id: "all", label: "全部设备" }, { id: "pc", label: "电脑" }, { id: "mobile", label: "手机" }].map(item => <button key={item.id} aria-pressed={kind === item.id} onClick={() => setKind(item.id)}>{item.label}</button>)}</div>
      <div className="wrap-grid">
        {models.filter(model => kind === "all" || model.kind === kind).map((model) => <button key={model.id} type="button" className="wrap-card" disabled={busy} onClick={() => void choose(model)}>
          <span className="wrap-card-image"><img src={`/wrappers/${model.id}.png`} alt="" draggable={false} /></span>
          <span className="wrap-card-name">{model.kind === "pc" ? <Monitor size={14} /> : <Smartphone size={14} />}{model.name}</span>
        </button>)}
      </div>
      {!models.length && <div className="wrap-loading" role="status"><Loader2 size={20} className="animate-spin" />正在加载设备外壳…</div>}
    </div>
    <StatusToast status={toast} onClose={() => setToast(null)} />
  </div>;
}
