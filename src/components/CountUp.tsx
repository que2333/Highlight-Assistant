import { useEffect, useRef } from "react";
import { animate, useReducedMotion } from "motion/react";

export function CountUp({ value }: { value: number }) {
  const text = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);
  const reduced = useReducedMotion();
  useEffect(() => {
    const start = previous.current;
    previous.current = value;
    const control = animate(start, value, {
      duration: reduced ? 0 : 0.25,
      ease: "easeOut",
      onUpdate: current => { if (text.current) text.current.textContent = Math.round(current).toLocaleString("zh-CN"); },
    });
    return () => control.stop();
  }, [value, reduced]);
  return <span aria-label={String(value)}><span ref={text} aria-hidden="true">{value.toLocaleString("zh-CN")}</span></span>;
}
