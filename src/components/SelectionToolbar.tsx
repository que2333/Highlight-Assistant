import { useState } from "react";
import { Check } from "lucide-react";
import { AppIcon } from "./AppIcon";
import type { SelectionAction } from "../lib/selection";

export function SelectionToolbar({ actions, compact, onAction, onPrepare, draggable = false, copied = false }: {
  actions: SelectionAction[]; compact: boolean; onAction: (action: string) => void; onPrepare?: (action: string) => void; draggable?: boolean; copied?: boolean;
}) {
  const [active, setActive] = useState<string | null>(null);
  return <div className="selection-toolbar" data-ui="selection.toolbar">
    <div className="selection-toolbar-logo" data-tauri-drag-region={draggable || undefined}>
      <AppIcon size={22} />
    </div>
    {actions.map((action) => {
      const Icon = action.id === "copy" && copied ? Check : action.icon;
      return <button type="button" key={action.id} title={compact ? action.name : undefined}
        aria-label={action.name} onClick={() => onAction(action.id)}
        onPointerEnter={() => onPrepare?.(action.id)} onFocus={() => onPrepare?.(action.id)}
        onPointerDown={() => setActive(action.id)} onPointerUp={() => setActive(null)}
        onPointerLeave={() => setActive(null)} data-active={active === action.id} data-copied={action.id === "copy" && copied}>
        <Icon size={16} />{!compact && <span>{action.name}</span>}
      </button>;
    })}
  </div>;
}
