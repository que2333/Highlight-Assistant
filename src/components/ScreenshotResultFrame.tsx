import type { ReactNode, RefObject, UIEventHandler } from "react";
import { X } from "lucide-react";
import { AppIcon } from "./AppIcon";

export function ScreenshotResultFrame({ title, onClose, children, scrollRef, onScroll }: {
  title: string; onClose: () => void; children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>; onScroll?: UIEventHandler<HTMLDivElement>;
}) {
  return <div className="xw-result-window">
    <header className="xw-result-header" data-tauri-drag-region><span data-tauri-drag-region><AppIcon size={24} />{title}</span><button aria-label="关闭窗口" onClick={onClose}><X size={18} /></button></header>
    <div className="xw-result-content" ref={scrollRef} onScroll={onScroll}>{children}</div>
  </div>;
}
