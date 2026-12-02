import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type WheelEvent as ReactWheelEvent } from "react";
import { flushSync } from "react-dom";
import { PhysicalSize, getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Download, Pencil, X, type LucideIcon } from "lucide-react";
import { api } from "../lib/tauri";

const MIN_SCALE = 0.2;
const MAX_SCALE = 4;
const MIN_SIDE = 16;

export function PinWindow() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const startedRef = useRef(false);
  const baseRef = useRef<{ width: number; height: number } | null>(null);
  const scaleRef = useRef(1);
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [toast, setToast] = useState<{ text: string; title?: string; error?: boolean } | null>(null);

  const close = useCallback(() => void getCurrentWindow().close(), []);

  const copy = useCallback(() => {
    void api.copyPin().then(() => setToast({ text: "已复制" })).catch((error) => setToast({ text: String(error), error: true }));
  }, []);

  const save = useCallback(() => {
    void api.savePin().then((path) => { if (path) setToast({ text: `已保存：${path}`, title: path }); }).catch((error) => setToast({ text: String(error), error: true }));
  }, []);

  useEffect(() => {
    document.body.classList.add("pin-body");
    if (!startedRef.current) {
      startedRef.current = true;
      void (async () => {
        try {
          const info = await api.getPinInfo();
          const pixels = new Uint8ClampedArray(await api.getPinImage());
          if (pixels.length !== info.width * info.height * 4) throw new Error("贴图数据不完整");
          const canvas = canvasRef.current!;
          canvas.width = info.width;
          canvas.height = info.height;
          canvas.getContext("2d")!.putImageData(new ImageData(pixels, info.width, info.height), 0, 0);
          baseRef.current = info;
          flushSync(() => setReady(true));
          await api.pinReady();
        } catch (error) {
          console.error(error);
          close();
        }
      })();
    }
    return () => document.body.classList.remove("pin-body");
  }, [close]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (event.ctrlKey && key === "c") { event.preventDefault(); copy(); }
      else if (event.ctrlKey && key === "s") { event.preventDefault(); save(); }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [close, copy, save]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 3200 : 1800);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (zoom === null) return;
    const timer = setTimeout(() => setZoom(null), 900);
    return () => clearTimeout(timer);
  }, [zoom]);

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
    const base = baseRef.current;
    if (!base || !event.deltaY) return;
    const step = event.deltaY < 0 ? 0.1 : -0.1;
    const minimum = Math.max(MIN_SCALE, MIN_SIDE / Math.min(base.width, base.height));
    const next = Math.min(MAX_SCALE, Math.max(minimum, Math.round((scaleRef.current + step) * 10) / 10));
    setZoom(next);
    if (next === scaleRef.current) return;
    scaleRef.current = next;
    void getCurrentWindow().setSize(new PhysicalSize(Math.max(1, Math.round(base.width * next)), Math.max(1, Math.round(base.height * next))));
  };

  const action = (name: string, Icon: LucideIcon, onClick: () => void) => <button type="button" className="pin-action" aria-label={name} title={name} onClick={onClick}>
    <Icon size={15} strokeWidth={1.8} />
  </button>;

  return <div className="pin-root" data-ready={ready} onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={() => { pressRef.current = null; }}
    onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest("button")) close(); }} onWheel={onWheel} onContextMenu={(event) => event.preventDefault()}>
    <canvas ref={canvasRef} className="pin-canvas" />
    {ready && <div className="pin-actions" role="toolbar" aria-label="贴图操作">
      {action("编辑图片", Pencil, () => void api.editPin().catch(error => setToast({ text: String(error), error: true })))}
      {action("复制 Ctrl+C", Copy, copy)}
      {action("保存 Ctrl+S", Download, save)}
      {action("关闭 Esc", X, close)}
    </div>}
    {zoom !== null && <span className="pin-zoom" role="status">{Math.round(zoom * 100)}%</span>}
    {toast && <span className="pin-toast" role={toast.error ? "alert" : "status"} data-error={toast.error} title={toast.title}>{toast.text}</span>}
  </div>;
}
