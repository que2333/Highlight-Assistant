import { useRef, useState } from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";

export function Select({ label, value, options, onValueChange, disabled = false }: {
  label: string;
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  onValueChange: (value: string) => void;
  disabled?: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <SelectPrimitive.Root value={`option:${value}`} onValueChange={next => onValueChange(next.slice(7))} open={open} onOpenChange={setOpen} disabled={disabled}>
    <SelectPrimitive.Trigger ref={trigger} className="cs-select cs-select-trigger" aria-label={label} title={options.find(option => option.value === value)?.label}>
      <SelectPrimitive.Value /><SelectPrimitive.Icon asChild><ChevronDown size={14} aria-hidden="true" /></SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
    <SelectPrimitive.Portal container={trigger.current?.closest("dialog") ?? undefined}>
      <SelectPrimitive.Content className="cs-select-menu" position="popper" align="end" sideOffset={5} collisionPadding={10} onEscapeKeyDown={event => event.stopPropagation()}>
        <SelectPrimitive.ScrollUpButton className="cs-select-scroll"><ChevronUp size={14} /></SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport className="cs-select-options">
          {options.map(option => <SelectPrimitive.Item className="cs-select-option" key={option.value} value={`option:${option.value}`} disabled={option.disabled}>
            <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
            <SelectPrimitive.ItemIndicator className="cs-select-check"><Check size={14} /></SelectPrimitive.ItemIndicator>
          </SelectPrimitive.Item>)}
        </SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className="cs-select-scroll"><ChevronDown size={14} /></SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  </SelectPrimitive.Root>;
}
