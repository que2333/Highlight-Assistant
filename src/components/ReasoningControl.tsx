import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import * as Slider from "@radix-ui/react-slider";
import { ChevronDown, Gauge } from "lucide-react";
import { REASONING_EFFORT_OPTIONS, type ReasoningEffort } from "../lib/tauri";

const SLIDER_OPTIONS = REASONING_EFFORT_OPTIONS.filter((option) => option.value !== "default");

export function ReasoningControl({ value, onChange, disabled = false, label = "响应设置" }: {
  value: ReasoningEffort; onChange: (value: ReasoningEffort) => void; disabled?: boolean; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const [peakBurst, setPeakBurst] = useState(0);
  const pointerDown = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [wheelTarget, setWheelTarget] = useState<HTMLDivElement | null>(null);
  const wheelDelta = useRef(0);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const currentIndex = Math.max(0, SLIDER_OPTIONS.findIndex((option) => option.value === value));
  const currentLabel = REASONING_EFFORT_OPTIONS.find((option) => option.value === value)?.label ?? "默认";
  const isPeak = value !== "default" && currentIndex === SLIDER_OPTIONS.length - 1;
  const changeIndex = (index: number) => {
    const next = SLIDER_OPTIONS[Math.max(0, Math.min(SLIDER_OPTIONS.length - 1, Math.round(index)))];
    if (disabled || !next || next.value === value) return;
    if (next === SLIDER_OPTIONS[SLIDER_OPTIONS.length - 1]) setPeakBurst((current) => current + 1);
    onChange(next.value);
  };
  useEffect(() => {
    if (!open) return;
    const element = wheelTarget;
    const onWheel = (event: WheelEvent) => {
      if (disabled || event.ctrlKey || event.metaKey || event.deltaY === 0) return;
      const delta = event.deltaMode === 0 ? event.deltaY : Math.sign(event.deltaY) * 40;
      const next = Math.max(0, Math.min(SLIDER_OPTIONS.length - 1, currentIndex + (delta < 0 ? 1 : -1)));
      if (next === currentIndex) { wheelDelta.current = 0; return; }
      event.preventDefault(); event.stopPropagation();
      if (Math.sign(wheelDelta.current) !== Math.sign(delta)) wheelDelta.current = 0;
      wheelDelta.current += delta;
      if (wheelTimer.current) clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => { wheelDelta.current = 0; }, 120);
      if (Math.abs(wheelDelta.current) >= 40) { wheelDelta.current = 0; changeIndex(next); }
    };
    element?.addEventListener("wheel", onWheel, { passive: false });
    return () => { element?.removeEventListener("wheel", onWheel); };
  }, [open, wheelTarget, currentIndex, disabled, value, onChange]);
  useEffect(() => () => { if (wheelTimer.current) clearTimeout(wheelTimer.current); }, []);
  return <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); setPeakBurst(0); setDragValue(null); pointerDown.current = false; }}>
    <Popover.Trigger asChild><button ref={trigger} type="button" className="reasoning-trigger" aria-label={label} title={label} disabled={disabled}>
      <Gauge size={14} /><span>{currentLabel}</span><ChevronDown size={13} />
    </button></Popover.Trigger>
    <Popover.Portal container={trigger.current?.closest("dialog") ?? undefined}><Popover.Content className="cs-popover reasoning-popover" side="top" align="end" sideOffset={8} collisionPadding={8} aria-label={label}
      onEscapeKeyDown={(event) => { event.preventDefault(); event.stopPropagation(); setOpen(false); }}>
      <div className="reasoning-header"><div className="reasoning-current"><span>强度:</span><strong aria-live="polite">{currentLabel}</strong></div>
        <div className="reasoning-quick-actions">
          {value !== "default" && <button type="button" disabled={disabled} onClick={() => onChange("default")}>默认</button>}
          {value !== "none" && <button type="button" disabled={disabled} onClick={() => onChange("none")}>关闭</button>}
        </div>
      </div>
      <div className="reasoning-slider-section"><div className="reasoning-endpoints" aria-hidden="true"><span>更快</span><span>更智能</span></div>
        <div className="reasoning-wheel-target" ref={setWheelTarget}>
          <Slider.Root className="reasoning-slider" data-peak={isPeak || undefined} data-dragging={dragValue !== null || undefined}
            min={0} max={SLIDER_OPTIONS.length - 1} step={dragValue === null ? 1 : 0.001} value={[dragValue ?? currentIndex]} disabled={disabled}
            onValueChange={([next]) => { if (dragValue !== null) setDragValue(next); changeIndex(next); }}
            onValueCommit={() => setDragValue(null)}
            onPointerDownCapture={(event) => { if (!disabled && event.button === 0) { pointerDown.current = true; if ((event.target as HTMLElement).closest("[data-slot=slider-thumb]")) setDragValue(currentIndex); } }}
            onPointerMoveCapture={() => { if (pointerDown.current && dragValue === null) setDragValue(currentIndex); }}
            onPointerUp={() => { pointerDown.current = false; }}
            onLostPointerCapture={() => { pointerDown.current = false; setDragValue(null); }}
            onPointerCancel={() => { pointerDown.current = false; setDragValue(null); }}>
            <Slider.Track className="reasoning-track"><Slider.Range className="reasoning-range" /></Slider.Track>
            <Slider.Thumb data-slot="slider-thumb" className="reasoning-thumb" aria-label="强度" aria-valuetext={currentLabel} />
          </Slider.Root>
          <div className="reasoning-steps" aria-hidden="true">{SLIDER_OPTIONS.map((option, index) => <span key={option.value} data-current={index === currentIndex} style={{ left: `${index / (SLIDER_OPTIONS.length - 1) * 100}%` }} />)}</div>
          {isPeak && peakBurst > 0 && <span key={peakBurst} className="reasoning-splash" aria-hidden="true"><span /><span /><span /><span /><span /></span>}
        </div>
      </div>
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
