import { useEffect, useRef, type CSSProperties } from "react";
import { Check, CircleAlert, TriangleAlert, X } from "lucide-react";

export interface StatusMessage { text: string; title?: string; error?: boolean; warning?: boolean }

export function StatusToast({ status, onClose, style, inline = false }: {
  status: StatusMessage | null; onClose?: () => void; style?: CSSProperties; inline?: boolean;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!status || !close.current) return;
    const timer = setTimeout(() => close.current?.(), status.error || status.warning ? 5000 : 1800);
    return () => clearTimeout(timer);
  }, [status]);
  if (!status) return null;
  const Icon = status.error ? CircleAlert : status.warning ? TriangleAlert : Check;
  return <div className={`settings-status${inline ? " settings-status-inline" : ""}`} role={status.error || status.warning ? "alert" : "status"} data-error={status.error} data-warning={status.warning} style={style} title={status.title ?? status.text}>
    <Icon size={14} className={!status.error && !status.warning ? "settings-status-success" : undefined} />
    <span>{status.text}</span>
    {onClose && <button className="cs-icon-button" aria-label="关闭提示" onClick={onClose}><X size={12} /></button>}
  </div>;
}
