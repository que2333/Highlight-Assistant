import { useEffect, useId, useRef, type ReactNode } from "react";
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
    <div className="setting-label"><span>{title}</span>{description && <Help text={description} />}</div>
    <div className="setting-control">{children}</div>
  </div>;
}

export function Help({ text }: { text: string }) {
  const tooltipId = useId();
  return <span className="cs-help" tabIndex={0} aria-label={text}>
    <CircleHelp size={14} aria-describedby={tooltipId} />
    <span className="cs-tooltip" role="tooltip" id={tooltipId}>{text}</span>
  </span>;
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
