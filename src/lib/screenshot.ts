import type { ScreenRect } from "./tauri";

export type Tool = "rect" | "ellipse" | "arrow" | "pen" | "mosaic" | "text" | "highlight" | "number" | "pipette";
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export interface Point { x: number; y: number }
interface Box { x1: number; y1: number; x2: number; y2: number }

/** All coordinates and sizes are image pixels in the captured desktop. */
export type ArrowStyle = "triangle" | "doubleTriangle" | "arrow" | "angle" | "doubleAngle" | "doubleMark";
export type HighlightShape = "rect" | "ellipse" | "roundRect";
export type Shape = (
  | Box & { kind: "rect"; color: string; width: number; fill: boolean; radius: number }
  | Box & { kind: "ellipse"; color: string; width: number; fill: boolean }
  | Box & { kind: "arrow"; color: string; width: number; style?: ArrowStyle; dash?: number[] }
  | Box & { kind: "mosaic"; mode: "pixel" | "blur"; size: number; points?: number[]; width?: number }
  | Box & { kind: "highlight"; mode?: "dim" | "blur"; size: number; opacity?: number; blur?: number; shape?: HighlightShape }
  | { kind: "pen"; points: number[]; color: string; width: number }
  | { kind: "text"; x: number; y: number; text: string; color: string; size: number }
  | { kind: "number"; x: number; y: number; value: number; color: string; size: number; text?: string; textX?: number; textY?: number; fontSize?: number }
) & { id?: string };

export interface EditorState { shapes: Shape[]; past: Shape[][]; future: Shape[][] }
export const emptyEditor = (): EditorState => ({ shapes: [], past: [], future: [] });

export function commitEdit(state: EditorState, shapes: Shape[], before = state.shapes): EditorState {
  if (JSON.stringify(before) === JSON.stringify(shapes)) return { ...state, shapes };
  return { shapes, past: [...state.past, before].slice(-100), future: [] };
}

export function undoEdit(state: EditorState): EditorState {
  if (!state.past.length) return state;
  return { shapes: state.past[state.past.length - 1], past: state.past.slice(0, -1), future: [state.shapes, ...state.future] };
}

export function redoEdit(state: EditorState): EditorState {
  if (!state.future.length) return state;
  return { shapes: state.future[0], past: [...state.past, state.shapes], future: state.future.slice(1) };
}

export const TEXT_FONT = `"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif`;
export const TEXT_LINE_HEIGHT = 1.3;

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export function rectFromPoints(a: Point, b: Point): ScreenRect {
  const x = Math.round(Math.min(a.x, b.x));
  const y = Math.round(Math.min(a.y, b.y));
  return { x, y, width: Math.round(Math.max(a.x, b.x)) - x, height: Math.round(Math.max(a.y, b.y)) - y };
}

export function boxRect(box: Box): ScreenRect {
  const x = Math.min(box.x1, box.x2);
  const y = Math.min(box.y1, box.y2);
  return { x, y, width: Math.abs(box.x2 - box.x1), height: Math.abs(box.y2 - box.y1) };
}

export function numberTextRect(shape: Extract<Shape, { kind: "number" }>): ScreenRect {
  const fontSize = shape.fontSize ?? shape.size * 1.15;
  const lines = (shape.text || " ").split("\n");
  return { x: shape.textX ?? shape.x + shape.size + 20, y: shape.textY ?? shape.y - fontSize,
    width: Math.max(fontSize * 4, ...lines.map(line => [...line].reduce((width, character) => width + fontSize * (character.charCodeAt(0) > 255 ? 1 : .6), 0))) + 16,
    height: lines.length * fontSize * TEXT_LINE_HEIGHT + 16 };
}

export function shapeBounds(shape: Shape): ScreenRect {
  if ("x2" in shape) return boxRect(shape);
  if (shape.kind === "pen") {
    const horizontal = shape.points.filter((_, index) => index % 2 === 0);
    const vertical = shape.points.filter((_, index) => index % 2 === 1);
    if (!horizontal.length) return { x: 0, y: 0, width: 0, height: 0 };
    const x = Math.min(...horizontal), y = Math.min(...vertical);
    return { x, y, width: Math.max(...horizontal) - x, height: Math.max(...vertical) - y };
  }
  if (shape.kind === "number") return { x: shape.x - shape.size, y: shape.y - shape.size, width: shape.size * 2, height: shape.size * 2 };
  const lines = shape.text.split("\n");
  return { x: shape.x, y: shape.y, width: Math.max(shape.size, ...lines.map(line => [...line].reduce((width, character) => width + shape.size * (character.charCodeAt(0) > 255 ? 1 : .6), 0))), height: lines.length * shape.size * TEXT_LINE_HEIGHT };
}

