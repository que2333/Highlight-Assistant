import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import {
  Check, Circle, Download, FileQuestion, Grid2x2, Keyboard, Languages, ListOrdered, MonitorSmartphone, MoveUpRight, Pencil, Pin, Pipette, ScrollText, Square, SquareSquare, Type, Undo2, X,
  type LucideIcon,
} from "lucide-react";
import { api, type ScreenRect, type ScreenshotAction, type ScreenshotSession } from "../lib/tauri";
import {
  HANDLES, TEXT_FONT, TEXT_LINE_HEIGHT, clamp, clampPoint, contains, drawScene, handlePoint, hex, monitorAt, moveRect, placeToolbar,
  rectFromPoints, renderRegion, resizeRect, shapeIsVisible, windowAt, type Handle, type Point, type Shape, type Tool,
} from "../lib/screenshot";

const TOOLS: { id: Tool; name: string; icon: LucideIcon; key?: string }[] = [
  { id: "rect", name: "矩形", icon: Square, key: "1" },
  { id: "ellipse", name: "圆形", icon: Circle, key: "2" },
  { id: "arrow", name: "箭头", icon: MoveUpRight, key: "3" },
  { id: "pen", name: "画笔", icon: Pencil, key: "4" },
  { id: "mosaic", name: "马赛克", icon: Grid2x2, key: "5" },
  { id: "text", name: "文字", icon: Type, key: "6" },
  { id: "highlight", name: "高亮", icon: SquareSquare, key: "7" },
  { id: "number", name: "序号", icon: ListOrdered, key: "8" },
  { id: "pipette", name: "取色", icon: Pipette, key: "9" },
];
const COLORS = [
  { value: "#F22B24", name: "红色" }, { value: "#027FFF", name: "蓝色" }, { value: "#05A532", name: "绿色" },
  { value: "#FFBE00", name: "黄色" }, { value: "#000000", name: "黑色" }, { value: "#999999", name: "灰色" },
  { value: "#FFFFFF", name: "白色" },
];
const STROKES = [{ value: 3, dot: 6, name: "细" }, { value: 6, dot: 10, name: "中" }, { value: 9, dot: 16, name: "粗" }];
const TEXT_SIZES = [{ value: 14, dot: 4, name: "小" }, { value: 18, dot: 7, name: "中" }, { value: 24, dot: 10, name: "大" }];
const NUMBER_SIZES = [{ value: 10, dot: 4, name: "小" }, { value: 13, dot: 7, name: "中" }, { value: 16, dot: 10, name: "大" }];
const DIM = "rgb(0 0 0 / 0.35)";

interface Options {
  color: string; stroke: number; rectFill: boolean; rectRounded: boolean; ellipseFill: boolean;
  mosaicMode: "pixel" | "blur"; mosaicSize: number; mosaicRect: boolean; highlightMode: "dim" | "blur"; textSize: number; numberSize: number;
}
const DEFAULT_OPTIONS: Options = {
  color: "#F22B24", stroke: 3, rectFill: false, rectRounded: true, ellipseFill: false,
  mosaicMode: "pixel", mosaicSize: 5, mosaicRect: false, highlightMode: "dim", textSize: 18, numberSize: 13,
};

type Drag =
  | { mode: "create"; start: Point }
  | { mode: "move"; start: Point; origin: ScreenRect }
  | { mode: "resize"; handle: Handle; origin: ScreenRect }
  | { mode: "draw" };

interface TextDraft { x: number; y: number; value: string }

const HANDLE_CURSORS: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

