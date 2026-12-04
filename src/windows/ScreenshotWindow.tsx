import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { ArrowRight, Check, Circle, Download, FileQuestion, Grid2X2, Languages, ListOrdered, MonitorSmartphone, MoveUpRight, Pencil, Pin, Pipette, QrCode, ScrollText, Square, SquareSquare, Type, Undo2, X, type LucideIcon } from "lucide-react";
import { ScreenshotOptions } from "../components/ScreenshotOptions";
import { StatusToast } from "../components/StatusToast";
import { api, createRequestId, type AppSettings, type ScreenRect, type ScreenshotAction, type ScreenshotQrCode, type ScreenshotSession } from "../lib/tauri";
import { normalizeSettings } from "../lib/selection";
import { HANDLES, TEXT_FONT, TEXT_LINE_HEIGHT, clamp, clampPoint, clearScreenshotEffects, commitEdit, contains, drawScene, emptyEditor, handlePoint, hex, hitShape, monitorAt, moveRect, moveShape, numberTextRect, placeToolbar, rectFromPoints, renderRegion, resizeRect, resizeShape, shapeBounds, shapeIsVisible, squareEnd, undoEdit, windowAt, type EditorState, type Handle, type Point, type Shape, type Tool } from "../lib/screenshot";
import { applyShapeOptions, ARROW_DASHES, DEFAULT_SCREENSHOT_OPTIONS, optionsForShape, SCREENSHOT_SHORTCUT_LABELS, SCREENSHOT_SHORTCUTS, shortcutLabel, type ScreenshotOptions as Options } from "../lib/screenshotTools";

const TOOLS: { id: Tool; name: string; icon: LucideIcon }[] = [
  { id: "rect", name: "矩形", icon: Square }, { id: "ellipse", name: "圆形", icon: Circle },
  { id: "arrow", name: "箭头", icon: MoveUpRight }, { id: "pen", name: "画笔", icon: Pencil },
  { id: "mosaic", name: "马赛克", icon: Grid2X2 }, { id: "text", name: "文字", icon: Type },
  { id: "highlight", name: "高亮", icon: SquareSquare }, { id: "number", name: "序号", icon: ListOrdered },
  { id: "pipette", name: "取色", icon: Pipette },
];
const CURSORS: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };
const DIM = "rgb(0 0 0 / .3)";
type Drag =
  | { mode: "create"; start: Point }
  | { mode: "move"; start: Point; origin: ScreenRect }
  | { mode: "resize"; handle: Handle; origin: ScreenRect }
  | { mode: "draw"; start: Point; points: number[] }
  | { mode: "object"; start: Point; shape: Shape; part: "body" | "callout"; before: Shape[] }
  | { mode: "object-resize"; handle: Handle; shape: Shape; origin: ScreenRect; before: Shape[] }
  | { mode: "arrow-end"; shape: Extract<Shape, { kind: "arrow" }>; endpoint: "start" | "end"; before: Shape[] }
  | { mode: "toolbar"; start: Point; origin: Point };
interface TextDraft { shape: Extract<Shape, { kind: "text" | "number" }>; value: string; before: Shape[] }

