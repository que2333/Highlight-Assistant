import { useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Search } from "lucide-react";
import type { ProviderConfig } from "../lib/tauri";

export function ModelPicker({ providers, value, onChange, disabled = false }: {
  providers: ProviderConfig[]; value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const selected = providers.find((provider) => provider.id === value);
  const name = selected ? `${selected.name}: ${selected.model}` : "选择模型";
  const filtered = providers.filter((provider) => `${provider.name} ${provider.model}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const choose = (id: string) => { onChange(id); setOpen(false); };
  return <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); setQuery(""); setActiveIndex(Math.max(0, providers.findIndex((provider) => provider.id === value))); }}>
    <Popover.Trigger asChild><button type="button" className="chat-model-select" aria-label={`选择模型：${name}`} title={name} disabled={disabled}><span>{name}</span><ChevronDown size={13} /></button></Popover.Trigger>
    <Popover.Portal><Popover.Content className="cs-popover model-picker" side="bottom" align="start" sideOffset={6} collisionPadding={8} aria-label="选择模型" onEscapeKeyDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActiveIndex((current) => filtered.length ? (current + (event.key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length : 0); }
        if (event.key === "Home" || event.key === "End") { event.preventDefault(); setActiveIndex(event.key === "Home" ? 0 : Math.max(0, filtered.length - 1)); }
        if (event.key === "Enter" && filtered[activeIndex]) { event.preventDefault(); choose(filtered[activeIndex].id); }
      }}>
      <div className="model-picker-search"><Search size={15} /><input aria-label="搜索模型" placeholder="搜索模型…" role="combobox" aria-autocomplete="list" aria-controls={listId} aria-expanded={open} aria-activedescendant={filtered[activeIndex] ? `${listId}-${activeIndex}` : undefined} value={query} onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }} /></div>
      <div className="model-picker-list" role="listbox" aria-label="模型" id={listId}>
        {filtered.map((provider, index) => <button type="button" role="option" tabIndex={-1} id={`${listId}-${index}`} key={provider.id} aria-selected={provider.id === value} data-active={activeIndex === index} className="model-picker-option" onPointerMove={() => setActiveIndex(index)} onClick={() => choose(provider.id)}>
          <span><strong>{provider.model}</strong><small>{provider.name}</small></span>{provider.id === value && <Check size={15} />}
        </button>)}
        {!filtered.length && <p className="cs-empty">没有匹配的模型</p>}
      </div>
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