function segmentDistance(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const fraction = clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(point.x - start.x - fraction * dx, point.y - start.y - fraction * dy);
}

export function hitShape(shapes: readonly Shape[], point: Point, tolerance = 5): { shape: Shape; part: "body" | "callout" } | null {
  for (let index = shapes.length - 1; index >= 0; index--) {
    const shape = shapes[index];
    if (shape.kind === "mosaic" && shape.points) continue;
    const rect = shapeBounds(shape);
    const outer = { x: rect.x - tolerance, y: rect.y - tolerance, width: rect.width + tolerance * 2, height: rect.height + tolerance * 2 };
    if (shape.kind === "number" && shape.text && contains(numberTextRect(shape), point)) return { shape, part: "callout" };
    if (!contains(outer, point)) continue;
    if (shape.kind === "number") {
      if (Math.hypot(point.x - shape.x, point.y - shape.y) <= shape.size + tolerance) return { shape, part: "body" };
    } else if (shape.kind === "arrow") {
      if (segmentDistance(point, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 }) <= tolerance + shape.width * 2) return { shape, part: "body" };
    } else if (shape.kind === "pen") {
      for (let offset = 2; offset < shape.points.length; offset += 2) {
        if (segmentDistance(point, { x: shape.points[offset - 2], y: shape.points[offset - 1] }, { x: shape.points[offset], y: shape.points[offset + 1] }) <= tolerance + shape.width / 2) return { shape, part: "body" };
      }
    } else if (shape.kind === "ellipse" && !shape.fill) {
      const radiusX = Math.max(1, rect.width / 2), radiusY = Math.max(1, rect.height / 2);
      const distance = Math.hypot((point.x - rect.x - radiusX) / radiusX, (point.y - rect.y - radiusY) / radiusY);
      if (Math.abs(distance - 1) <= (tolerance + shape.width / 2) / Math.min(radiusX, radiusY)) return { shape, part: "body" };
    } else if (shape.kind === "rect" && !shape.fill) {
      const inset = tolerance + shape.width / 2;
      if (Math.min(Math.abs(point.x - rect.x), Math.abs(point.x - rect.x - rect.width), Math.abs(point.y - rect.y), Math.abs(point.y - rect.y - rect.height)) <= inset) return { shape, part: "body" };
    } else return { shape, part: "body" };
  }
  return null;
}