export function ScreenshotWindow() {
  const bgRef = useRef<HTMLCanvasElement>(null), workRef = useRef<HTMLCanvasElement>(null), magnifierRef = useRef<HTMLCanvasElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null), popoverRef = useRef<HTMLDivElement>(null), buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const pixelsRef = useRef<Uint8ClampedArray | null>(null), loadingRef = useRef(0), busyRef = useRef(false);
  const sourceScale = useRef<number | null>(null);
  const dragRef = useRef<Drag | null>(null), draftRef = useRef<Shape | null>(null), textRef = useRef<TextDraft | null>(null);
  const editorRef = useRef<EditorState>(emptyEditor()), optionsRef = useRef<Options>({ ...DEFAULT_SCREENSHOT_OPTIONS });
  const parameterBefore = useRef<Shape[] | null>(null), nextNumber = useRef(1), hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [session, setSession] = useState<ScreenshotSession | null>(null), [settings, setSettings] = useState<AppSettings | null>(null);
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1), [selection, setSelection] = useState<ScreenRect | null>(null);
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [editor, setEditor] = useState<EditorState>(emptyEditor), [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragMode, setDragMode] = useState<Drag["mode"] | null>(null), [draft, setDraft] = useState<Shape | null>(null);
  const [tool, setTool] = useState<Tool | null>(null), [popover, setPopover] = useState(false);
  const [options, setOptions] = useState<Options>({ ...DEFAULT_SCREENSHOT_OPTIONS }), [text, setText] = useState<TextDraft | null>(null);
  const [pointer, setPointer] = useState<Point | null>(null), [overToolbar, setOverToolbar] = useState(false), [hovered, setHovered] = useState<string | null>(null);
  const [toolbarSize, setToolbarSize] = useState({ width: 910, height: 44 }), [popoverSize, setPopoverSize] = useState({ width: 400, height: 44 });
  const [toolbarPoint, setToolbarPoint] = useState<Point | null>(null), [editingShortcut, setEditingShortcut] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null), [busy, setBusy] = useState(false);
  const [qrCodes, setQrCodes] = useState<ScreenshotQrCode[]>([]), [qrOverlay, setQrOverlay] = useState(false);
  const qrGeneration = useRef(0), qrRunning = useRef(false), qrPending = useRef<{ id: number; rect: ScreenRect; generation: number } | null>(null);
  const shapes = editor.shapes, selected = shapes.find(shape => shape.id === selectedId) ?? null;
  const width = session?.width ?? 0, height = session?.height ?? 0;

  const updateEditor = useCallback((value: EditorState) => { editorRef.current = value; setEditor(value); }, []);
  const preview = useCallback((value: Shape[]) => updateEditor({ ...editorRef.current, shapes: value }), [updateEditor]);
  const commit = useCallback((value: Shape[], before = editorRef.current.shapes) => updateEditor(commitEdit(editorRef.current, value, before)), [updateEditor]);
  const updateOptions = useCallback((value: Options) => { optionsRef.current = value; setOptions(value); }, []);
  const updateText = useCallback((value: TextDraft | null) => { textRef.current = value; setText(value); }, []);
  const reset = useCallback((id?: number) => {
    if (id !== undefined && loadingRef.current !== id) return;
    dragRef.current = null; draftRef.current = null; busyRef.current = false; pixelsRef.current = null; loadingRef.current = 0;
    parameterBefore.current = null; nextNumber.current = 1; qrGeneration.current++; qrPending.current = null; sourceScale.current = null;
    updateEditor(emptyEditor()); updateText(null);
    setSession(null); setSelection(null); setSelectedId(null); setDragMode(null); setDraft(null); setTool(null); setPopover(false);
    setPointer(null); setOverToolbar(false); setHovered(null); setToast(null); setBusy(false); setToolbarPoint(null); setQrCodes([]); setQrOverlay(false);
    for (const canvas of [bgRef.current, workRef.current, magnifierRef.current]) if (canvas) { clearScreenshotEffects(canvas); canvas.width = 0; canvas.height = 0; }
  }, [updateEditor, updateText]);
  const start = useCallback(async (info: ScreenshotSession) => {
    if (loadingRef.current === info.id) return;
    loadingRef.current = info.id;
    try {
      const pixels = new Uint8ClampedArray(await api.getScreenshotImage(info.id));
      if (loadingRef.current !== info.id) return;
      if (pixels.length !== info.width * info.height * 4) throw new Error("截图数据不完整");
      const canvas = bgRef.current!; canvas.width = info.width; canvas.height = info.height;
      clearScreenshotEffects(canvas);
      canvas.getContext("2d")!.putImageData(new ImageData(pixels, info.width, info.height), 0, 0);
      pixelsRef.current = pixels; draftRef.current = null; nextNumber.current = 1; sourceScale.current = info.scaleFactor ?? null;
      const initialSelection = info.initial ?? (info.selectHoveredWindow && info.cursor ? windowAt(info.windows, info.monitors, { x: info.cursor[0], y: info.cursor[1] }, info.width, info.height) : null);
      flushSync(() => {
        updateEditor(emptyEditor()); updateText(null); setSelectedId(null); setSelection(initialSelection); setDraft(null); setTool(null); setPopover(false);
        setToast(null); setToolbarPoint(null); setQrCodes([]); setQrOverlay(false); setPointer(info.cursor ? { x: info.cursor[0], y: info.cursor[1] } : null); setDpr(info.scaleFactor ?? (window.devicePixelRatio || 1)); setSession(info);
      });
      await api.screenshotReady(info.id);
    } catch (error) { if (loadingRef.current !== info.id) return; console.error(error); void api.cancelScreenshot(info.id).catch(() => undefined); reset(); }
  }, [reset, updateEditor, updateText]);

  useEffect(() => {
    document.body.classList.add("screenshot-body");
    const listeners = [listen<ScreenshotSession>("screenshot:start", event => void start(event.payload)), listen<number>("screenshot:end", event => reset(event.payload)), listen<AppSettings>("settings:updated", event => setSettings(normalizeSettings(event.payload)))];
    void api.getSettings().then(value => setSettings(normalizeSettings(value))).catch(() => undefined);
    void Promise.all(listeners).then(() => api.lazyWindowReady())
      .then(() => api.getScreenshotSession()).then(info => { if (info) void start(info); }).catch(() => undefined);
    const resize = () => { setDpr(sourceScale.current ?? (window.devicePixelRatio || 1)); setViewport({ width: window.innerWidth, height: window.innerHeight }); }; window.addEventListener("resize", resize);
    return () => { document.body.classList.remove("screenshot-body"); window.removeEventListener("resize", resize); qrGeneration.current++; qrPending.current = null; if (hoverTimer.current) clearTimeout(hoverTimer.current); listeners.forEach(listener => void listener.then(unlisten => unlisten())); };
  }, [start, reset]);
  useEffect(() => { setToolbarPoint(null); }, [selection?.x, selection?.y, selection?.width, selection?.height]);
  useLayoutEffect(() => {
    const canvas = workRef.current, source = bgRef.current;
    if (!canvas || !source || !selection?.width || !selection.height) return;
    canvas.width = selection.width; canvas.height = selection.height;
    const visible = shapes.filter(shape => shape.id !== text?.shape.id || shape.kind === "number").map(shape => shape.kind === "number" && shape.id === text?.shape.id ? { ...shape, text: text?.value ?? "" } : shape);
    drawScene(canvas.getContext("2d")!, source, selection, draft ? [...visible, draft] : visible);
  }, [selection, shapes, draft, text]);
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current, panel = popoverRef.current;
    if (toolbar && (toolbar.offsetWidth !== toolbarSize.width || toolbar.offsetHeight !== toolbarSize.height)) setToolbarSize({ width: toolbar.offsetWidth, height: toolbar.offsetHeight });
    if (panel && (panel.offsetWidth !== popoverSize.width || panel.offsetHeight !== popoverSize.height)) setPopoverSize({ width: panel.offsetWidth, height: panel.offsetHeight });
  });
  const drainQr = useCallback(async () => {
    if (qrRunning.current) return; qrRunning.current = true;
    try {
      while (qrPending.current) {
        const request = qrPending.current; qrPending.current = null;
        try { const codes = await api.detectScreenshotQr(request.id, request.rect); if (request.generation === qrGeneration.current) setQrCodes(codes); }
        catch { if (request.generation === qrGeneration.current) setQrCodes([]); }
      }
    } finally { qrRunning.current = false; }
  }, []);
  useEffect(() => {
    const generation = ++qrGeneration.current; qrPending.current = null; setQrCodes([]); setQrOverlay(false);
    if (!session || !selection?.width || !selection.height || dragMode === "create" || dragMode === "resize" || dragMode === "move") return;
    const timer = setTimeout(() => { qrPending.current = { id: session.id, rect: selection, generation }; void drainQr(); }, 180);
    return () => clearTimeout(timer);
  }, [session, selection, dragMode === "create" || dragMode === "resize" || dragMode === "move", drainQr]);
  const offset = session?.initial ? { x: (viewport.width - width / dpr) / 2, y: 32 } : { x: 0, y: 0 };
  const toImage = (event: { clientX: number; clientY: number }): Point => ({ x: clamp((event.clientX - offset.x) * dpr, 0, width), y: clamp((event.clientY - offset.y) * dpr, 0, height) });
  const css = (value: number) => value / dpr;
  const pixelAt = (point: Point) => {
    const pixels = pixelsRef.current; if (!pixels || !width) return null;
    const left = clamp(Math.floor(point.x), 0, width - 1), top = clamp(Math.floor(point.y), 0, height - 1), offset = (top * width + left) * 4;
    return { x: left, y: top, red: pixels[offset], green: pixels[offset + 1], blue: pixels[offset + 2] };
  };
  const commitText = useCallback(() => {
    const pending = textRef.current; if (!pending) return editorRef.current.shapes;
    const shape = pending.shape.kind === "text" ? { ...pending.shape, text: pending.value.replace(/\s+$/, "") } : { ...pending.shape, text: pending.value.trim() };
    const others = editorRef.current.shapes.filter(item => item.id !== shape.id);
    const result = shapeIsVisible(shape) ? (editorRef.current.shapes.some(item => item.id === shape.id) ? editorRef.current.shapes.map(item => item.id === shape.id ? shape : item) : [...others, shape]) : others;
    updateText(null); commit(result, pending.before); return result;
  }, [commit, updateText]);
  const cancel = useCallback(() => { if (!session) return; void api.cancelScreenshot(session.id).catch(() => undefined); reset(); }, [session, reset]);
  const finish = useCallback(async (action: ScreenshotAction, rect = selection) => {
    const source = bgRef.current; if (!session || !rect?.width || !rect.height || !source || busyRef.current) return;
    const finalShapes = commitText(); busyRef.current = true; setBusy(true); setSelectedId(null);
    try {
      const started = performance.now();
      const original = finalShapes.length === 0;
      const pixels = original ? new Uint8Array() : renderRegion(source, rect, finalShapes);
      await api.finishScreenshot(session.id, action, rect, pixels, original, performance.now() - started);
      reset(session.id);
    }
    catch (error) { if (loadingRef.current !== session.id) return; busyRef.current = false; setBusy(false); setToast({ text: String(error), error: true }); }
  }, [session, selection, commitText, reset]);
  const undo = useCallback(() => {
    commitText(); const next = undoEdit(editorRef.current); updateEditor(next); setSelectedId(null);
    const highlight = [...next.shapes].reverse().find(shape => shape.kind === "highlight");
    if (highlight?.kind === "highlight") updateOptions({ ...optionsRef.current, highlightOpacity: highlight.opacity ?? .5, highlightBlur: (highlight.blur ?? 0) / dpr / 10 });
  }, [commitText, updateEditor, updateOptions, dpr]);
  const handoff = useCallback((target: "scroll" | "wrap") => {
    if (!session || session.initial || busyRef.current) return; busyRef.current = true; setBusy(true);
    void api.screenshotHandoff(session.id, target, target === "scroll" ? selection : null).then(() => reset(session.id)).catch(error => { if (loadingRef.current !== session.id) return; busyRef.current = false; setBusy(false); setToast({ text: String(error), error: true }); });
  }, [session, selection, reset]);
  const chooseTool = (next: Tool) => { commitText(); setSelectedId(null); setTool(next); setPopover(next !== "pipette"); setQrOverlay(false); if (next === "number") updateOptions({ ...optionsRef.current, numberValue: nextNumber.current }); };
  const savePreference = async (patch: Partial<AppSettings>) => { try { const latest = await api.getSettings(); const saved = await api.saveSettings({ ...latest, ...patch }); setSettings(normalizeSettings(saved)); } catch (error) { setToast({ text: String(error), error: true }); } };
  const colorFormat = settings?.screenshotColorFormat ?? "hex";
  const copyColor = async (point: Point) => {
    const pixel = pixelAt(point); if (!pixel) return;
    const value = colorFormat === "hex" ? hex(pixel.red, pixel.green, pixel.blue) : `rgb(${pixel.red}, ${pixel.green}, ${pixel.blue})`;
    try { await api.copyText(value); cancel(); } catch (error) { setToast({ text: String(error), error: true }); }
  };
  const openQr = async (code?: ScreenshotQrCode) => {
    const codes = code ? [code] : qrCodes; if (!codes.length) return;
    if (codes.length > 1 && !code && settings?.screenshotQrAutoOpen !== false) { setQrOverlay(value => !value); return; }
    try { if (settings?.screenshotQrAutoOpen !== false && /^https?:\/\//i.test(codes[0].content)) await api.openExternal(codes[0].content); else await api.openQrResult(codes); cancel(); }
    catch (error) { setToast({ text: String(error), error: true }); }
  };
  const patchOptions = (patch: Partial<Options>) => {
    const next = { ...optionsRef.current, ...patch }; updateOptions(next);
    if (patch.numberValue !== undefined) nextNumber.current = selected ? Math.max(nextNumber.current, patch.numberValue + 1) : patch.numberValue;
    if (textRef.current) { updateText({ ...textRef.current, shape: applyShapeOptions(textRef.current.shape, next, dpr) as TextDraft["shape"] }); return; }
    const backgroundChange = patch.highlightOpacity !== undefined || patch.highlightBlur !== undefined;
    if (!selectedId && !backgroundChange) return;
    const nextShapes = editorRef.current.shapes.map(shape => shape.id === selectedId ? applyShapeOptions(shape, next, dpr) : backgroundChange && shape.kind === "highlight" ? { ...shape, opacity: next.highlightOpacity, blur: next.highlightBlur * 10 * dpr } : shape);
    if (parameterBefore.current) preview(nextShapes); else commit(nextShapes);
  };
  const endParameter = () => { const before = parameterBefore.current; parameterBefore.current = null; if (before) commit(editorRef.current.shapes, before); };
  const selectShape = (shape: Shape) => { setSelectedId(shape.id ?? null); setTool(shape.kind); setPopover(true); setQrOverlay(false); updateOptions(optionsForShape(optionsRef.current, shape, dpr)); };
  const openText = (shape: TextDraft["shape"], before = editorRef.current.shapes) => { selectShape(shape); updateText({ shape, value: shape.text ?? "", before }); };
  const shortcuts = { ...SCREENSHOT_SHORTCUTS, ...settings?.screenshotToolShortcuts };

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!session || event.isComposing || (event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) return;
      if (event.key === "Escape") { event.preventDefault(); if (popover) setPopover(false); else cancel(); return; }
      if (event.key === "Shift" && (!selection || tool === "pipette")) { event.preventDefault(); void savePreference({ screenshotColorFormat: colorFormat === "hex" ? "rgb" : "hex" }); return; }
      if ((event.ctrlKey || event.metaKey) && !event.altKey) { if (event.code === "KeyZ") { event.preventDefault(); undo(); } else if (event.code === "KeyC") { event.preventDefault(); void finish("copy"); } return; }
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || dragRef.current) return;
      if ((!selection || tool === "pipette") && event.code === "KeyQ" && pointer) { event.preventDefault(); void copyColor(pointer); return; }
      if (!selection) return;
      if (event.key === "Backspace" && selectedId) { event.preventDefault(); commit(shapes.filter(shape => shape.id !== selectedId)); setSelectedId(null); return; }
      if (selectedId) return;
      const command = Object.keys(shortcuts).find(key => shortcuts[key] === event.code); if (!command) return;
      event.preventDefault();
      if (TOOLS.some(item => item.id === command)) chooseTool(command as Tool);
      else if (command === "scroll" || command === "wrap") handoff(command);
      else if (command === "qrcode") void openQr();
      else void finish(command as ScreenshotAction);
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  });
  useEffect(() => {
    const wheel = (event: WheelEvent) => {
      if (!selected || textRef.current || (event.target as HTMLElement).closest(".shot-toolbar,.shot-popover,.shot-tip")) return;
      event.preventDefault(); const direction = event.deltaY < 0 ? 1 : -1;
      const step = (values: number[], value: number) => values[clamp(values.indexOf(value) + direction, 0, values.length - 1)];
      if (selected.kind === "text") patchOptions({ textSize: step([14, 24, 36], options.textSize) });
      else if (selected.kind === "mosaic") patchOptions({ mosaicSize: clamp(options.mosaicSize + direction, 1, 10) });
      else if (selected.kind === "highlight") patchOptions({ highlightOpacity: clamp(Math.round((options.highlightOpacity + direction * .1) * 10) / 10, 0, 1) });
      else if (selected.kind === "number") patchOptions({ numberSize: step([12, 24, 30], options.numberSize) });
      else patchOptions({ stroke: step([3, 6, 9], options.stroke) });
    };
    window.addEventListener("wheel", wheel, { passive: false }); return () => window.removeEventListener("wheel", wheel);
  });
  const beginDrag = (event: ReactPointerEvent, drag: Drag) => { dragRef.current = drag; setDragMode(drag.mode); event.currentTarget.setPointerCapture(event.pointerId); };
  const newShape = (point: Point): Shape | null => {
    const box = { id: createRequestId(), x1: point.x, y1: point.y, x2: point.x, y2: point.y };
    switch (tool) {
      case "rect": return { kind: "rect", ...box, color: options.color, width: options.stroke * dpr, fill: options.rectFill, radius: options.rectRounded ? 10 * dpr : 0 };
      case "ellipse": return { kind: "ellipse", ...box, color: options.color, width: options.stroke * dpr, fill: options.ellipseFill };
      case "arrow": return { kind: "arrow", ...box, color: options.color, width: options.stroke * dpr, style: options.arrowStyle, dash: ARROW_DASHES[options.arrowDash].map(value => value * dpr) };
      case "pen": return { id: box.id, kind: "pen", points: [point.x, point.y], color: options.color, width: options.stroke * dpr };
      case "mosaic": return { kind: "mosaic", ...box, mode: options.mosaicMode, size: options.mosaicSize * (options.mosaicMode === "pixel" ? 5 : 10) * dpr, ...(options.mosaicRect ? {} : { points: [point.x, point.y], width: options.stroke * 5 * dpr }) };
      case "highlight": return { kind: "highlight", ...box, size: 0, shape: options.highlightShape, opacity: options.highlightOpacity, blur: options.highlightBlur * 10 * dpr };
      default: return null;
    }
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!session || busy || event.button !== 0 || event.detail > 1) return;
    const point = toImage(event); setPointer(point);
    if (textRef.current) { commitText(); return; }
    if (session.initial && (event.clientX < offset.x || event.clientX > offset.x + width / dpr || event.clientY < offset.y || event.clientY > offset.y + height / dpr)) { setSelectedId(null); return; }
    if (!selection) { beginDrag(event, { mode: "create", start: point }); setSelection(rectFromPoints(point, point)); return; }
    if (tool === "pipette") { void copyColor(point); return; }
    if (!contains(selection, point)) { setSelectedId(null); return; }
    const hit = hitShape(shapes.filter(shape => shape.kind !== "highlight" || tool === "highlight"), point, 5 * dpr)
      ?? (selected && contains(shapeBounds(selected), point) ? { shape: selected, part: "body" as const } : null);
    if (hit) { selectShape(hit.shape); beginDrag(event, { mode: "object", start: point, shape: hit.shape, part: hit.part, before: shapes }); return; }
    setSelectedId(null); setQrOverlay(false);
    if (tool === "text") { openText({ id: createRequestId(), kind: "text", x: point.x - options.textSize * dpr / 4, y: point.y - options.textSize * dpr, text: "", color: options.color, size: options.textSize * dpr }); return; }
    if (tool === "number") {
      if (nextNumber.current > 99) return;
      const radius = options.numberSize * dpr, fontSize = [14, 24, 36][Math.max(0, [12, 24, 30].indexOf(options.numberSize))] * dpr;
      const left = point.x + radius + 24 * dpr, estimatedWidth = fontSize * 6 + 16 * dpr;
      const shape: TextDraft["shape"] = { id: createRequestId(), kind: "number", x: point.x, y: point.y, value: nextNumber.current++, color: options.color, size: radius, fontSize, text: "", textX: left + estimatedWidth > selection.x + selection.width ? Math.max(selection.x, point.x - radius - 24 * dpr - estimatedWidth) : left, textY: Math.max(selection.y, point.y - fontSize / 2 - 8 * dpr) };
      const before = shapes; preview([...shapes, shape]); openText(shape, before); return;
    }
    const shape = newShape(point);
    if (shape) { draftRef.current = shape; setDraft(shape); beginDrag(event, { mode: "draw", start: point, points: [point.x, point.y] }); }
    else if (!shapes.length) beginDrag(event, { mode: "move", start: point, origin: selection });
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!session) return; const point = toImage(event); setPointer(point); const drag = dragRef.current; if (!drag) return;
    if (drag.mode === "toolbar") { setToolbarPoint({ x: clamp(event.clientX - drag.start.x + drag.origin.x, bounds.x, Math.max(bounds.x, bounds.x + bounds.width - toolbarSize.width)), y: clamp(event.clientY - drag.start.y + drag.origin.y, bounds.y, Math.max(bounds.y, bounds.y + bounds.height - toolbarSize.height)) }); return; }
    if (drag.mode === "create") setSelection(rectFromPoints(drag.start, point));
    else if (drag.mode === "move") setSelection(moveRect(drag.origin, point.x - drag.start.x, point.y - drag.start.y, width, height));
    else if (drag.mode === "resize") setSelection(resizeRect(drag.origin, drag.handle, point, width, height));
    else if (drag.mode === "object" && selection) {
      const bounded = clampPoint(point, selection), next = moveShape(drag.shape, bounded.x - drag.start.x, bounded.y - drag.start.y, drag.part);
      preview(drag.before.map(shape => shape.id === next.id ? next : shape));
    } else if (drag.mode === "arrow-end") {
      const bounded = selection ? clampPoint(point, selection) : point;
      const next = drag.endpoint === "start" ? { ...drag.shape, x1: bounded.x, y1: bounded.y } : { ...drag.shape, x2: bounded.x, y2: bounded.y };
      preview(drag.before.map(shape => shape.id === next.id ? next : shape));
    } else if (drag.mode === "object-resize") {
      const next = resizeShape(drag.shape, resizeRect(drag.origin, drag.handle, point, width, height)); preview(drag.before.map(shape => shape.id === next.id ? next : shape));
    } else if (drag.mode === "draw" && selection) {
      const shape = draftRef.current; if (!shape) return;
      const bounded = clampPoint(point, selection); let next = shape;
      if (shape.kind === "pen" || (shape.kind === "mosaic" && shape.points)) {
        if (Math.hypot(drag.points[drag.points.length - 2] - bounded.x, drag.points[drag.points.length - 1] - bounded.y) < dpr) return;
        drag.points.push(bounded.x, bounded.y);
        next = { ...shape, points: shape.kind === "pen" && event.shiftKey ? [drag.start.x, drag.start.y, bounded.x, bounded.y] : [...drag.points] };
      } else if ("x2" in shape) {
        const end = event.shiftKey && (shape.kind === "rect" || shape.kind === "ellipse") ? squareEnd(drag.start, bounded, selection) : bounded;
        next = { ...shape, x2: end.x, y2: end.y };
      }
      draftRef.current = next; setDraft(next);
    }
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current; if (!drag) return; dragRef.current = null; setDragMode(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (drag.mode === "create") { const point = toImage(event), rect = rectFromPoints(drag.start, point); setSelection(rect.width < 4 || rect.height < 4 ? windowAt(session?.windows ?? [], session?.monitors ?? [], point, width, height) : rect); }
    else if (drag.mode === "draw") { const shape = draftRef.current; draftRef.current = null; setDraft(null); if (shape && shapeIsVisible(shape)) commit([...editorRef.current.shapes, shape]); }
    else if (drag.mode === "object" || drag.mode === "object-resize" || drag.mode === "arrow-end") {
      commit(editorRef.current.shapes, drag.before);
      if (drag.mode === "object" && drag.shape.kind === "number" && !drag.shape.text?.trim() && Math.hypot(toImage(event).x - drag.start.x, toImage(event).y - drag.start.y) < 3 * dpr) openText(drag.shape);
    }
  };
  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!session || busy || textRef.current) return;
    const hit = hitShape(shapes, toImage(event), 5 * dpr);
    if (hit?.shape.kind === "text" || hit?.shape.kind === "number") { openText(hit.shape); return; }
    if (!selectedId && tool !== "text" && tool !== "number") void finish("copy", selection ?? { x: 0, y: 0, width, height });
  };
  const monitors = session?.monitors ?? [], hoverTarget = !selection && pointer ? windowAt(session?.windows ?? [], monitors, pointer, width, height) : null;
  const anchor = selection ? { x: selection.x + selection.width / 2, y: selection.y + selection.height / 2 } : pointer;
  const boundsImage = anchor && monitorAt(monitors, anchor) || { x: 0, y: 0, width, height };
  const bounds = session?.initial ? { x: 0, y: 0, width: viewport.width, height: viewport.height } : { x: css(boundsImage.x), y: css(boundsImage.y), width: css(boundsImage.width), height: css(boundsImage.height) };
  const cssRect = (rect: ScreenRect) => ({ left: css(rect.x) + offset.x, top: css(rect.y) + offset.y, width: css(rect.width), height: css(rect.height) });
  const selectionCss = selection ? { x: css(selection.x) + offset.x, y: css(selection.y) + offset.y, width: css(selection.width), height: css(selection.height) } : null;
  const automaticPosition = selectionCss ? placeToolbar(selectionCss, toolbarSize, bounds, 10) : null;
  const toolbarPosition = toolbarPoint ? { left: toolbarPoint.x, top: toolbarPoint.y } : automaticPosition;
  const showToolbar = !!selection?.width && !!selection.height && !["create", "move", "resize", "draw", "object", "object-resize", "arrow-end"].includes(dragMode ?? "");
  const panelTop = toolbarPosition ? toolbarPosition.top + toolbarSize.height + 3 : 0;
  const panelAbove = panelTop + popoverSize.height > bounds.y + bounds.height;
  const tooltipAbove = toolbarPosition ? toolbarPosition.top > bounds.y + 40 && !(popover && panelAbove) : false;
  const panelLeft = toolbarPosition ? clamp(toolbarPosition.left, bounds.x + 4, Math.max(bounds.x + 4, bounds.x + bounds.width - popoverSize.width - 4)) : 0;
  const showMagnifier = !!pointer && !overToolbar && !text && (!selection || dragMode === "create" || dragMode === "resize" || tool === "pipette"), pixel = pointer ? pixelAt(pointer) : null;
  useLayoutEffect(() => {
    const canvas = magnifierRef.current, source = bgRef.current; if (!canvas || !source || !pixel || !showMagnifier) return;
    canvas.width = Math.round(120 * dpr); canvas.height = canvas.width;
    const context = canvas.getContext("2d")!, cell = canvas.width / 12;
    context.imageSmoothingEnabled = false; context.fillStyle = "#000"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, pixel.x - 6, pixel.y - 6, 12, 12, 0, 0, canvas.width, canvas.height);
    context.fillStyle = "rgb(27 119 255 / .25)"; context.fillRect(0, 6 * cell, canvas.width, cell); context.fillRect(6 * cell, 0, cell, canvas.height);
    context.strokeStyle = "#fff"; context.lineWidth = dpr; context.strokeRect(6 * cell, 6 * cell, cell, cell);
  });
  if (!session) return <div className="shot-root" data-empty="true"><canvas ref={bgRef} className="shot-bg" /></div>;

  const startHover = (id: string) => { if (hoverTimer.current) clearTimeout(hoverTimer.current); setHovered(id); setEditingShortcut(false); };
  const stopHover = () => { hoverTimer.current = setTimeout(() => { setHovered(null); setEditingShortcut(false); }, 180); };
  const button = (id: string, label: string, Icon: LucideIcon, click: () => void, pressed?: boolean, disabled = false) => <button key={id} ref={element => { if (element) buttonRefs.current.set(id, element); else buttonRefs.current.delete(id); }} className="shot-tool" aria-label={label} aria-pressed={pressed} disabled={disabled || busy} onPointerEnter={() => startHover(id)} onPointerLeave={stopHover} onClick={click}><Icon size={20} strokeWidth={1.8} /></button>;
  const hoveredButton = hovered ? buttonRefs.current.get(hovered) : null;
  const hoveredLabel = hovered ? SCREENSHOT_SHORTCUT_LABELS[hovered] ?? ({ undo: "撤销", cancel: "取消" } as Record<string, string>)[hovered] : "";
  const textBounds = text ? text.shape.kind === "number" ? numberTextRect({ ...text.shape, text: text.value }) : shapeBounds({ ...text.shape, text: text.value || " " }) : null;
  const textSize = text?.shape.kind === "text" ? text.shape.size : text?.shape.fontSize ?? 14 * dpr;
  const selectedBounds = selected ? shapeBounds(selected) : null, objectHandles = selected && selected.kind !== "text" && selected.kind !== "number" && selected.kind !== "arrow";
  const pointerCss = pointer ? { x: css(pointer.x) + offset.x, y: css(pointer.y) + offset.y } : null;

  return <div className="shot-root" data-editing={!!session.initial} style={{ cursor: dragMode === "toolbar" || dragMode === "object" ? "move" : tool === "text" ? "text" : "crosshair" }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick}
    onMouseDown={event => { if (!(event.target as HTMLElement).closest("input,textarea,select,button")) event.preventDefault(); }} onContextMenu={event => { event.preventDefault(); if (!busy) cancel(); }} onPointerLeave={() => { if (!dragRef.current) setPointer(null); }}>
    <canvas ref={bgRef} className="shot-bg" style={{ left: offset.x, top: offset.y, width: css(width), height: css(height) }} />
    {!selection && !hoverTarget && <div className="shot-dim" style={{ background: DIM }} />}
    {!selection && hoverTarget && <div className="shot-selection" style={{ ...cssRect(hoverTarget), boxShadow: `0 0 0 40000px ${DIM}` }}><span className="shot-frame" /><span className="shot-size" data-inside={css(hoverTarget.y) < 30}>{hoverTarget.width} × {hoverTarget.height}</span></div>}
    {selection && <div className="shot-selection" style={{ ...cssRect(selection), boxShadow: `0 0 0 40000px ${DIM}` }}>
      <canvas ref={workRef} className="shot-work" /><span className="shot-frame" />
      {!tool && !shapes.length && dragMode !== "create" && HANDLES.map(handle => { const point = handlePoint({ x: 0, y: 0, width: css(selection.width), height: css(selection.height) }, handle); return <span key={handle} className="shot-handle" style={{ left: point.x, top: point.y, cursor: CURSORS[handle] }} onPointerDown={event => { if (event.button !== 0) return; event.stopPropagation(); beginDrag(event, { mode: "resize", handle, origin: selection }); }} />; })}
      <span className="shot-size" data-inside={css(selection.y) < 30}>{selection.width} × {selection.height}</span>
    </div>}
    {selectedBounds && !text && <div className="shot-object-selection" data-arrow={selected?.kind === "arrow"} style={cssRect(selectedBounds)}>{objectHandles && HANDLES.map(handle => { const point = handlePoint({ x: 0, y: 0, width: css(selectedBounds.width), height: css(selectedBounds.height) }, handle); return <span key={handle} className="shot-object-handle" style={{ left: point.x, top: point.y, cursor: CURSORS[handle] }} onPointerDown={event => { if (event.button !== 0) return; event.stopPropagation(); beginDrag(event, { mode: "object-resize", handle, shape: selected!, origin: selectedBounds, before: shapes }); }} />; })}{selected?.kind === "arrow" && (["start", "end"] as const).map(endpoint => <span key={endpoint} className="shot-object-handle" style={{ left: css((endpoint === "start" ? selected.x1 : selected.x2) - selectedBounds.x), top: css((endpoint === "start" ? selected.y1 : selected.y2) - selectedBounds.y), cursor: "move" }} onPointerDown={event => { if (event.button !== 0) return; event.stopPropagation(); beginDrag(event, { mode: "arrow-end", shape: selected, endpoint, before: shapes }); }} />)}</div>}
    {text && textBounds && <textarea className={`shot-text-input ${text.shape.kind === "number" ? "shot-callout-input" : ""}`} autoFocus aria-label={text.shape.kind === "number" ? "输入序号说明" : "输入标注文字"} value={text.value}
      style={{ left: css(textBounds.x) + offset.x, top: css(textBounds.y) + offset.y, minWidth: css(textBounds.width), color: text.shape.color, fontSize: css(textSize), lineHeight: TEXT_LINE_HEIGHT, fontFamily: TEXT_FONT, padding: text.shape.kind === "number" ? 8 : 0 }} onChange={event => updateText({ ...text, value: event.target.value })} onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => { event.stopPropagation(); if (!event.nativeEvent.isComposing && (event.key === "Escape" || event.key === "Enter" && (event.ctrlKey || event.metaKey))) { event.preventDefault(); commitText(); } }} />}
    {showToolbar && toolbarPosition && <div ref={toolbarRef} className="shot-toolbar" role="toolbar" aria-label="截图工具" style={{ ...toolbarPosition, maxWidth: Math.max(100, bounds.width - 16) }}
      onPointerDown={event => { event.stopPropagation(); if (event.button === 0 && !(event.target as HTMLElement).closest("button")) beginDrag(event, { mode: "toolbar", start: { x: event.clientX, y: event.clientY }, origin: { x: toolbarPosition.left, y: toolbarPosition.top } }); }} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onDoubleClick={event => event.stopPropagation()} onPointerEnter={() => setOverToolbar(true)} onPointerLeave={() => setOverToolbar(false)}>
      {TOOLS.map(item => button(item.id, item.name, item.icon, () => chooseTool(item.id), tool === item.id))}<span className="shot-divider" />
      {button("translate", "翻译", Languages, () => void finish("translate"))}{button("explain", "解释", FileQuestion, () => void finish("explain"))}
      {!!qrCodes.length && button("qrcode", "二维码", QrCode, () => void openQr(), qrOverlay)}
      {!session.initial && <>{button("scroll", "长截图", ScrollText, () => handoff("scroll"))}{button("wrap", "带壳截图", MonitorSmartphone, () => handoff("wrap"))}</>}{button("pin", "贴图", Pin, () => void finish("pin"))}<span className="shot-divider" />
      {button("undo", "撤销", Undo2, undo, undefined, !editor.past.length && !text)}{button("save", "保存", Download, () => void finish("save"))}{button("cancel", "取消", X, cancel)}{button("copy", "复制", Check, () => void finish("copy"))}
    </div>}
    {showToolbar && toolbarPosition && popover && tool && tool !== "pipette" && <div ref={popoverRef} className="shot-popover" role="dialog" aria-label={`${TOOLS.find(item => item.id === tool)?.name}设置`} data-menu-up={panelAbove || panelTop + 240 > bounds.y + bounds.height} style={{ left: panelLeft, top: panelAbove ? Math.max(bounds.y + 4, toolbarPosition.top - popoverSize.height - 3) : panelTop, maxWidth: bounds.width - 8 }} onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onPointerEnter={() => setOverToolbar(true)} onPointerLeave={() => setOverToolbar(false)}>
      <ScreenshotOptions tool={tool} value={options} onChange={patchOptions} onBegin={() => { parameterBefore.current ??= editorRef.current.shapes; }} onEnd={endParameter} />
    </div>}
    {showToolbar && toolbarPosition && hoveredButton && hoveredLabel && <div className="shot-tip" role="tooltip" style={{ left: clamp(toolbarPosition.left + hoveredButton.offsetLeft + 18, bounds.x + 90, bounds.x + bounds.width - 90), top: tooltipAbove ? toolbarPosition.top - 34 : toolbarPosition.top + toolbarSize.height + (popover && !panelAbove ? popoverSize.height + 8 : 5) }} onPointerDown={event => event.stopPropagation()} onPointerEnter={() => { if (hoverTimer.current) clearTimeout(hoverTimer.current); }} onPointerLeave={stopHover}>
      {hoveredLabel}{hovered && shortcuts[hovered] ? editingShortcut ? <select aria-label="修改截图快捷键" autoFocus value={shortcuts[hovered]} onChange={event => { const code = event.target.value; void savePreference({ screenshotToolShortcuts: { ...settings?.screenshotToolShortcuts, [hovered]: code } }); setEditingShortcut(false); }}>{[..."1234567890"].map(number => `Digit${number}`).concat([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map(letter => `Key${letter}`), ["Space", "Enter"]).map(code => <option key={code} value={code} disabled={Object.entries(shortcuts).some(([id, existing]) => id !== hovered && existing === code)}>{shortcutLabel(code)}</option>)}</select> : <button aria-label="修改截图快捷键" onClick={() => setEditingShortcut(true)}>{shortcutLabel(shortcuts[hovered])}</button> : <kbd>{hovered === "undo" ? "Ctrl+Z" : "Esc"}</kbd>}
    </div>}
    {qrOverlay && selection && qrCodes.map((code, index) => <button key={index} className="shot-qr-target" aria-label={`打开二维码${index + 1}`} style={{ left: css(selection.x + code.x + code.width / 2) + offset.x - 20, top: css(selection.y + code.y + code.height / 2) + offset.y - 20 }} onPointerDown={event => event.stopPropagation()} onClick={() => void openQr(code)}><ArrowRight size={22} /></button>)}
    {showMagnifier && pointerCss && pixel && <div className="shot-magnifier" style={{ left: clamp(pointerCss.x + 20 + 136 > bounds.x + bounds.width ? pointerCss.x - 156 : pointerCss.x + 20, bounds.x, Math.max(bounds.x, bounds.x + bounds.width - 136)), top: clamp(pointerCss.y + 214 > bounds.y + bounds.height ? pointerCss.y - 214 : pointerCss.y + 20, bounds.y, Math.max(bounds.y, bounds.y + bounds.height - 194)) }} aria-hidden="true"><canvas ref={magnifierRef} /><div className="shot-magnifier-info"><span>{pixel.x}, {pixel.y}</span><span><i className="shot-magnifier-swatch" style={{ background: hex(pixel.red, pixel.green, pixel.blue) }} />{colorFormat === "hex" ? hex(pixel.red, pixel.green, pixel.blue) : `${pixel.red}, ${pixel.green}, ${pixel.blue}`}</span><span className="shot-magnifier-hint">Shift 切换格式 · Q 复制</span></div></div>}
    <StatusToast status={toast} onClose={() => setToast(null)} style={{ left: bounds.x + bounds.width / 2, top: bounds.y + 24, bottom: "auto", maxWidth: Math.min(480, bounds.width - 40) }} />
  </div>;
}
