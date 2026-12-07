import type { ReactNode } from "react";
import { LazyMotion, domAnimation, useReducedMotion } from "motion/react";
import * as motion from "motion/react-m";

export function SurfaceTransition({ children, className }: { children: ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  return <LazyMotion features={domAnimation} strict><motion.div className={className}
    initial={reduced ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: reduced ? 0 : 0.16, ease: "easeOut" }}>{children}</motion.div></LazyMotion>;
}
