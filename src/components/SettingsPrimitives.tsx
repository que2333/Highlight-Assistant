import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleHelp, X } from "lucide-react";

export function Switch({ checked, onChange, label, disabled = false }: {
  checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean;
}) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label}
    disabled={disabled} className="cs-switch" onClick={() => onChange(!checked)}>
    <span className="cs-switch-thumb" />
  </button>;
}

export function SettingGroup({ title, action, children, id }: {
  title: string; action?: ReactNode; children: ReactNode; id?: string;
}) {
  return <section className="setting-group" id={id}>
    <header className="setting-group-title"><h2>{title}</h2>{action}</header>
    <div className="setting-group-body">{children}</div>
  </section>;
}

export function SettingRow({ title, description, children }: {
  title: string; description?: string; children: ReactNode;
}) {
  return <div className="setting-row">
    <div className="setting-copy"><div className="setting-label"><span>{title}</span></div>{description && <p className="setting-description">{description}</p>}</div>
    <div className="setting-control">{children}</div>
  </div>;
}

export function Help({ text }: { text: string }) {
  const tooltipId = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tooltip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const element = tooltip.current;
    if (!element) return;
    element.showPopover?.();
    const place = () => {
      if (!anchor.current) return;
      const target = anchor.current.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const left = Math.max(8, Math.min(target.left + target.width / 2 - box.width / 2, window.innerWidth - box.width - 8));
      const above = target.top - box.height - 8;
      const top = above >= 8 ? above : Math.min(target.bottom + 8, window.innerHeight - box.height - 8);
      setPosition({ left, top: Math.max(8, top) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      element.hidePopover?.();
    };
  }, [open, text]);
  const close = () => { setOpen(false); setPosition(null); };
  return <><span ref={anchor} className="cs-help" tabIndex={0} aria-label={text} aria-describedby={open ? tooltipId : undefined}
    onPointerEnter={() => setOpen(true)} onPointerLeave={() => { if (document.activeElement !== anchor.current) close(); }}
    onFocus={() => setOpen(true)} onBlur={close} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
    <CircleHelp size={14} />
  </span>{open && createPortal(<span ref={tooltip} popover="manual" className="cs-tooltip" role="tooltip" id={tooltipId}
    style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? "visible" : "hidden" }}>{text}</span>, document.body)}</>;
}

export function Modal({ title, children, onClose, footer, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; footer?: ReactNode; wide?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>("[autofocus]")?.focus();
    return () => { dialog?.close(); previousFocus?.focus(); };
  }, []);
  return <dialog ref={dialogRef} className={`cs-dialog ${wide ? "cs-dialog-wide" : ""}`}
    aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="cs-dialog-header"><h2 id={titleId}>{title}</h2>
      <button type="button" className="cs-icon-button" aria-label="关闭对话框" onClick={onClose}><X size={16} /></button>
    </header>
    <div className="cs-dialog-body">{children}</div>
    {footer && <footer className="cs-dialog-footer">{footer}</footer>}
  </dialog>;
}

export function RadioOptions<Value extends string>({ value, options, onChange, label }: {
  value: Value; options: { value: Value; label: string }[]; onChange: (value: Value) => void; label: string;
}) {
  const groupName = useId();
  return <div className="cs-radio-group" role="radiogroup" aria-label={label}>
    {options.map((option) => <label key={option.value}>
      <input type="radio" name={groupName} value={option.value} checked={value === option.value}
        onChange={() => onChange(option.value)} /><span>{option.label}</span>
    </label>)}
  </div>;
}
