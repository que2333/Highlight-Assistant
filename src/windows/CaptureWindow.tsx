import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { Check, Download, LoaderCircle, Pause, Play, X } from "lucide-react";
import { api, type CaptureSession, type ScreenRect } from "../lib/tauri";
import { HANDLES, clamp, contains, handlePoint, monitorAt, moveRect, placeToolbar, rectFromPoints, resizeRect, windowAt, type Handle, type Point } from "../lib/screenshot";

const MASK = "#0000004d";
const MIN_SIDE = 20;
const PREVIEW_MAX_WIDTH = 300;
const PREVIEW_MIN_WIDTH = 200;
const PREVIEW_MAX_HEIGHT = 480;
const PREVIEW_GAP = 10;
const HANDLE_CURSORS: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

type Phase = "select" | "adjust" | "running" | "saving";
type Drag =
  | { mode: "create"; start: Point; moved: boolean }
  | { mode: "move"; start: Point; origin: ScreenRect; moved: boolean }
  | { mode: "resize"; handle: Handle; origin: ScreenRect };

interface Preview { width: number; height: number }

/** Preview panel position: right of the selection, then left, top, bottom, finally inside (CSS pixels). */
function placePreview(selection: ScreenRect, size: { width: number; height: number }, bounds: ScreenRect) {
  const top = clamp(selection.y, bounds.y + PREVIEW_GAP, bounds.y + bounds.height - size.height - PREVIEW_GAP);
  const left = clamp(selection.x, bounds.x + PREVIEW_GAP, bounds.x + bounds.width - size.width - PREVIEW_GAP);
  if (selection.x + selection.width + PREVIEW_GAP + size.width <= bounds.x + bounds.width - PREVIEW_GAP) return { left: selection.x + selection.width + PREVIEW_GAP, top };
  if (selection.x - PREVIEW_GAP - size.width >= bounds.x + PREVIEW_GAP) return { left: selection.x - PREVIEW_GAP - size.width, top };
  if (selection.y - PREVIEW_GAP - size.height >= bounds.y + PREVIEW_GAP) return { left, top: selection.y - PREVIEW_GAP - size.height };
  if (selection.y + selection.height + PREVIEW_GAP + size.height <= bounds.y + bounds.height - PREVIEW_GAP) return { left, top: selection.y + selection.height + PREVIEW_GAP };
  return { left: selection.x + selection.width - size.width - PREVIEW_GAP, top: selection.y + PREVIEW_GAP };
}

