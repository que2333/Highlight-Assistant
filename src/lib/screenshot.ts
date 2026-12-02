import type { ScreenRect } from "./tauri";

export type Tool = "rect" | "ellipse" | "arrow" | "pen" | "mosaic" | "text" | "highlight" | "number" | "pipette";
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export interface Point { x: number; y: number }
interface Box { x1: number; y1: number; x2: number; y2: number }

/** All coordinates and sizes are image pixels in the captured desktop. */
export type Shape =
  | Box & { kind: "rect"; color: string; width: number; fill: boolean; radius: number }
  | Box & { kind: "ellipse"; color: string; width: number; fill: boolean }
  | Box & { kind: "arrow"; color: string; width: number }
  | Box & { kind: "mosaic"; mode: "pixel" | "blur"; size: number; points?: number[]; width?: number }
  | Box & { kind: "highlight"; mode: "dim" | "blur"; size: number }
  | { kind: "pen"; points: number[]; color: string; width: number }
  | { kind: "text"; x: number; y: number; text: string; color: string; size: number }
  | { kind: "number"; x: number; y: number; value: number; color: string; size: number };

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

export function contains(rect: ScreenRect, point: Point) {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

export function clampPoint(point: Point, rect: ScreenRect): Point {
  return { x: clamp(point.x, rect.x, rect.x + rect.width), y: clamp(point.y, rect.y, rect.y + rect.height) };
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

function drawMosaic(context: CanvasRenderingContext2D, source: HTMLCanvasElement, shape: Extract<Shape, { kind: "mosaic" }>, region: ScreenRect) {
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
  for (const mode of ["blur", "dim"] as const) {
    const group = shapes.filter((shape) => shape.mode === mode);
    if (!group.length) continue;
    const { canvas, context: layer } = scratch(region.width, region.height);
    if (mode === "dim") {
      layer.fillStyle = "rgb(0 0 0 / 0.5)";
      layer.fillRect(0, 0, region.width, region.height);
    } else {
      layer.filter = `blur(${group[0].size}px)`;
      layer.drawImage(context.canvas, 0, 0);
      layer.filter = "none";
    }
    for (const shape of group) {
      const rect = localRect(shape, region);
      if (rect) layer.clearRect(rect.x, rect.y, rect.width, rect.height);
    }
    context.drawImage(canvas, 0, 0, region.width, region.height, 0, 0, region.width, region.height);
  }
}

function readableOn(color: string) {
  return ["#ffffff", "#faad14", "#ffbe00"].includes(color.toLowerCase()) ? "#1f1f1f" : "#ffffff";
}

function drawVector(context: CanvasRenderingContext2D, shape: Shape) {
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
      const head = Math.min(length, shape.width * 3 + 10);
      const half = head * 0.42;
      const ux = dx / length;
      const uy = dy / length;
      const baseX = shape.x2 - ux * head;
      const baseY = shape.y2 - uy * head;
      context.strokeStyle = shape.color;
      context.fillStyle = shape.color;
      context.lineWidth = shape.width;
      context.beginPath();
      context.moveTo(shape.x1, shape.y1);
      context.lineTo(shape.x2 - ux * head * 0.7, shape.y2 - uy * head * 0.7);
      context.stroke();
      context.beginPath();
      context.moveTo(shape.x2, shape.y2);
      context.lineTo(baseX - uy * half, baseY + ux * half);
      context.lineTo(baseX + uy * half, baseY - ux * half);
      context.closePath();
      context.fill();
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
      context.beginPath();
      context.arc(shape.x, shape.y, shape.size, 0, Math.PI * 2);
      context.fillStyle = shape.color;
      context.fill();
      context.fillStyle = readableOn(shape.color);
      context.font = `600 ${Math.round(shape.size * 1.15)}px ${TEXT_FONT}`;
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
