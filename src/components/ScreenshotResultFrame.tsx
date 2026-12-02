import type { ReactNode, RefObject, UIEventHandler } from "react";
import { X } from "lucide-react";
import { AppIcon } from "./AppIcon";

export function ScreenshotResultFrame({ title, onClose, children, scrollRef, onScroll }: {
  title: string; onClose: () => void; children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>; onScroll?: UIEventHandler<HTMLDivElement>;
}) {
  return <div className="window-frame">
    <header className="window-header" data-tauri-drag-region><div className="window-title" data-tauri-drag-region><AppIcon size={20} /><span>{title}</span></div><div className="window-buttons"><button className="cs-icon-button danger" aria-label="关闭窗口" onClick={onClose}><X size={13} /></button></div></header>
    <div className="window-content" ref={scrollRef} onScroll={onScroll}>{children}</div>
  </div>;
}
