import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Circle, Grid2X2, Pencil, RectangleHorizontal, Square, SquareRoundCorner, Waves } from "lucide-react";
import { drawVector, type ArrowStyle, type Tool } from "../lib/screenshot";
import { ARROW_DASHES, ARROW_STYLES, type ScreenshotOptions as Options } from "../lib/screenshotTools";

const COLORS = [
  ["#F22B24", "红色"], ["#027FFF", "蓝色"], ["#05A532", "绿色"], ["#FFBE00", "黄色"],
  ["#000000", "黑色"], ["#999999", "灰色"], ["#FFFFFF", "白色"],
];

function ArrowSample({ style, dash }: { style?: ArrowStyle; dash?: number[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, 120, 40);
    drawVector(context, { kind: "arrow", x1: 8, y1: 20, x2: 110, y2: 20, width: 3, color: "#1B77FF", style: style ?? "angle", dash });
  }, [style, dash]);
  return <canvas ref={canvas} width={120} height={40} style={{ width: 60, height: 20 }} aria-hidden="true" />;
}

export function ScreenshotOptions({ tool, value, onChange, onBegin, onEnd }: {
  tool: Tool; value: Options; onChange: (patch: Partial<Options>) => void; onBegin: () => void; onEnd: () => void;
}) {
  const [menu, setMenu] = useState<"arrow" | "dash" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => setMenu(null), [tool]);
  useLayoutEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && menu) { event.preventDefault(); event.stopImmediatePropagation(); setMenu(null); } };
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setMenu(null); };
    document.addEventListener("keydown", close, true); document.addEventListener("pointerdown", outside);
    return () => { document.removeEventListener("keydown", close, true); document.removeEventListener("pointerdown", outside); };
  }, [menu]);
  const dots = (sizes: number[], selected: number, change: (size: number) => void, label: string) => <div className="shot-option-group" role="radiogroup" aria-label={label}>
    {sizes.map((size, index) => <button className="shot-dot-button" key={size} role="radio" aria-checked={selected === size} aria-label={`${label}${["小", "中", "大"][index]}`} onClick={() => change(size)}><span className="shot-dot" style={{ width: [6, 10, 16][index], height: [6, 10, 16][index] }} /></button>)}
  </div>;
  const colors = <div className="shot-option-group" role="radiogroup" aria-label="颜色">{COLORS.map(([color, label]) => <button key={color} className="shot-swatch" role="radio" aria-checked={value.color === color} aria-label={label} style={{ background: color }} onClick={() => onChange({ color })} />)}</div>;
  const separator = <span className="shot-sep" />;
  const stroke = dots([3, 6, 9], value.stroke, size => onChange({ stroke: size, ...(tool === "mosaic" ? { mosaicRect: false } : {}) }), "线宽");
  const slider = (label: string, current: number, min: number, max: number, step: number, change: (number: number) => void, display = String(current)) => <label className="shot-range-option">{label}<input aria-label={label} type="range" min={min} max={max} step={step} value={current} onPointerDown={onBegin} onPointerUp={onEnd} onPointerCancel={onEnd} onBlur={onEnd} onChange={event => change(Number(event.target.value))} /><span>{display}</span></label>;
  const filled = tool === "rect" ? value.rectFill : value.ellipseFill;
  return <div ref={root} className="shot-options-content" onDoubleClick={event => event.stopPropagation()}>
    {tool === "arrow" && <>
      <div className="shot-choice-anchor"><button className="shot-choice" aria-label="箭头样式" aria-expanded={menu === "arrow"} onClick={() => setMenu(menu === "arrow" ? null : "arrow")}><ArrowSample style={value.arrowStyle} /><ChevronDown size={12} /></button>
        {menu === "arrow" && <div className="shot-choice-menu" role="listbox" aria-label="箭头样式">{ARROW_STYLES.map(option => <button key={option.value} role="option" aria-label={option.label} aria-selected={value.arrowStyle === option.value} onClick={() => { onChange({ arrowStyle: option.value }); setMenu(null); }}><ArrowSample style={option.value} /></button>)}</div>}
      </div>
      <div className="shot-choice-anchor"><button className="shot-choice" aria-label="箭头线型" aria-expanded={menu === "dash"} onClick={() => setMenu(menu === "dash" ? null : "dash")}><ArrowSample dash={ARROW_DASHES[value.arrowDash]} /><ChevronDown size={12} /></button>
        {menu === "dash" && <div className="shot-choice-menu" role="listbox" aria-label="箭头线型">{ARROW_DASHES.map((dash, index) => <button key={index} role="option" aria-label={`线型${index + 1}`} aria-selected={value.arrowDash === index} onClick={() => { onChange({ arrowDash: index }); setMenu(null); }}><ArrowSample dash={dash} /></button>)}</div>}
      </div>{separator}
    </>}
    {tool === "mosaic" ? <>
      <div className="shot-option-group"><button className="shot-option-icon" aria-label="像素马赛克" aria-pressed={value.mosaicMode === "pixel"} onClick={() => onChange({ mosaicMode: "pixel" })}><Grid2X2 size={20} /></button><button className="shot-option-icon" aria-label="高斯模糊" aria-pressed={value.mosaicMode === "blur"} onClick={() => onChange({ mosaicMode: "blur" })}><Waves size={20} /></button></div>
      {separator}{stroke}{separator}
      <button className="shot-option-icon" aria-label="自由马赛克" aria-pressed={!value.mosaicRect} onClick={() => onChange({ mosaicRect: false })}><Pencil size={18} /></button><button className="shot-option-icon" aria-label="矩形马赛克" aria-pressed={value.mosaicRect} onClick={() => onChange({ mosaicRect: true })}><Square size={18} /></button>{separator}
      {slider("强度", value.mosaicSize, 1, 10, 1, mosaicSize => onChange({ mosaicSize }))}
    </> : tool === "highlight" ? <>
      <div className="shot-option-group" role="radiogroup" aria-label="高亮形状">{(["rect", "ellipse", "roundRect"] as const).map((shape, index) => { const Icon = [Square, Circle, SquareRoundCorner][index]; return <button className="shot-option-icon" key={shape} role="radio" aria-label={["矩形高亮", "椭圆高亮", "圆角高亮"][index]} aria-checked={value.highlightShape === shape} onClick={() => onChange({ highlightShape: shape })}><Icon size={20} /></button>; })}</div>{separator}
      {slider("不透明度", value.highlightOpacity, 0, 1, .1, highlightOpacity => onChange({ highlightOpacity }), `${Math.round(value.highlightOpacity * 100)}%`)}{separator}
      {slider("模糊", value.highlightBlur, 1, 10, 1, highlightBlur => onChange({ highlightBlur }))}
    </> : tool !== "pipette" ? <>
      {tool === "text" ? dots([14, 24, 36], value.textSize, textSize => onChange({ textSize }), "字号") : tool === "number" ? dots([12, 24, 30], value.numberSize, numberSize => onChange({ numberSize }), "序号大小") : stroke}
      {separator}{colors}
      {(tool === "rect" || tool === "ellipse") && <>{separator}<button className="shot-option-icon" aria-label="空心" aria-pressed={!filled} onClick={() => onChange(tool === "rect" ? { rectFill: false } : { ellipseFill: false })}><Square size={18} /></button><button className="shot-option-icon" aria-label="实心" aria-pressed={filled} onClick={() => onChange(tool === "rect" ? { rectFill: true } : { ellipseFill: true })}><Square size={18} fill="currentColor" /></button>{tool === "rect" && <><button className="shot-option-icon" aria-label="直角" aria-pressed={!value.rectRounded} onClick={() => onChange({ rectRounded: false })}><RectangleHorizontal size={20} /></button><button className="shot-option-icon" aria-label="圆角" aria-pressed={value.rectRounded} onClick={() => onChange({ rectRounded: true })}><SquareRoundCorner size={20} /></button></>}</>}
      {tool === "number" && <>{separator}<input className="shot-number-input" type="number" aria-label="序号数字" min={1} max={99} value={value.numberValue} onChange={event => onChange({ numberValue: Math.min(99, Math.max(1, Number(event.target.value) || 1)) })} /></>}
    </> : null}
  </div>;
}
