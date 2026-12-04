import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { Images, MessageCircle, Power, Scan, Settings } from "lucide-react";
import { api } from "../lib/tauri";

const items = [
  { id: "ask", label: "打开助手", icon: MessageCircle },
  { id: "screenshot", label: "截图", icon: Scan },
  { id: "images", label: "我的图片", icon: Images },
  { id: "settings", label: "设置", icon: Settings },
  { id: "quit", label: "退出", icon: Power },
] as const;

export function TrayMenuWindow() {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const menu = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    let frame = 0;
    const listener = listen("tray-menu:open", () => {
      if (!live) return;
      setActive(-1); setBusy(false);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => menu.current?.focus({ preventScroll: true }));
    });
    void listener.then(() => { if (live) return api.lazyWindowReady(); }).catch(console.error);
    return () => { live = false; cancelAnimationFrame(frame); void listener.then(unlisten => unlisten()); };
  }, []);
  const dismiss = () => void api.hideWindow("tray-menu");
  const keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); dismiss(); return; }
    const index = event.key === "ArrowDown" ? (active + 1) % items.length : event.key === "ArrowUp" ? (active < 0 ? items.length - 1 : (active + items.length - 1) % items.length) : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : null;
    if (index === null) return;
    event.preventDefault(); setActive(index); buttons.current[index]?.focus();
  };
  return <div className="tray-menu-shell" onContextMenu={event => event.preventDefault()} onPointerDown={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <div ref={menu} className="tray-menu" role="menu" tabIndex={-1} aria-label="划词助手" onKeyDown={keydown}>
      {items.map(({ id, label, icon: Icon }, index) => <button type="button" role="menuitem" key={id} ref={node => { buttons.current[index] = node; }} tabIndex={active === index ? 0 : -1} disabled={busy} className={id === "quit" ? "tray-menu-quit" : undefined} onFocus={() => setActive(index)} onClick={() => { setBusy(true); void api.trayMenuAction(id).catch(error => { console.error(error); setBusy(false); }); }}><Icon size={16} strokeWidth={1.7} aria-hidden="true" /><span>{label}</span></button>)}
    </div>
  </div>;
}