export function moveShape(shape: Shape, dx: number, dy: number, part: "body" | "callout" = "body"): Shape {
  if (shape.kind === "number" && part === "callout") {
    const rect = numberTextRect(shape);
    return { ...shape, textX: rect.x + dx, textY: rect.y + dy };
  }
  if (shape.kind === "pen") return { ...shape, points: shape.points.map((value, index) => value + (index % 2 === 0 ? dx : dy)) };
  if ("x2" in shape) return { ...shape, x1: shape.x1 + dx, x2: shape.x2 + dx, y1: shape.y1 + dy, y2: shape.y2 + dy,
    ...(shape.kind === "mosaic" && shape.points ? { points: shape.points.map((value, index) => value + (index % 2 === 0 ? dx : dy)) } : {}) };
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

export function resizeShape(shape: Shape, target: ScreenRect): Shape {
  if (shape.kind === "text" || shape.kind === "number") return shape;
  const bounds = shapeBounds(shape);
  const horizontal = (value: number) => target.x + (value - bounds.x) * target.width / (bounds.width || 1);
  const vertical = (value: number) => target.y + (value - bounds.y) * target.height / (bounds.height || 1);
  if (shape.kind === "pen") return { ...shape, points: shape.points.map((value, index) => index % 2 === 0 ? horizontal(value) : vertical(value)) };
  return { ...shape, x1: horizontal(shape.x1), x2: horizontal(shape.x2), y1: vertical(shape.y1), y2: vertical(shape.y2) };
}

export function contains(rect: ScreenRect, point: Point) {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

export function clampPoint(point: Point, rect: ScreenRect): Point {
  return { x: clamp(point.x, rect.x, rect.x + rect.width), y: clamp(point.y, rect.y, rect.y + rect.height) };
}

export function squareEnd(start: Point, point: Point, bounds: ScreenRect): Point {
  const horizontal = point.x < start.x ? -1 : 1, vertical = point.y < start.y ? -1 : 1;
  const size = Math.max(0, Math.min(Math.max(Math.abs(point.x - start.x), Math.abs(point.y - start.y)), horizontal > 0 ? bounds.x + bounds.width - start.x : start.x - bounds.x, vertical > 0 ? bounds.y + bounds.height - start.y : start.y - bounds.y));
  return { x: start.x + horizontal * size, y: start.y + vertical * size };
}

export function moveRect(rect: ScreenRect, dx: number, dy: number, width: number, height: number): ScreenRect {
  return {
    ...rect,
    x: Math.round(clamp(rect.x + dx, 0, Math.max(0, width - rect.width))),
    y: Math.round(clamp(rect.y + dy, 0, Math.max(0, height - rect.height))),
  };
}

/** Resizes from the original rectangle so the opposite edge stays fixed; dragging past it flips the box. */
export function resizeRect(rect: ScreenRect, handle: Handle, point: Point, width: number, height: number): ScreenRect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;
  const target = { x: clamp(point.x, 0, width), y: clamp(point.y, 0, height) };
  if (handle.includes("w")) left = target.x;
  if (handle.includes("e")) right = target.x;
  if (handle.includes("n")) top = target.y;
  if (handle.includes("s")) bottom = target.y;
  return rectFromPoints({ x: left, y: top }, { x: right, y: bottom });
}

export function handlePoint(rect: ScreenRect, handle: Handle): Point {
  const x = handle.includes("w") ? rect.x : handle.includes("e") ? rect.x + rect.width : rect.x + rect.width / 2;
  const y = handle.includes("n") ? rect.y : handle.includes("s") ? rect.y + rect.height : rect.y + rect.height / 2;
  return { x, y };
}

export function monitorAt(monitors: ScreenRect[], point: Point) {
  return monitors.find((monitor) => contains({ ...monitor, width: monitor.width - 1, height: monitor.height - 1 }, point)) ?? null;
}

export function windowAt(windows: ScreenRect[], monitors: ScreenRect[], point: Point, width: number, height: number): ScreenRect | null {
  const target = windows.find((rect) => rect.width > 0 && rect.height > 0 && contains({ ...rect, width: rect.width - 1, height: rect.height - 1 }, point)) ?? monitorAt(monitors, point);
  if (!target) return null;
  const x = Math.max(0, target.x);
  const y = Math.max(0, target.y);
  const right = Math.min(width, target.x + target.width);
  const bottom = Math.min(height, target.y + target.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** Places the toolbar below the selection, then above it, then inside its top edge (CSS pixels). */
export function placeToolbar(selection: ScreenRect, size: { width: number; height: number }, bounds: ScreenRect, gap = 8) {
  const left = clamp(selection.x + selection.width - size.width, bounds.x + gap, bounds.x + bounds.width - size.width - gap);
  const below = selection.y + selection.height + gap;
  if (below + size.height <= bounds.y + bounds.height - gap) return { left, top: below };
  const above = selection.y - gap - size.height;
  if (above >= bounds.y + gap) return { left, top: above };
  return { left, top: clamp(selection.y + gap, bounds.y + gap, bounds.y + bounds.height - size.height - gap) };
}

export function shapeIsVisible(shape: Shape) {
  if (shape.kind === "pen") return shape.points.length >= 2;
  if (shape.kind === "mosaic" && shape.points) return shape.points.length >= 2;
  if (shape.kind === "text") return shape.text.trim().length > 0;
  if (shape.kind === "number") return true;
  if (shape.kind === "arrow") return Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) >= 4;
  const rect = boxRect(shape);
  return rect.width >= 3 && rect.height >= 3;
}

export function hex(red: number, green: number, blue: number) {
  return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

let scratchCanvas: HTMLCanvasElement | null = null;
function scratch(width: number, height: number) {
  scratchCanvas ??= document.createElement("canvas");
  scratchCanvas.width = Math.max(1, Math.ceil(width));
  scratchCanvas.height = Math.max(1, Math.ceil(height));
  const context = scratchCanvas.getContext("2d")!;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.filter = "none";
  context.globalAlpha = 1;
  context.clearRect(0, 0, scratchCanvas.width, scratchCanvas.height);
  return { canvas: scratchCanvas, context };
}

function localRect(box: Box, region: ScreenRect): ScreenRect | null {
  const rect = boxRect(box);
  const x = Math.max(0, Math.floor(rect.x - region.x));
  const y = Math.max(0, Math.floor(rect.y - region.y));
  const right = Math.min(region.width, Math.ceil(rect.x + rect.width - region.x));
  const bottom = Math.min(region.height, Math.ceil(rect.y + rect.height - region.y));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

const mosaicCache = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
export function clearScreenshotEffects(source: HTMLCanvasElement) { mosaicCache.delete(source); }

function drawMosaic(context: CanvasRenderingContext2D, source: HTMLCanvasElement, shape: Extract<Shape, { kind: "mosaic" }>, region: ScreenRect, cache = true) {
  if (cache) {
    const key = `${region.x},${region.y},${region.width},${region.height},${shape.mode},${shape.size}`;
    let effects = mosaicCache.get(source);
    if (!effects) { effects = new Map(); mosaicCache.set(source, effects); }
    let effect = effects.get(key);
    if (!effect) {
      effect = document.createElement("canvas"); effect.width = region.width; effect.height = region.height;
      drawMosaic(effect.getContext("2d")!, source, { ...shape, points: undefined, x1: region.x, y1: region.y, x2: region.x + region.width, y2: region.y + region.height }, region, false);
      if (effects.size >= (region.width * region.height > 8_000_000 ? 1 : 3)) effects.delete(effects.keys().next().value!);
      effects.set(key, effect);
    }
    const { canvas, context: layer } = scratch(region.width, region.height);
    layer.drawImage(effect, 0, 0); layer.globalCompositeOperation = "destination-in";
    layer.beginPath(); layer.strokeStyle = "white"; layer.fillStyle = "white";
    if (shape.points?.length) {
      layer.lineWidth = shape.width ?? shape.size; layer.lineCap = "round"; layer.lineJoin = "round";
      if (shape.points.length === 2) { layer.arc(shape.points[0] - region.x, shape.points[1] - region.y, layer.lineWidth / 2, 0, Math.PI * 2); layer.fill(); }
      else { layer.moveTo(shape.points[0] - region.x, shape.points[1] - region.y); for (let index = 2; index < shape.points.length; index += 2) layer.lineTo(shape.points[index] - region.x, shape.points[index + 1] - region.y); layer.stroke(); }
    } else { const rect = boxRect(shape); layer.rect(rect.x - region.x, rect.y - region.y, rect.width, rect.height); layer.fill(); }
    layer.globalCompositeOperation = "source-over"; context.drawImage(canvas, 0, 0); return;
  }
  const rect = shape.points ? null : localRect(shape, region);
  if (!shape.points && !rect) return;
  const cell = shape.mode === "pixel" ? Math.max(2, Math.round(shape.size)) : 1;
  const effectPadding = shape.mode === "blur" ? Math.ceil(shape.size * 3) : cell;
  const padding = effectPadding + (shape.points ? Math.ceil((shape.width ?? shape.size) / 2) : 0);
  const points = shape.points ?? [];
  let left = rect?.x ?? points[0];
  let top = rect?.y ?? points[1];
  let right = rect ? rect.x + rect.width : points[0];
  let bottom = rect ? rect.y + rect.height : points[1];
  for (let index = 2; index < points.length; index += 2) {
    left = Math.min(left, points[index]);
    top = Math.min(top, points[index + 1]);
    right = Math.max(right, points[index]);
    bottom = Math.max(bottom, points[index + 1]);
  }
  if (shape.points) {
    left -= region.x;
    right -= region.x;
    top -= region.y;
    bottom -= region.y;
  }
  const cropX = Math.max(0, Math.floor((left - padding) / cell) * cell);
  const cropY = Math.max(0, Math.floor((top - padding) / cell) * cell);
  const cropRight = Math.min(region.width, Math.ceil((right + padding) / cell) * cell);
  const cropBottom = Math.min(region.height, Math.ceil((bottom + padding) / cell) * cell);
  const cropWidth = cropRight - cropX;
  const cropHeight = cropBottom - cropY;
  if (cropWidth <= 0 || cropHeight <= 0) return;
  const base = document.createElement("canvas");
  base.width = Math.max(1, cropWidth);
  base.height = Math.max(1, cropHeight);
  const baseContext = base.getContext("2d", { willReadFrequently: true })!;
  baseContext.drawImage(source, region.x + cropX, region.y + cropY, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
  let effect: HTMLCanvasElement;
  if (shape.mode === "pixel") {
    const pixels = baseContext.getImageData(0, 0, cropWidth, cropHeight).data;
    for (let blockY = 0; blockY < cropHeight; blockY += cell) {
      for (let blockX = 0; blockX < cropWidth; blockX += cell) {
        const blockRight = Math.min(blockX + cell, cropWidth);
        const blockBottom = Math.min(blockY + cell, cropHeight);
        let red = 0;
        let green = 0;
        let blue = 0;
        for (let pixelY = blockY; pixelY < blockBottom; pixelY++) {
          for (let pixelX = blockX; pixelX < blockRight; pixelX++) {
            const offset = (pixelY * cropWidth + pixelX) * 4;
            red += pixels[offset];
            green += pixels[offset + 1];
            blue += pixels[offset + 2];
          }
        }
        const count = (blockRight - blockX) * (blockBottom - blockY);
        baseContext.fillStyle = `rgb(${Math.round(red / count)} ${Math.round(green / count)} ${Math.round(blue / count)})`;
        baseContext.fillRect(blockX, blockY, blockRight - blockX, blockBottom - blockY);
      }
    }
    effect = base;
  } else {
    const padding = Math.ceil(shape.size * 3);
    const padded = document.createElement("canvas");
    padded.width = base.width + padding * 2;
    padded.height = base.height + padding * 2;
    const paddedContext = padded.getContext("2d")!;
    const columns = [[0, 1, 0, padding], [0, base.width, padding, base.width], [base.width - 1, 1, padding + base.width, padding]];
    const rows = [[0, 1, 0, padding], [0, base.height, padding, base.height], [base.height - 1, 1, padding + base.height, padding]];
    for (const [sourceX, sourceWidth, targetX, targetWidth] of columns) {
      for (const [sourceY, sourceHeight, targetY, targetHeight] of rows) {
        paddedContext.drawImage(base, sourceX, sourceY, sourceWidth, sourceHeight, targetX, targetY, targetWidth, targetHeight);
      }
    }
    effect = document.createElement("canvas");
    effect.width = Math.max(1, cropWidth);
    effect.height = Math.max(1, cropHeight);
    const effectContext = effect.getContext("2d")!;
    effectContext.filter = `blur(${shape.size}px)`;
    effectContext.drawImage(padded, -padding, -padding);
  }
  const effectContext = effect.getContext("2d")!;
  effectContext.filter = "none";
  effectContext.globalCompositeOperation = "destination-in";
  effectContext.beginPath();
  if (shape.points && shape.points.length >= 2) {
    effectContext.moveTo(shape.points[0] - region.x - cropX, shape.points[1] - region.y - cropY);
    for (let index = 2; index < shape.points.length; index += 2) {
      effectContext.lineTo(shape.points[index] - region.x - cropX, shape.points[index + 1] - region.y - cropY);
    }
    effectContext.lineWidth = shape.width ?? shape.size;
    effectContext.lineCap = "round";
    effectContext.lineJoin = "round";
    effectContext.strokeStyle = "white";
    if (shape.points.length === 2) {
      effectContext.beginPath();
      effectContext.arc(shape.points[0] - region.x - cropX, shape.points[1] - region.y - cropY, (shape.width ?? shape.size) / 2, 0, Math.PI * 2);
      effectContext.fillStyle = "white";
      effectContext.fill();
    } else effectContext.stroke();
  } else {
    effectContext.rect(rect!.x - cropX, rect!.y - cropY, rect!.width, rect!.height);
    effectContext.fillStyle = "white";
    effectContext.fill();
  }
  effectContext.filter = "none";
  context.save();
  context.drawImage(effect, cropX, cropY);
  context.restore();
}

function drawHighlights(context: CanvasRenderingContext2D, shapes: Extract<Shape, { kind: "highlight" }>[], region: ScreenRect) {
  if (!shapes.length) return;
  const effect = shapes[shapes.length - 1];
  const opacity = effect.opacity ?? (effect.mode === "blur" ? 0 : .5);
  const blur = effect.blur ?? (effect.mode === "blur" ? effect.size : 0);
  const { canvas, context: layer } = scratch(region.width, region.height);
  if (blur > 0) {
    layer.filter = `blur(${blur}px)`;
    layer.drawImage(context.canvas, 0, 0);
    layer.filter = "none";
  }
  layer.fillStyle = `rgb(0 0 0 / ${opacity})`;
  layer.fillRect(0, 0, region.width, region.height);
  layer.globalCompositeOperation = "destination-out";
  layer.fillStyle = "white";
  for (const shape of shapes) {
    const rect = boxRect(shape);
    layer.beginPath();
    const left = rect.x - region.x, top = rect.y - region.y;
    if (shape.shape === "ellipse") layer.ellipse(left + rect.width / 2, top + rect.height / 2, rect.width / 2, rect.height / 2, 0, 0, Math.PI * 2);
    else if (shape.shape === "roundRect") layer.roundRect(left, top, rect.width, rect.height, Math.min(10, rect.width / 2, rect.height / 2));
    else layer.rect(left, top, rect.width, rect.height);
    layer.fill();
  }
  layer.globalCompositeOperation = "source-over";
  context.drawImage(canvas, 0, 0);
}

function readableOn(color: string) {
  return ["#ffffff", "#fff"].includes(color.toLowerCase()) ? "#1f1f1f" : "#ffffff";
}

export function drawVector(context: CanvasRenderingContext2D, shape: Shape) {
  context.lineCap = "round";
  context.lineJoin = "round";
  switch (shape.kind) {
    case "rect": {
      const rect = boxRect(shape);
      context.beginPath();
      const radius = Math.min(shape.radius, rect.width / 2, rect.height / 2);
      if (radius > 0) context.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
      else context.rect(rect.x, rect.y, rect.width, rect.height);
      if (shape.fill) { context.fillStyle = shape.color; context.fill(); }
      else { context.lineJoin = radius > 0 ? "round" : "miter"; context.strokeStyle = shape.color; context.lineWidth = shape.width; context.stroke(); }
      return;
    }
    case "ellipse": {
      const rect = boxRect(shape);
      context.beginPath();
      context.ellipse(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, rect.height / 2, 0, 0, Math.PI * 2);
      if (shape.fill) { context.fillStyle = shape.color; context.fill(); }
      else { context.strokeStyle = shape.color; context.lineWidth = shape.width; context.stroke(); }
      return;
    }
    case "arrow": {
      const dx = shape.x2 - shape.x1;
      const dy = shape.y2 - shape.y1;
      const length = Math.hypot(dx, dy);
      if (length < 1) return;
      const head = Math.min(length / 2, shape.width * 3 + 10);
      const half = head * 0.42;
      const ux = dx / length;
      const uy = dy / length;
      const style = shape.style ?? "triangle";
      const double = style === "doubleTriangle" || style === "doubleAngle" || style === "doubleMark";
      const filled = style === "triangle" || style === "doubleTriangle" || style === "arrow";
      context.strokeStyle = shape.color;
      context.fillStyle = shape.color;
      context.lineWidth = shape.width * (style === "arrow" ? 2 : 1);
      context.setLineDash(shape.dash ?? []);
      context.beginPath();
      context.moveTo(shape.x1 + (double && filled ? ux * head * .7 : 0), shape.y1 + (double && filled ? uy * head * .7 : 0));
      context.lineTo(shape.x2 - (filled ? ux * head * .7 : 0), shape.y2 - (filled ? uy * head * .7 : 0));
      context.stroke();
      context.setLineDash([]);
      const endpoint = (tipX: number, tipY: number, direction: number) => {
        const baseX = tipX - ux * head * direction, baseY = tipY - uy * head * direction;
        context.beginPath();
        if (style === "doubleMark") {
          context.moveTo(tipX - uy * head / 2, tipY + ux * head / 2);
          context.lineTo(tipX + uy * head / 2, tipY - ux * head / 2);
          context.stroke();
          return;
        }
        context.moveTo(baseX - uy * half, baseY + ux * half);
        context.lineTo(tipX, tipY);
        context.lineTo(baseX + uy * half, baseY - ux * half);
        if (filled) { context.closePath(); context.fill(); }
        else context.stroke();
      };
      endpoint(shape.x2, shape.y2, 1);
      if (double) endpoint(shape.x1, shape.y1, -1);
      return;
    }
    case "pen": {
      const points = shape.points;
      if (points.length < 2) return;
      context.strokeStyle = shape.color;
      context.lineWidth = shape.width;
      context.beginPath();
      context.moveTo(points[0], points[1]);
      if (points.length === 2) context.lineTo(points[0] + 0.01, points[1]);
      for (let index = 2; index < points.length; index += 2) context.lineTo(points[index], points[index + 1]);
      context.stroke();
      return;
    }
    case "text": {
      context.font = `${shape.size}px ${TEXT_FONT}`;
      context.fillStyle = shape.color;
      context.textAlign = "left";
      context.textBaseline = "middle";
      const lineHeight = shape.size * TEXT_LINE_HEIGHT;
      shape.text.split("\n").forEach((line, index) => context.fillText(line, shape.x, shape.y + (index + 0.5) * lineHeight));
      return;
    }
    case "number": {
      const fontSize = shape.fontSize ?? shape.size * 1.15;
      if (shape.text?.trim()) {
        const rect = numberTextRect(shape);
        const anchorX = clamp(shape.x, rect.x, rect.x + rect.width);
        const anchorY = clamp(shape.y, rect.y, rect.y + rect.height);
        context.strokeStyle = shape.color;
        context.lineWidth = Math.max(1, shape.size / 8);
        context.beginPath(); context.moveTo(shape.x, shape.y); context.lineTo(anchorX, anchorY); context.stroke();
        context.beginPath(); context.roundRect(rect.x, rect.y, rect.width, rect.height, 6);
        context.fillStyle = "#fff"; context.fill(); context.stroke();
        context.font = `${fontSize}px ${TEXT_FONT}`;
        context.textAlign = "left"; context.textBaseline = "top"; context.fillStyle = shape.color;
        shape.text.split("\n").forEach((line, index) => context.fillText(line, rect.x + 8, rect.y + 8 + index * fontSize * TEXT_LINE_HEIGHT));
      }
      context.beginPath();
      context.arc(shape.x, shape.y, shape.size, 0, Math.PI * 2);
      context.fillStyle = shape.color;
      context.fill();
      context.fillStyle = readableOn(shape.color);
      context.font = `600 ${fontSize}px ${TEXT_FONT}`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(String(shape.value), shape.x, shape.y + shape.size * 0.05);
      return;
    }
    default:
      return;
  }
}

/**
 * Renders the selected region with annotations into a canvas of exactly `region` size.
 * The same function feeds the on-screen preview and the exported pixels.
 */
export function drawScene(context: CanvasRenderingContext2D, source: HTMLCanvasElement, region: ScreenRect, shapes: readonly Shape[]) {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.filter = "none";
  context.clearRect(0, 0, region.width, region.height);
  context.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
  for (const shape of shapes) if (shape.kind === "mosaic") drawMosaic(context, source, shape, region);
  drawHighlights(context, shapes.filter((shape): shape is Extract<Shape, { kind: "highlight" }> => shape.kind === "highlight"), region);
  context.translate(-region.x, -region.y);
  for (const shape of shapes) drawVector(context, shape);
  context.restore();
}

export function renderRegion(source: HTMLCanvasElement, region: ScreenRect, shapes: readonly Shape[]) {
  const canvas = document.createElement("canvas");
  canvas.width = region.width;
  canvas.height = region.height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  drawScene(context, source, region, shapes);
  return new Uint8Array(context.getImageData(0, 0, region.width, region.height).data.buffer);
}
