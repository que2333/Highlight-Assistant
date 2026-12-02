import type { ArrowStyle, HighlightShape, Shape } from "./screenshot";

export interface ScreenshotOptions {
  color: string;
  stroke: number;
  rectFill: boolean;
  rectRounded: boolean;
  ellipseFill: boolean;
  arrowStyle: ArrowStyle;
  arrowDash: number;
  mosaicMode: "pixel" | "blur";
  mosaicSize: number;
  mosaicRect: boolean;
  highlightShape: HighlightShape;
  highlightOpacity: number;
  highlightBlur: number;
  textSize: number;
  numberSize: number;
  numberValue: number;
}

export const DEFAULT_SCREENSHOT_OPTIONS: ScreenshotOptions = {
  color: "#F22B24", stroke: 3, rectFill: false, rectRounded: true, ellipseFill: false,
  arrowStyle: "triangle", arrowDash: 0, mosaicMode: "pixel", mosaicSize: 5, mosaicRect: false,
  highlightShape: "roundRect", highlightOpacity: .5, highlightBlur: 5,
  textSize: 14, numberSize: 12, numberValue: 1,
};

export const ARROW_STYLES: { value: ArrowStyle; label: string }[] = [
  { value: "triangle", label: "单向实心箭头" }, { value: "doubleTriangle", label: "双向实心箭头" },
  { value: "arrow", label: "箭形" }, { value: "angle", label: "单向折线箭头" },
  { value: "doubleAngle", label: "双向折线箭头" }, { value: "doubleMark", label: "两端标记" },
];

export const ARROW_DASHES = [[], [10, 5, 10, 5], [5, 5], [10, 5, 5, 5], [5, 5, 5, 5, 10, 5, 5, 5, 5, 5]];
export const SCREENSHOT_SHORTCUTS: Record<string, string> = {
  rect: "Digit1", ellipse: "Digit2", arrow: "Digit3", pen: "Digit4", mosaic: "Digit5", text: "Digit6",
  highlight: "Digit7", number: "Digit8", pipette: "Digit9", translate: "KeyF", explain: "KeyJ",
  qrcode: "KeyQ", scroll: "KeyC", wrap: "KeyK", pin: "KeyR", save: "KeyS", copy: "Enter",
};

export const SCREENSHOT_SHORTCUT_LABELS: Record<string, string> = {
  rect: "矩形", ellipse: "圆形", arrow: "箭头", pen: "画笔", mosaic: "马赛克", text: "文字",
  highlight: "高亮", number: "序号", pipette: "取色", translate: "翻译", explain: "解释",
  qrcode: "二维码", scroll: "长截图", wrap: "带壳截图", pin: "贴图", save: "保存", copy: "复制",
};

export const IMAGE_LANGUAGES = [
  ["zh-CN", "中文（简体）"], ["zh-TW", "中文（繁體）"], ["en", "English（英文）"], ["ja", "日本語（日语）"],
  ["ko", "한국어（韩语）"], ["fr", "Français（法语）"], ["de", "Deutsch（德语）"], ["es", "Español（西班牙语）"],
  ["it", "Italiano（意大利语）"], ["pt", "Português（葡萄牙语）"], ["ru", "Русский（俄语）"],
];

export function shortcutLabel(code: string) {
  return code.replace(/^Digit/, "").replace(/^Key/, "").replace("Space", "空格");
}

export function optionsForShape(options: ScreenshotOptions, shape: Shape, scale: number): ScreenshotOptions {
  const next = { ...options };
  if ("color" in shape) next.color = shape.color;
  if ("width" in shape && shape.width) next.stroke = shape.width / scale / (shape.kind === "mosaic" ? 5 : 1);
  switch (shape.kind) {
    case "rect": next.rectFill = shape.fill; next.rectRounded = shape.radius > 0; break;
    case "ellipse": next.ellipseFill = shape.fill; break;
    case "arrow": next.arrowStyle = shape.style ?? "triangle"; next.arrowDash = Math.max(0, ARROW_DASHES.findIndex(dash => JSON.stringify(dash) === JSON.stringify((shape.dash ?? []).map(value => value / scale)))); break;
    case "text": next.textSize = shape.size / scale; break;
    case "number": next.numberSize = shape.size / scale; next.numberValue = shape.value; break;
    case "mosaic": next.mosaicMode = shape.mode; next.mosaicSize = shape.size / scale / (shape.mode === "pixel" ? 5 : 10); next.mosaicRect = !shape.points; break;
    case "highlight": next.highlightShape = shape.shape ?? "roundRect"; next.highlightOpacity = shape.opacity ?? .5; next.highlightBlur = (shape.blur ?? 50 * scale) / scale / 10; break;
  }
  return next;
}

export function applyShapeOptions(shape: Shape, options: ScreenshotOptions, scale: number): Shape {
  const color = options.color;
  const width = options.stroke * scale;
  switch (shape.kind) {
    case "rect": return { ...shape, color, width, fill: options.rectFill, radius: options.rectRounded ? 10 * scale : 0 };
    case "ellipse": return { ...shape, color, width, fill: options.ellipseFill };
    case "arrow": return { ...shape, color, width, style: options.arrowStyle, dash: ARROW_DASHES[options.arrowDash].map(value => value * scale) };
    case "pen": return { ...shape, color, width };
    case "text": return { ...shape, color, size: options.textSize * scale };
    case "number": return { ...shape, color, value: options.numberValue, size: options.numberSize * scale, fontSize: [14, 24, 36][Math.max(0, [12, 24, 30].indexOf(options.numberSize))] * scale };
    case "mosaic": return { ...shape, mode: options.mosaicMode, size: options.mosaicSize * (options.mosaicMode === "pixel" ? 5 : 10) * scale, width: width * 5 };
    case "highlight": return { ...shape, shape: options.highlightShape, opacity: options.highlightOpacity, blur: options.highlightBlur * 10 * scale };
  }
}