export function ScreenshotWindow() {
  const bgRef = useRef<HTMLCanvasElement>(null);
  const workRef = useRef<HTMLCanvasElement>(null);
  const magnifierRef = useRef<HTMLCanvasElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const pixelsRef = useRef<Uint8ClampedArray | null>(null);
  const loadingRef = useRef(0);
  const busyRef = useRef(false);
  const dragRef = useRef<Drag | null>(null);
  const draftRef = useRef<Shape | null>(null);
  const drawnRef = useRef<{ selection: ScreenRect; shapes: Shape[]; draft: Shape | null } | null>(null);
  const [session, setSession] = useState<ScreenshotSession | null>(null);
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1);
  const [selection, setSelection] = useState<ScreenRect | null>(null);
  const [dragMode, setDragMode] = useState<Drag["mode"] | null>(null);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [tool, setTool] = useState<Tool | null>(null);
  const [popover, setPopover] = useState(false);
  const [options, setOptions] = useState<Options>(DEFAULT_OPTIONS);
  const [text, setText] = useState<TextDraft | null>(null);
  const [pointer, setPointer] = useState<Point | null>(null);
  const [overToolbar, setOverToolbar] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [toolbarSize, setToolbarSize] = useState({ width: 520, height: 44 });
  const [popoverSize, setPopoverSize] = useState({ width: 360, height: 40 });
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = useCallback(() => {
    dragRef.current = null;
    draftRef.current = null;
    busyRef.current = false;
    pixelsRef.current = null;
    loadingRef.current = 0;
    setSession(null); setSelection(null); setDragMode(null); setShapes([]); setDraft(null); setTool(null); setPopover(false);
    setText(null); setPointer(null); setOverToolbar(false); setHovered(null); setToast(null); setBusy(false);
    for (const canvas of [bgRef.current, workRef.current]) if (canvas) { canvas.width = 0; canvas.height = 0; }
  }, []);

  const start = useCallback(async (info: ScreenshotSession) => {
    if (loadingRef.current === info.id) return;
    loadingRef.current = info.id;
    try {
      const pixels = new Uint8ClampedArray(await api.getScreenshotImage(info.id));
      if (pixels.length !== info.width * info.height * 4) throw new Error("截图数据不完整");
      const canvas = bgRef.current!;
      canvas.width = info.width;
      canvas.height = info.height;
      canvas.getContext("2d")!.putImageData(new ImageData(pixels, info.width, info.height), 0, 0);
      pixelsRef.current = pixels;
      draftRef.current = null;
      // Commit the frame synchronously: hidden webviews may not run timers or animation frames.
      flushSync(() => {
        setSelection(null); setShapes([]); setDraft(null); setTool(null); setPopover(false); setText(null); setToast(null);
        setDpr(window.devicePixelRatio || 1); setSession(info);
      });
      await api.screenshotReady(info.id);
    } catch (error) {
      console.error(error);
      void api.cancelScreenshot(info.id).catch(() => undefined);
      reset();
    }
  }, [reset]);

  useEffect(() => {
    document.body.classList.add("screenshot-body");
    const listeners = [
      listen<ScreenshotSession>("screenshot:start", (event) => void start(event.payload)),
      listen("screenshot:end", () => reset()),
    ];
    void api.getScreenshotSession().then((info) => { if (info) void start(info); }).catch(() => undefined);
    const resize = () => setDpr(window.devicePixelRatio || 1);
    window.addEventListener("resize", resize);
    return () => {
      document.body.classList.remove("screenshot-body");
      window.removeEventListener("resize", resize);
      listeners.forEach((listener) => void listener.then((unlisten) => unlisten()));
    };
  }, [start, reset]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 3200 : 1600);
    return () => clearTimeout(timer);
  }, [toast]);

  const width = session?.width ?? 0;
  const height = session?.height ?? 0;
  const visibleShapes = draft ? [...shapes, draft] : shapes;

  useLayoutEffect(() => {
    const canvas = workRef.current;
    const source = bgRef.current;
    if (!canvas || !source || !selection || !visibleShapes.length || !selection.width || !selection.height) return;
    const drawn = drawnRef.current;
    if (drawn && drawn.selection === selection && drawn.shapes === shapes && drawn.draft === draft && canvas.width === selection.width && canvas.height === selection.height) return;
    if (canvas.width !== selection.width) canvas.width = selection.width;
    if (canvas.height !== selection.height) canvas.height = selection.height;
    drawScene(canvas.getContext("2d")!, source, selection, visibleShapes);
    drawnRef.current = { selection, shapes, draft };
  });

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const next = { width: toolbar.offsetWidth, height: toolbar.offsetHeight };
    if (next.width !== toolbarSize.width || next.height !== toolbarSize.height) setToolbarSize(next);
    const panel = popoverRef.current;
    if (panel && (panel.offsetWidth !== popoverSize.width || panel.offsetHeight !== popoverSize.height)) {
      setPopoverSize({ width: panel.offsetWidth, height: panel.offsetHeight });
    }
  });

  const toImage = (event: { clientX: number; clientY: number }): Point => ({
    x: clamp(event.clientX * dpr, 0, width),
    y: clamp(event.clientY * dpr, 0, height),
  });
  const css = (value: number) => value / dpr;
  const pixelAt = (point: Point) => {
    const pixels = pixelsRef.current;
    if (!pixels || !width) return null;
    const x = clamp(Math.floor(point.x), 0, width - 1);
    const y = clamp(Math.floor(point.y), 0, height - 1);
    const index = (y * width + x) * 4;
    return { x, y, red: pixels[index], green: pixels[index + 1], blue: pixels[index + 2] };
  };

  const commitText = useCallback((): Shape | null => {
    if (!text) return null;
    const shape: Shape = { kind: "text", x: text.x, y: text.y, text: text.value.replace(/\s+$/, ""), color: options.color, size: options.textSize * dpr };
    setText(null);
    if (!shapeIsVisible(shape)) return null;
    setShapes((items) => [...items, shape]);
    return shape;
  }, [text, options.color, options.textSize, dpr]);

  const cancel = useCallback(() => {
    if (!session) return;
    void api.cancelScreenshot(session.id).catch(() => undefined);
    reset();
  }, [session, reset]);

  const finish = useCallback(async (action: ScreenshotAction) => {
    const source = bgRef.current;
    if (!session || !selection || !source || busyRef.current || selection.width < 1 || selection.height < 1) return;
    const pending = commitText();
    const finalShapes = pending ? [...shapes, pending] : shapes;
    busyRef.current = true;
    setBusy(true);
    try {
      const pixels = renderRegion(source, selection, finalShapes);
      await api.finishScreenshot(session.id, action, selection, pixels);
      reset();
    } catch (error) {
      busyRef.current = false;
      setBusy(false);
      setToast({ text: String(error), error: true });
    }
  }, [session, selection, shapes, commitText, reset]);

  const undo = useCallback(() => { setText(null); setShapes((items) => items.slice(0, -1)); }, []);

  const handoff = useCallback((target: "scroll" | "wrap") => {
    if (!session || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    void api.screenshotHandoff(session.id, target, target === "scroll" ? selection : null).then(reset).catch((error) => {
      busyRef.current = false;
      setBusy(false);
      setToast({ text: String(error), error: true });
    });
  }, [session, selection, reset]);

  const chooseTool = useCallback((next: Tool) => {
    commitText();
    setTool(next);
    setPopover(next !== "pipette");
  }, [commitText]);

  const copyColor = (point: Point) => {
    const pixel = pixelAt(point);
    if (!pixel) return;
    const value = hex(pixel.red, pixel.green, pixel.blue);
    void api.copyText(value).then(() => setToast({ text: `已复制 ${value}` })).catch((error) => setToast({ text: String(error), error: true }));
  };

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!session || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
      const key = event.key.toLowerCase();
      if (event.key === "Escape") {
        event.preventDefault();
        if (popover) setPopover(false);
        else cancel();
        return;
      }
      if (!selection || dragRef.current || event.altKey || event.metaKey) return;
      if (event.ctrlKey) {
        if (key === "z") { event.preventDefault(); undo(); }
        else if (key === "c") { event.preventDefault(); void finish("copy"); }
        return;
      }
      if (event.key === "Enter") { event.preventDefault(); void finish("copy"); return; }
      if (key === "s") { event.preventDefault(); void finish("save"); return; }
      if (key === "r") { event.preventDefault(); void finish("pin"); return; }
      if (key === "c") { event.preventDefault(); handoff("scroll"); return; }
      if (key === "k") { event.preventDefault(); handoff("wrap"); return; }
      if (key === "j") { event.preventDefault(); void finish("explain"); return; }
      if (key === "f") { event.preventDefault(); void finish("translate"); return; }
      const shortcut = TOOLS.find((item) => item.key === event.key);
      if (shortcut) { event.preventDefault(); chooseTool(shortcut.id); }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [session, selection, popover, cancel, undo, finish, chooseTool, handoff]);

  const beginDrag = (event: ReactPointerEvent, drag: Drag) => {
    dragRef.current = drag;
    setDragMode(drag.mode);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const newShape = (point: Point): Shape | null => {
    const box = { x1: point.x, y1: point.y, x2: point.x, y2: point.y };
    switch (tool) {
      case "rect": return { kind: "rect", ...box, color: options.color, width: options.stroke * dpr, fill: options.rectFill, radius: options.rectRounded ? 8 * dpr : 0 };
      case "ellipse": return { kind: "ellipse", ...box, color: options.color, width: options.stroke * dpr, fill: options.ellipseFill };
      case "arrow": return { kind: "arrow", ...box, color: options.color, width: options.stroke * dpr };
      case "pen": return { kind: "pen", points: [point.x, point.y], color: options.color, width: options.stroke * dpr };
      case "mosaic": {
        const size = options.mosaicSize * (options.mosaicMode === "pixel" ? 5 : 10) * dpr;
        return { kind: "mosaic", ...box, mode: options.mosaicMode, size,
          ...(options.mosaicRect ? {} : { points: [point.x, point.y], width: options.stroke * 5 * dpr }) };
      }
      case "highlight": return { kind: "highlight", ...box, mode: options.highlightMode, size: 8 * dpr };
      default: return null;
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!session || busy) return;
    if (event.button !== 0) return;
    const point = toImage(event);
    setPointer(point);
    if (text) { commitText(); return; }
    if (popover && tool === null) setPopover(false);
    if (!selection) { beginDrag(event, { mode: "create", start: point }); setSelection(rectFromPoints(point, point)); return; }
    if (tool === "pipette") { copyColor(point); return; }
    const inside = contains(selection, point);
    if (tool && inside) {
      if (tool === "text") { setText({ x: point.x, y: point.y, value: "" }); return; }
      if (tool === "number") {
        const value = shapes.filter((shape) => shape.kind === "number").length + 1;
        setShapes((items) => [...items, { kind: "number", x: point.x, y: point.y, value, color: options.color, size: options.numberSize * dpr }]);
        return;
      }
      const shape = newShape(point);
      if (shape) { draftRef.current = shape; setDraft(shape); beginDrag(event, { mode: "draw" }); }
      return;
    }
    if (tool) return;
    if (inside) { beginDrag(event, { mode: "move", start: point, origin: selection }); return; }
    if (!shapes.length) { beginDrag(event, { mode: "create", start: point }); setSelection(rectFromPoints(point, point)); }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!session) return;
    const point = toImage(event);
    setPointer(point);
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.mode === "create") setSelection(rectFromPoints(drag.start, point));
    else if (drag.mode === "move") setSelection(moveRect(drag.origin, point.x - drag.start.x, point.y - drag.start.y, width, height));
    else if (drag.mode === "resize") setSelection(resizeRect(drag.origin, drag.handle, point, width, height));
    else if (drag.mode === "draw" && selection) {
      const shape = draftRef.current;
      if (!shape) return;
      const bounded = clampPoint(point, selection);
      let next: Shape = shape;
      if (shape.kind === "pen") {
        const last = shape.points.length - 2;
        if (Math.hypot(shape.points[last] - bounded.x, shape.points[last + 1] - bounded.y) < dpr) return;
        next = { ...shape, points: [...shape.points, bounded.x, bounded.y] };
      } else if (shape.kind === "mosaic" && shape.points) {
        const last = shape.points.length - 2;
        if (Math.hypot(shape.points[last] - bounded.x, shape.points[last + 1] - bounded.y) < dpr) return;
        next = { ...shape, points: [...shape.points, bounded.x, bounded.y] };
      } else if ("x2" in shape) next = { ...shape, x2: bounded.x, y2: bounded.y };
      draftRef.current = next;
      setDraft(next);
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragMode(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (drag.mode === "create") {
      const point = toImage(event);
      const rect = rectFromPoints(drag.start, point);
      if (rect.width < 4 || rect.height < 4) {
        setSelection(snapTarget(point));
      } else setSelection(rect);
    } else if (drag.mode === "resize" || drag.mode === "move") {
      setSelection((rect) => (rect && rect.width >= 1 && rect.height >= 1 ? rect : drag.mode === "move" ? drag.origin : drag.origin));
    } else if (drag.mode === "draw") {
      const shape = draftRef.current;
      draftRef.current = null;
      setDraft(null);
      if (shape && shapeIsVisible(shape)) setShapes((items) => [...items, shape]);
    }
  };

  const onContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    if (!session || busy || dragRef.current) return;
    if (text) { commitText(); return; }
    if (tool) { setTool(null); setPopover(false); return; }
    if (!selection) { cancel(); return; }
    if (!shapes.length) { setSelection(null); setTool(null); setPopover(false); }
  };

  const monitors = session?.monitors ?? [];
  const snapTarget = (point: Point): ScreenRect => {
    return windowAt(session?.windows ?? [], monitors, point, width, height) ?? { x: 0, y: 0, width, height };
  };
  const hoverTarget = !selection && pointer ? snapTarget(pointer) : null;
  const hoverCss = hoverTarget ? { x: css(hoverTarget.x), y: css(hoverTarget.y), width: css(hoverTarget.width), height: css(hoverTarget.height) } : null;
  const anchor = selection ? { x: selection.x + Math.max(0, selection.width - 1), y: selection.y + Math.max(0, selection.height - 1) } : pointer;
  const boundsImage = (anchor && monitorAt(monitors, anchor)) ?? { x: 0, y: 0, width, height };
  const bounds = { x: css(boundsImage.x), y: css(boundsImage.y), width: css(boundsImage.width), height: css(boundsImage.height) };
  const selectionCss = selection ? { x: css(selection.x), y: css(selection.y), width: css(selection.width), height: css(selection.height) } : null;
  const showToolbar = !!selectionCss && dragMode !== "create" && selection!.width > 0 && selection!.height > 0;
  const toolbarPosition = selectionCss ? placeToolbar(selectionCss, toolbarSize, bounds) : null;
  const activeButton = tool ? buttonRefs.current.get(tool) : null;
  const popoverTop = toolbarPosition ? toolbarPosition.top + toolbarSize.height + 6 : 0;
  const popoverFlip = toolbarPosition && popoverTop + popoverSize.height > bounds.y + bounds.height;
  const hoveredButton = hovered ? buttonRefs.current.get(hovered) : null;
  const tipAbove = toolbarPosition ? toolbarPosition.top - 34 >= bounds.y : false;
  const showMagnifier = !!pointer && !overToolbar && !text && (!selection || dragMode === "create" || dragMode === "resize" || tool === "pipette");
  const pixel = pointer ? pixelAt(pointer) : null;

  useLayoutEffect(() => {
    const canvas = magnifierRef.current;
    const source = bgRef.current;
    if (!canvas || !source || !pixel || !showMagnifier) return;
    const size = Math.round(120 * dpr);
    if (canvas.width !== size) { canvas.width = size; canvas.height = Math.round(90 * dpr); }
    const context = canvas.getContext("2d")!;
    const columns = 15;
    const rows = Math.round(columns * canvas.height / canvas.width);
    const cell = canvas.width / columns;
    context.imageSmoothingEnabled = false;
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, pixel.x - (columns - 1) / 2, pixel.y - (rows - 1) / 2, columns, rows, 0, 0, canvas.width, rows * cell);
    const cx = ((columns - 1) / 2) * cell;
    const cy = ((rows - 1) / 2) * cell;
    context.fillStyle = "rgb(22 119 255 / 0.28)";
    context.fillRect(0, cy, canvas.width, cell);
    context.fillRect(cx, 0, cell, canvas.height);
    context.strokeStyle = "#fff";
    context.lineWidth = Math.max(1, dpr);
    context.strokeRect(cx, cy, cell, cell);
  });

  if (!session) return <div className="shot-root" data-empty="true"><canvas ref={bgRef} className="shot-bg" /></div>;

  const hoverInside = pointer && selection && contains(selection, pointer);
  const cursor = !selection || dragMode === "create" ? "crosshair"
    : dragMode === "move" ? "move"
    : tool === "text" ? (hoverInside ? "text" : "default")
    : tool ? (tool === "pipette" || hoverInside ? "crosshair" : "default")
    : hoverInside ? "move" : shapes.length ? "default" : "crosshair";
  const toolInfo = TOOLS.find((item) => item.id === tool);
  const magnifierLeft = pointer ? (css(pointer.x) + 20 + 128 > bounds.x + bounds.width ? css(pointer.x) - 20 - 128 : css(pointer.x) + 20) : 0;
  const magnifierTop = pointer ? (css(pointer.y) + 20 + 172 > bounds.y + bounds.height ? css(pointer.y) - 20 - 172 : css(pointer.y) + 20) : 0;
  const showSize = !!selectionCss && (dragMode === "create" || dragMode === "resize" || dragMode === "move");

  const optionDots = (items: typeof STROKES, value: number, onChange: (value: number) => void, label: string) => <div className="shot-option-group" role="radiogroup" aria-label={label}>
    {items.map((item) => <button key={item.value} type="button" role="radio" aria-checked={value === item.value} aria-label={`${label}${item.name}`} title={item.name} className="shot-dot-button" onClick={() => onChange(item.value)}><span className="shot-dot" style={{ width: item.dot, height: item.dot }} /></button>)}
  </div>;
  const colorPicker = <div className="shot-option-group" role="radiogroup" aria-label="颜色">
    {COLORS.map((color) => <button key={color.value} type="button" role="radio" aria-checked={options.color === color.value} aria-label={color.name} title={color.name} className="shot-swatch" style={{ background: color.value }} onClick={() => setOptions((value) => ({ ...value, color: color.value }))} />)}
  </div>;
  const segment = <Value extends string | boolean>(items: { value: Value; label: string }[], value: Value, onChange: (value: Value) => void, label: string) => <div className="shot-segment" role="radiogroup" aria-label={label}>
    {items.map((item) => <button key={String(item.value)} type="button" role="radio" aria-checked={value === item.value} onClick={() => onChange(item.value)}>{item.label}</button>)}
  </div>;
  const set = (patch: Partial<Options>) => setOptions((value) => ({ ...value, ...patch }));
  const toolOptions = () => {
    switch (tool) {
      case "rect": return <>{segment([{ value: false, label: "描边" }, { value: true, label: "填充" }], options.rectFill, (rectFill) => set({ rectFill }), "矩形样式")}{segment([{ value: false, label: "直角" }, { value: true, label: "圆角" }], options.rectRounded, (rectRounded) => set({ rectRounded }), "矩形边角")}{!options.rectFill && optionDots(STROKES, options.stroke, (stroke) => set({ stroke }), "线宽")}<span className="shot-sep" />{colorPicker}</>;
      case "ellipse": return <>{segment([{ value: false, label: "描边" }, { value: true, label: "填充" }], options.ellipseFill, (ellipseFill) => set({ ellipseFill }), "圆形样式")}{!options.ellipseFill && optionDots(STROKES, options.stroke, (stroke) => set({ stroke }), "线宽")}<span className="shot-sep" />{colorPicker}</>;
      case "arrow": case "pen": return <>{optionDots(STROKES, options.stroke, (stroke) => set({ stroke }), "线宽")}<span className="shot-sep" />{colorPicker}</>;
      case "mosaic": return <>{segment([{ value: "pixel" as const, label: "马赛克" }, { value: "blur" as const, label: "模糊" }], options.mosaicMode, (mosaicMode) => set({ mosaicMode }), "马赛克样式")}{optionDots(STROKES, options.stroke, (stroke) => set({ stroke }), "笔触宽度")}<span className="shot-sep" />{segment([{ value: false, label: "画笔" }, { value: true, label: "矩形" }], options.mosaicRect, (mosaicRect) => set({ mosaicRect }), "马赛克范围")}<label className="shot-range-option">像素<input aria-label="马赛克像素大小" type="range" min="1" max="10" value={options.mosaicSize} onChange={(event) => set({ mosaicSize: Number(event.target.value) })} /><span>{options.mosaicSize}</span></label></>;
      case "highlight": return <>{segment([{ value: "dim" as const, label: "变暗" }, { value: "blur" as const, label: "模糊" }], options.highlightMode, (highlightMode) => set({ highlightMode }), "背景效果")}<span className="shot-option-hint">框选的区域保持清晰</span></>;
      case "text": return <>{optionDots(TEXT_SIZES, options.textSize, (textSize) => set({ textSize }), "字号")}<span className="shot-sep" />{colorPicker}</>;
      case "number": return <>{optionDots(NUMBER_SIZES, options.numberSize, (numberSize) => set({ numberSize }), "大小")}<span className="shot-sep" />{colorPicker}</>;
      default: return null;
    }
  };

  const toolbarButton = (id: string, name: string, Icon: LucideIcon, onClick: () => void, extra: { pressed?: boolean; disabled?: boolean; tip?: string } = {}) => <button key={id} type="button" className="shot-tool"
    ref={(element) => { if (element) buttonRefs.current.set(id, element); else buttonRefs.current.delete(id); }}
    aria-label={name} aria-pressed={extra.pressed} disabled={extra.disabled || busy}
    onPointerEnter={() => setHovered(id)} onPointerLeave={() => setHovered((value) => (value === id ? null : value))}
    onClick={onClick}><Icon size={20} strokeWidth={1.9} /></button>;
  const tipText = hovered ? ({
    explain: "解释 J", translate: "翻译 F", scroll: "长截图 C", wrap: "带壳截图 K", pin: "贴图 R", undo: "撤销 Ctrl+Z", save: "另存为 S", cancel: "退出 Esc", done: "复制并按设置自动保存 Enter",
  } as Record<string, string>)[hovered] ?? (() => { const item = TOOLS.find((entry) => entry.id === hovered); return item ? `${item.name}${item.key ? ` ${item.key}` : ""}` : ""; })() : "";

  return <div className="shot-root" style={{ cursor }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
    onMouseDown={(event) => { if (!(event.target as HTMLElement).closest("textarea,input,button")) event.preventDefault(); }}
    onPointerLeave={() => { if (!dragRef.current) setPointer(null); }} onContextMenu={onContextMenu}>
    <canvas ref={bgRef} className="shot-bg" style={{ width: css(width), height: css(height) }} />
    {!selectionCss && !hoverCss && <div className="shot-dim" style={{ background: DIM }} />}
    {hoverCss && <div className="shot-selection" style={{ left: hoverCss.x, top: hoverCss.y, width: hoverCss.width, height: hoverCss.height, boxShadow: `0 0 0 40000px ${DIM}` }}>
      <span className="shot-frame" /><span className="shot-size" data-inside={hoverCss.y < 30}>{hoverTarget!.width} × {hoverTarget!.height}</span>
    </div>}
    {selectionCss && <div className="shot-selection" style={{ left: selectionCss.x, top: selectionCss.y, width: selectionCss.width, height: selectionCss.height, boxShadow: `0 0 0 40000px ${DIM}` }}>
      <canvas ref={workRef} className="shot-work" hidden={!visibleShapes.length} />
      <span className="shot-frame" />
      {dragMode !== "create" && HANDLES.map((handle) => {
        const point = handlePoint({ x: 0, y: 0, width: selectionCss.width, height: selectionCss.height }, handle);
        return <span key={handle} className="shot-handle" style={{ left: point.x, top: point.y, cursor: HANDLE_CURSORS[handle] }}
          onPointerDown={(event) => { if (event.button !== 0 || busy) return; event.stopPropagation(); if (text) { commitText(); return; } beginDrag(event, { mode: "resize", handle, origin: selection! }); }}
          onPointerMove={onPointerMove} onPointerUp={onPointerUp} />;
      })}
      {showSize && <span className="shot-size" data-inside={selectionCss.y < 30}>{selection!.width} × {selection!.height}</span>}
    </div>}
    {text && <textarea className="shot-text-input" autoFocus aria-label="输入标注文字" value={text.value}
      style={{ left: css(text.x), top: css(text.y), color: options.color, fontSize: options.textSize, lineHeight: TEXT_LINE_HEIGHT, fontFamily: TEXT_FONT }}
      onChange={(event) => setText({ ...text, value: event.target.value })}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || (event.key === "Enter" && event.ctrlKey)) { event.preventDefault(); commitText(); }
      }} />}
    {showToolbar && toolbarPosition && <div ref={toolbarRef} className="shot-toolbar" role="toolbar" aria-label="截图工具"
      style={{ left: toolbarPosition.left, top: toolbarPosition.top, maxWidth: Math.max(60, bounds.width - 16) }}
      onPointerDown={(event) => event.stopPropagation()} onPointerEnter={() => setOverToolbar(true)} onPointerLeave={() => { setOverToolbar(false); setHovered(null); }} onContextMenu={(event) => event.stopPropagation()}>
      {TOOLS.map((item) => toolbarButton(item.id, item.name, item.icon, () => chooseTool(item.id), { pressed: tool === item.id }))}
      <span className="shot-divider" />
      {toolbarButton("scroll", "长截图", ScrollText, () => handoff("scroll"))}
      {toolbarButton("wrap", "带壳截图", MonitorSmartphone, () => handoff("wrap"))}
      {toolbarButton("pin", "贴图", Pin, () => void finish("pin"))}
      {toolbarButton("translate", "翻译", Languages, () => void finish("translate"))}
      {toolbarButton("explain", "解释", FileQuestion, () => void finish("explain"))}
      <span className="shot-divider" />
      {toolbarButton("undo", "撤销", Undo2, undo, { disabled: !shapes.length })}
      {toolbarButton("save", "保存", Download, () => void finish("save"))}
      {toolbarButton("cancel", "退出", X, cancel)}
      {toolbarButton("done", "完成", Check, () => void finish("copy"))}
    </div>}
    {showToolbar && toolbarPosition && popover && toolInfo && activeButton && <div ref={popoverRef} className="shot-popover" role="dialog" aria-label={`${toolInfo.name}设置`}
      style={{ left: clamp(toolbarPosition.left + activeButton.offsetLeft - 6, bounds.x + 8, Math.max(bounds.x + 8, bounds.x + bounds.width - 8 - popoverSize.width)), top: popoverFlip ? toolbarPosition.top - 6 - popoverSize.height : popoverTop }}
      onPointerDown={(event) => event.stopPropagation()} onPointerEnter={() => setOverToolbar(true)} onPointerLeave={() => setOverToolbar(false)} onContextMenu={(event) => event.stopPropagation()}>
      <span className="shot-popover-title">{toolInfo.name}</span>
      {toolInfo.key && <><span className="shot-sep" /><span className="shot-key" title="快捷键"><Keyboard size={16} strokeWidth={1.9} /><kbd>{toolInfo.key}</kbd></span></>}
      <span className="shot-sep" />
      {toolOptions()}
    </div>}
    {showToolbar && toolbarPosition && hoveredButton && tipText && <span className="shot-tip" role="tooltip"
      style={{ left: toolbarPosition.left + hoveredButton.offsetLeft + hoveredButton.offsetWidth / 2, top: tipAbove ? toolbarPosition.top - 30 : toolbarPosition.top + toolbarSize.height + (popover ? 52 : 6) }}>{tipText}</span>}
    {showMagnifier && pixel && <div className="shot-magnifier" style={{ left: magnifierLeft, top: magnifierTop }} aria-hidden="true">
      <canvas ref={magnifierRef} />
      <div className="shot-magnifier-info">
        <span>{pixel.x}, {pixel.y}</span>
        <span><i className="shot-magnifier-swatch" style={{ background: hex(pixel.red, pixel.green, pixel.blue) }} />{hex(pixel.red, pixel.green, pixel.blue)}</span>
        <span>RGB {pixel.red}, {pixel.green}, {pixel.blue}</span>
        {tool === "pipette" && <span className="shot-magnifier-hint">单击复制 HEX</span>}
      </div>
    </div>}
    {toast && <div className="shot-toast" role={toast.error ? "alert" : "status"} data-error={toast.error} style={{ left: bounds.x + bounds.width / 2, top: bounds.y + 24 }}>{toast.text}</div>}
  </div>;
}