export function CaptureWindow() {
  const barRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const barDrag = useRef<{ start: Point; origin: Point } | null>(null);
  const loadingRef = useRef(0);
  const fetchingRef = useRef(false);
  const pendingRef = useRef(false);
  const [session, setSession] = useState<CaptureSession | null>(null);
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1);
  const [phase, setPhase] = useState<Phase>("select");
  const [selection, setSelection] = useState<ScreenRect | null>(null);
  const [hover, setHover] = useState<ScreenRect | null>(null);
  const [dragging, setDragging] = useState(false);
  const [paused, setPaused] = useState(false);
  const [started, setStarted] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [total, setTotal] = useState({ width: 0, height: 0 });
  const [barSize, setBarSize] = useState({ width: 240, height: 44 });
  const [barPoint, setBarPoint] = useState<Point | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const reset = useCallback(() => {
    dragRef.current = null;
    barDrag.current = null;
    loadingRef.current = 0;
    fetchingRef.current = false;
    pendingRef.current = false;
    setSession(null); setPhase("select"); setSelection(null); setHover(null); setDragging(false);
    setPaused(false); setStarted(false); setPreview(null); setTotal({ width: 0, height: 0 }); setNotice(null); setBarPoint(null);
  }, []);

  const start = useCallback(async (info: CaptureSession) => {
    if (loadingRef.current === info.id) return;
    loadingRef.current = info.id;
    flushSync(() => {
      setDpr(window.devicePixelRatio || 1);
      setSession(info);
      setSelection(info.initial);
      setPhase(info.initial ? "adjust" : "select");
      setHover(null); setPaused(false); setStarted(false); setPreview(null); setTotal({ width: 0, height: 0 }); setNotice(null); setBarPoint(null);
    });
    try {
      await api.captureReady(info.id);
    } catch (error) {
      console.error(error);
      reset();
    }
  }, [reset]);

  useEffect(() => {
    document.body.classList.add("capture-body");
    const listeners = [
      listen<CaptureSession>("capture:start", (event) => void start(event.payload)),
      listen("capture:end", () => reset()),
    ];
    void api.getCaptureSession().then((info) => { if (info) void start(info); }).catch(() => undefined);
    const resize = () => setDpr(window.devicePixelRatio || 1);
    window.addEventListener("resize", resize);
    return () => {
      document.body.classList.remove("capture-body");
      window.removeEventListener("resize", resize);
      for (const listener of listeners) void listener.then((unlisten) => unlisten());
    };
  }, [start, reset]);

  const css = (value: number) => value / dpr;
  const toCss = (rect: ScreenRect): ScreenRect => ({ x: css(rect.x), y: css(rect.y), width: css(rect.width), height: css(rect.height) });
  const bounds = (() => {
    if (!session) return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    const center = selection ? { x: selection.x + selection.width / 2, y: selection.y + selection.height / 2 } : { x: 0, y: 0 };
    const monitor = monitorAt(session.monitors, center) ?? { x: 0, y: 0, width: session.width, height: session.height };
    return toCss(monitor);
  })();

  const cancel = useCallback(() => {
    if (session) void api.cancelCapture(session.id).catch(() => undefined);
    reset();
  }, [session, reset]);

  const showNotice = useCallback((text: string, error = false) => setNotice({ text, error }), []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const refreshPreview = useCallback(async () => {
    if (!session) return;
    if (fetchingRef.current) { pendingRef.current = true; return; }
    fetchingRef.current = true;
    try {
      do {
        pendingRef.current = false;
        const scale = window.devicePixelRatio || 1;
        const buffer = await api.getScrollPreview(session.id, Math.round(PREVIEW_MAX_WIDTH * scale), Math.round(PREVIEW_MAX_HEIGHT * scale));
        const view = new DataView(buffer);
        const width = view.getUint32(0, true);
        const height = view.getUint32(4, true);
        const pixels = new Uint8ClampedArray(buffer, 8);
        if (pixels.length !== width * height * 4) break;
        const canvas = previewCanvasRef.current;
        if (canvas) {
          canvas.width = width;
          canvas.height = height;
          canvas.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
        }
        setPreview({ width, height });
      } while (pendingRef.current);
    } catch {
      // The job may have ended between the update event and this request.
    } finally {
      fetchingRef.current = false;
    }
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const id = session.id;
    const listeners = [
      listen<{ id: number; width: number; height: number }>("scroll:update", (event) => {
        if (event.payload.id !== id) return;
        setStarted(true);
        setTotal({ width: event.payload.width, height: event.payload.height });
        void refreshPreview();
      }),
      listen<{ id: number; paused: boolean; reason: string }>("scroll:state", (event) => {
        if (event.payload.id !== id) return;
        setPaused(event.payload.paused);
        if (event.payload.reason === "bottom") showNotice("已滚动到底部，可继续滚动或保存");
        else if (event.payload.reason === "limit") showNotice("已达到长截图最大长度");
      }),
      listen<{ id: number; message: string }>("scroll:error", (event) => {
        if (event.payload.id === id) showNotice(event.payload.message, true);
      }),
    ];
    return () => { for (const listener of listeners) void listener.then((unlisten) => unlisten()); };
  }, [session, refreshPreview, showNotice]);

  const begin = useCallback(async () => {
    if (!session || !selection || phase !== "adjust") return;
    if (selection.width < MIN_SIDE * 2 || selection.height < MIN_SIDE * 2) { showNotice("选区太小，无法长截图", true); return; }
    try {
      await api.startScrollCapture(session.id, selection);
      setPhase("running");
      setPaused(false);
    } catch (error) {
      showNotice(String(error), true);
    }
  }, [session, selection, phase, showNotice]);

  const togglePause = useCallback(() => {
    if (!session || phase !== "running") return;
    if (barDrag.current) { void api.setCapturePassthrough(session.id, false, []).catch(() => undefined); return; }
    const next = !paused;
    void api.setScrollPaused(session.id, next).then(() => setPaused(next)).catch((error) => showNotice(String(error), true));
  }, [session, phase, paused, showNotice]);

  const finish = useCallback(async (action: "copy" | "save") => {
    if (!session || !selection || phase === "saving" || phase === "select") return;
    const previous = phase;
    setPhase("saving");
    try {
      await api.setCapturePassthrough(session.id, false, []).catch(() => undefined);
      await api.finishScrollCapture(session.id, action, selection);
      reset();
    } catch (error) {
      setPhase(previous);
      if (previous === "running") setPaused(true);
      showNotice(String(error), true);
    }
  }, [session, selection, phase, reset, showNotice]);

  useLayoutEffect(() => {
    const element = barRef.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    if (Math.abs(width - barSize.width) > 0.5 || Math.abs(height - barSize.height) > 0.5) setBarSize({ width, height });
  });

  useLayoutEffect(() => {
    if (!session || phase !== "running") return;
    const scale = window.devicePixelRatio || 1;
    const regions = [barRef.current, previewRef.current].flatMap((element) => {
      if (!element) return [];
      const rect = element.getBoundingClientRect();
      return [{ x: Math.floor(rect.left * scale), y: Math.floor(rect.top * scale), width: Math.ceil(rect.width * scale), height: Math.ceil(rect.height * scale) }];
    });
    void api.setCapturePassthrough(session.id, true, regions).catch(() => undefined);
  });

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!session) return;
      if (event.key === "Escape") { event.preventDefault(); cancel(); return; }
      if (phase === "select" || phase === "saving") return;
      if (event.key === "Enter" || (event.ctrlKey && event.key.toLowerCase() === "c")) { event.preventDefault(); void finish("copy"); }
      else if (event.ctrlKey && event.key.toLowerCase() === "s") { event.preventDefault(); void finish("save"); }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [session, phase, cancel, finish]);

  const pointFrom = (event: ReactPointerEvent) => ({ x: Math.round(event.clientX * dpr), y: Math.round(event.clientY * dpr) });

  const snapTarget = (point: Point) => {
    if (!session) return null;
    return windowAt(session.windows, session.monitors, point, session.width, session.height);
  };

  const onPointerDown = (event: ReactPointerEvent) => {
    if (!session || event.button !== 0 || phase === "running" || phase === "saving") return;
    const point = pointFrom(event);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    if (phase === "adjust" && selection && contains(selection, point)) dragRef.current = { mode: "move", start: point, origin: selection, moved: false };
    else dragRef.current = { mode: "create", start: point, moved: false };
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    if (!session) return;
    const point = pointFrom(event);
    const drag = dragRef.current;
    if (!drag) {
      if (phase === "select") setHover(snapTarget(point));
      return;
    }
    if (drag.mode === "create") {
      if (!drag.moved && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 4 * dpr) return;
      drag.moved = true;
      setHover(null);
      setSelection(rectFromPoints(drag.start, { x: clamp(point.x, 0, session.width), y: clamp(point.y, 0, session.height) }));
    } else if (drag.mode === "move") {
      if (!drag.moved && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 3 * dpr) return;
      drag.moved = true;
      setSelection(moveRect(drag.origin, point.x - drag.start.x, point.y - drag.start.y, session.width, session.height));
    } else {
      setSelection(resizeRect(drag.origin, drag.handle, point, session.width, session.height));
    }
  };

  const onPointerUp = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (!drag || !session) return;
    if (drag.mode === "create") {
      setHover(null);
      if (drag.moved) {
        if (selection && selection.width >= MIN_SIDE && selection.height >= MIN_SIDE) setPhase("adjust");
        else { setSelection(null); setPhase("select"); }
      } else if (phase === "select") {
        const rect = snapTarget(pointFrom(event));
        if (rect && rect.width >= MIN_SIDE && rect.height >= MIN_SIDE) { setSelection(rect); setPhase("adjust"); }
      }
    } else if (drag.mode === "move" && !drag.moved) {
      void begin();
    }
  };

  const onContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    if (phase === "running" || phase === "saving") return;
    if (phase === "adjust") { setSelection(null); setPhase("select"); return; }
    cancel();
  };

  if (!session) return <div className="cap-root" data-empty="true" />;

  const shown = selection && (phase !== "select" || dragging) ? toCss(selection) : null;
  const hoverCss = !shown && hover ? toCss(hover) : null;
  const showBar = shown && phase !== "select" && !dragging;
  const barPosition = barPoint ? { left: barPoint.x, top: barPoint.y } : shown ? placeToolbar(shown, barSize, bounds, 10) : null;
  const previewWidth = shown ? clamp(Math.min(PREVIEW_MAX_WIDTH, shown.width), PREVIEW_MIN_WIDTH, PREVIEW_MAX_WIDTH) : PREVIEW_MIN_WIDTH;
  const previewHeight = preview ? Math.min(PREVIEW_MAX_HEIGHT, (preview.height / preview.width) * previewWidth) : 0;
  const previewPosition = shown && preview ? placePreview(shown, { width: previewWidth, height: previewHeight + 24 }, bounds) : null;
  const runningTip = phase === "running" && !paused ? (started ? "截图过程中请不要手动滚动" : "将鼠标移入选区域后将开始滚动截图") : "";

  return <div className="cap-root" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
    onPointerLeave={() => { if (!dragRef.current) setHover(null); }} onContextMenu={onContextMenu}
    style={{ cursor: phase === "adjust" && !dragging ? "move" : "crosshair" }}>
    {!shown && !hoverCss && <div className="cap-mask" style={{ background: MASK }} />}
    {hoverCss && <div className="cap-selection" style={{ left: hoverCss.x, top: hoverCss.y, width: hoverCss.width, height: hoverCss.height, boxShadow: `0 0 0 40000px ${MASK}` }}>
      <span className="cap-frame" data-snap="true" />
    </div>}
    {shown && <div className="cap-selection" style={{ left: shown.x, top: shown.y, width: shown.width, height: shown.height, boxShadow: `0 0 0 40000px ${MASK}` }}>
      <span className="cap-frame" />
      {phase === "adjust" && !dragging && HANDLES.map((handle) => {
        const point = handlePoint({ x: 0, y: 0, width: shown.width, height: shown.height }, handle);
        return <span key={handle} className="cap-handle" style={{ left: point.x, top: point.y, cursor: HANDLE_CURSORS[handle] }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            (event.currentTarget.parentElement!.parentElement as HTMLElement).setPointerCapture(event.pointerId);
            dragRef.current = { mode: "resize", handle, origin: selection! };
            setDragging(true);
          }} />;
      })}
      <span className="cap-size" data-inside={shown.y < 30}>{selection!.width} × {selection!.height}</span>
      {phase === "adjust" && !dragging && <span className="cap-hint">点击开始滚动进行长截图</span>}
      {runningTip && <span className="cap-tip cap-running-tip" data-inside={shown.y < 40}>{runningTip}</span>}
    </div>}
    {showBar && barPosition && <div ref={barRef} className="cap-bar" role="toolbar" aria-label="长截图操作" style={{ left: barPosition.left, top: barPosition.top }}
      onPointerDown={event => { event.stopPropagation(); if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return; barDrag.current = { start: { x: event.clientX, y: event.clientY }, origin: { x: barPosition.left, y: barPosition.top } }; event.currentTarget.setPointerCapture(event.pointerId); setBarPoint({ x: barPosition.left, y: barPosition.top }); }}
      onPointerMove={event => { event.stopPropagation(); const drag = barDrag.current; if (drag) setBarPoint({ x: clamp(drag.origin.x + event.clientX - drag.start.x, bounds.x + 4, Math.max(bounds.x + 4, bounds.x + bounds.width - barSize.width - 4)), y: clamp(drag.origin.y + event.clientY - drag.start.y, bounds.y + 4, Math.max(bounds.y + 4, bounds.y + bounds.height - barSize.height - 4)) }); }}
      onPointerUp={event => { event.stopPropagation(); if (!barDrag.current) return; barDrag.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); setBarPoint(point => point ? { ...point } : point); }}
      onPointerCancel={() => { barDrag.current = null; setBarPoint(point => point ? { ...point } : point); }} onContextMenu={event => event.stopPropagation()}>
      {phase === "saving"
        ? <span className="cap-saving"><LoaderCircle size={18} className="cap-spin" />正在生成长截图…</span>
        : <>
          {phase === "adjust"
            ? <button type="button" className="cap-text-button" onClick={() => void begin()}><Play size={24} strokeWidth={1.6} />开始滚动</button>
            : <button type="button" className="cap-text-button" onClick={togglePause}>{paused ? <Play size={24} strokeWidth={1.6} /> : <Pause size={24} strokeWidth={1.6} />}{paused ? "继续滚动" : "停止滚动"}</button>}
          <span className="cap-divider" />
          <button type="button" className="cap-icon-button" title="下载" aria-label="下载" onClick={() => void finish("save")}><Download size={20} strokeWidth={1.8} /></button>
          <button type="button" className="cap-icon-button" title="关闭" aria-label="关闭" onClick={cancel}><X size={20} strokeWidth={1.8} /></button>
          <button type="button" className="cap-icon-button" data-primary="true" title="保存到剪贴板" aria-label="保存" onClick={() => void finish("copy")}><Check size={20} strokeWidth={2} /></button>
        </>}
    </div>}
    <div ref={previewRef} className="cap-preview" hidden={!previewPosition || phase === "adjust"}
      style={previewPosition ? { left: previewPosition.left, top: previewPosition.top, width: previewWidth } : undefined}
      onPointerDown={(event) => event.stopPropagation()}>
      <canvas ref={previewCanvasRef} style={{ width: previewWidth, height: previewHeight }} />
      {preview && <span className="cap-preview-size">{total.width} × {total.height}</span>}
    </div>
    {notice && <span className="cap-tip cap-notice" role={notice.error ? "alert" : "status"} data-error={notice.error}
      style={shown ? { left: shown.x + shown.width / 2, top: clamp(shown.y + shown.height / 2, bounds.y + 20, bounds.y + bounds.height - 40) } : undefined}>{notice.text}</span>}
  </div>;
}
