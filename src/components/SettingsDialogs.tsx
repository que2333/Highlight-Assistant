import { useEffect, useState } from "react";
import { Eye, EyeOff, Loader2, Plus, Trash2 } from "lucide-react";
import { api, type AppSettings, type CustomAction, type ProviderConfig } from "../lib/tauri";
import { ACTION_ICONS } from "../lib/selection";
import { Modal } from "./SettingsPrimitives";
import { Select } from "./Select";

export function ProviderDialog({ settings, onSave, onClose }: {
  settings: AppSettings; onSave: (patch: Partial<AppSettings>) => Promise<boolean>; onClose: () => void;
}) {
  const [providers, setProviders] = useState(settings.providers.map((provider) => ({ ...provider })));
  const [activeId, setActiveId] = useState(settings.activeProviderId);
  const [selectedId, setSelectedId] = useState(settings.activeProviderId);
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [messageError, setMessageError] = useState(false);
  const provider = providers.find((item) => item.id === selectedId) ?? providers[0];
  const update = (patch: Partial<ProviderConfig>) => setProviders((current) => current.map((item) => item.id === provider.id ? { ...item, ...patch } : item));
  const draft = (): AppSettings => {
    const active = providers.find((item) => item.id === activeId) ?? providers[0];
    return { ...settings, providers, activeProviderId: active.id, baseUrl: active.baseUrl, apiKey: active.apiKey, model: active.model };
  };
  const task = async (name: string, run: () => Promise<void>) => {
    setBusy(name); setMessage(""); setMessageError(false);
    try { await run(); } catch (error) { setMessageError(true); setMessage(String(error)); } finally { setBusy(""); }
  };
  const save = () => task("save", async () => {
    if (providers.some((item) => !/^https?:\/\//.test(item.baseUrl.trim()) || !item.model.trim())) throw new Error("请为每个供应商填写 HTTP(S) API 地址和模型 ID。");
    const next = draft();
    if (await onSave({ providers: next.providers, activeProviderId: next.activeProviderId, baseUrl: next.baseUrl, apiKey: next.apiKey, model: next.model })) onClose();
  });
  return <Modal title="模型服务" wide onClose={onClose} footer={<>
    <button className="cs-button" onClick={onClose}>取消</button>
    <button className="cs-button cs-button-primary" disabled={!!busy} onClick={() => void save()}>{busy === "save" && <Loader2 size={14} className="animate-spin" />}保存</button>
  </>}>
    <div className="provider-layout">
      <nav className="provider-sidebar" aria-label="模型供应商">
        {providers.map((item) => <button key={item.id} aria-current={item.id === selectedId} onClick={() => { setSelectedId(item.id); setModels([]); setMessage(""); }}>{item.name}{item.id === activeId ? " · 默认" : ""}</button>)}
        <button onClick={() => {
          const next = { id: crypto.randomUUID(), name: "自定义供应商", baseUrl: "https://", apiKey: "", model: "" };
          setProviders([...providers, next]); setSelectedId(next.id); setModels([]);
        }}><Plus size={13} className="inline mr-1" />添加供应商</button>
      </nav>
      <div className="cs-fields">
        <label className="cs-field">名称<input className="cs-input" value={provider.name} onChange={(event) => update({ name: event.target.value })} /></label>
        <label className="cs-field">API 地址<input className="cs-input cs-mono" value={provider.baseUrl} placeholder="https://api.example.com/v1" onChange={(event) => update({ baseUrl: event.target.value })} /><span className="cs-field-hint">兼容 OpenAI Chat Completions 接口；本地 Ollama 可不填密钥。</span></label>
        <div className="cs-field"><label htmlFor="provider-key">API 密钥</label><div className="cs-input-row"><input id="provider-key" className="cs-input cs-mono" type={showKey ? "text" : "password"} value={provider.apiKey} autoComplete="off" onChange={(event) => update({ apiKey: event.target.value })} /><button className="cs-icon-button" aria-label={showKey ? "隐藏密钥" : "显示密钥"} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={16} /> : <Eye size={16} />}</button></div>
          {provider.baseUrl.includes("opencode.ai") && <button className="cs-link text-left" disabled={!!busy} onClick={() => void task("import", async () => { update({ apiKey: await api.importOpencodeKey() }); setMessage("已导入，保存后生效。"); })}>从本机 OpenCode 导入密钥</button>}
        </div>
        <div className="cs-field"><label htmlFor="provider-model">模型 ID</label><div className="cs-input-row"><input id="provider-model" className="cs-input cs-mono" value={provider.model} onChange={(event) => update({ model: event.target.value })} /><button className="cs-button" disabled={!!busy} onClick={() => void task("models", async () => { const ids = await api.fetchAvailableModels(provider.baseUrl, provider.apiKey); setModels(ids); setMessage(`已获取 ${ids.length} 个模型`); })}>{busy === "models" ? "获取中…" : "获取模型"}</button></div></div>
        {models.length > 0 && <div className="cs-tags" style={{ maxHeight: 120, overflowY: "auto" }}>{models.map((model) => <button key={model} onClick={() => update({ model })}>{model}</button>)}</div>}
        <div className="cs-input-row flex-wrap">
          <button className="cs-button" disabled={!!busy} onClick={() => void task("test", async () => { setMessage(await api.testAiConnection({ ...draft(), baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model, activeProviderId: provider.id })); })}>{busy === "test" && <Loader2 size={14} className="animate-spin" />}检查连接</button>
          <button className="cs-button" disabled={provider.id === activeId} onClick={() => setActiveId(provider.id)}>设为默认</button>
          <button className="cs-icon-button danger" aria-label="删除供应商" disabled={providers.length === 1} onClick={() => { const remaining = providers.filter((item) => item.id !== provider.id); setProviders(remaining); setSelectedId(remaining[0].id); if (activeId === provider.id) setActiveId(remaining[0].id); }}><Trash2 size={15} /></button>
        </div>
        {message && <p role={messageError ? "alert" : "status"} className={`cs-field-hint ${messageError ? "cs-error" : "cs-success"}`} style={{ overflowWrap: "anywhere" }}>{message}</p>}
      </div>
    </div>
  </Modal>;
}

export function ActionDialog({ action, settings, onSave, onClose }: {
  action: CustomAction | null; settings: AppSettings; onSave: (action: CustomAction) => Promise<boolean>; onClose: () => void;
}) {
  const [draft, setDraft] = useState<CustomAction>(action ?? { id: `custom-${crypto.randomUUID()}`, name: "", icon: "sparkles", prompt: "", providerId: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!draft.name.trim() || !draft.prompt.trim()) { setError("请填写名称和提示词。"); return; }
    if (!action && settings.customActions.length >= 10) { setError("最多添加 10 个自定义功能，请先删除不再使用的功能。"); return; }
    setSaving(true);
    if (await onSave({ ...draft, name: draft.name.trim(), prompt: draft.prompt.trim() })) onClose();
    setSaving(false);
  };
  return <Modal title={action ? "编辑功能" : "添加功能"} onClose={onClose} footer={<><button className="cs-button" onClick={onClose}>取消</button><button className="cs-button cs-button-primary" disabled={saving} onClick={() => void submit()}>确定</button></>}>
    <div className="cs-fields">
      <label className="cs-field">名称<input autoFocus className="cs-input" maxLength={16} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /><span className="cs-field-hint">最多 16 个字符</span></label>
      <div className="cs-field"><span>图标</span><div className="cs-tags">{Object.entries(ACTION_ICONS).map(([name, Icon]) => <button key={name} title={name} aria-label={name} aria-pressed={draft.icon === name} style={draft.icon === name ? { borderColor: "var(--accent)", color: "var(--switch-color)" } : {}} onClick={() => setDraft({ ...draft, icon: name })}><Icon size={18} /></button>)}</div></div>
      <div className="cs-field"><span>模型</span><Select label="自定义功能模型" value={draft.providerId} onValueChange={value => setDraft({ ...draft, providerId: value })} options={[{ value: "", label: "默认模型" }, ...settings.providers.map(provider => ({ value: provider.id, label: `${provider.name} / ${provider.model}` }))]} /></div>
      <label className="cs-field">提示词<textarea className="cs-textarea" rows={7} value={draft.prompt} placeholder="请解释以下内容：{{text}}" onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} /><span className="cs-field-hint">使用 {"{{text}}"} 插入选中文本；未填写变量时，选中文本将追加到提示词后。</span></label>
      {error && <p className="cs-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

export function FilterDialog({ mode, values, onSave, onClose }: {
  mode: "whitelist" | "blacklist"; values: string[]; onSave: (values: string[]) => Promise<boolean>; onClose: () => void;
}) {
  const [items, setItems] = useState(values);
  const [input, setInput] = useState("");
  const [saving, setSaving] = useState(false);
  const add = () => { const next = input.split(/[\n,;]/).map((value) => value.trim().toLowerCase()).filter(Boolean); setItems([...new Set([...items, ...next])]); setInput(""); };
  return <Modal title={mode === "blacklist" ? "编辑黑名单" : "编辑白名单"} onClose={onClose} footer={<><button className="cs-button" onClick={onClose}>取消</button><button className="cs-button cs-button-primary" disabled={saving} onClick={() => { setSaving(true); void onSave([...new Set([...items, ...input.split(/[\n,;]/).map((value) => value.trim().toLowerCase()).filter(Boolean)])]).then((saved) => { setSaving(false); if (saved) onClose(); }); }}>确定</button></>}>
    <p className="cs-field-hint">{mode === "blacklist" ? "以下应用不显示划词工具栏。" : "仅在以下应用显示划词工具栏。"} Windows 填写进程名（如 notepad.exe），macOS 填写 Bundle ID。</p>
    <div className="cs-input-row mt-4"><input aria-label="应用标识" className="cs-input" placeholder="例如 notepad.exe" value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }} /><button className="cs-button" disabled={!input.trim()} onClick={add}><Plus size={14} />添加</button></div>
    <div className="filter-list">{items.length ? items.map((item) => <div className="filter-list-row" key={item}><span>{item}</span><button className="cs-icon-button danger" aria-label={`移除 ${item}`} onClick={() => setItems(items.filter((value) => value !== item))}><Trash2 size={14} /></button></div>) : <p className="cs-empty">列表为空</p>}</div>
  </Modal>;
}

export function ShortcutDialog({ title, value, onSave, onClose }: {
  title: string; value: string; onSave: (shortcut: string, onError: (message: string) => void) => Promise<boolean>; onClose: () => void;
}) {
  const [shortcut, setShortcut] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void api.setShortcutRecording(true).catch((reason) => setError(String(reason)));
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") return;
      event.preventDefault(); event.stopPropagation();
      const modifiers = [event.metaKey && "Super", event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift"].filter(Boolean);
      if (!modifiers.length || /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/.test(event.code)) return;
      const code = event.code.replace(/^Key|^Digit/, "");
      if (/^[A-Z0-9]$|^F\d{1,2}$|^(Space|Enter|Tab|Backspace|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(code)) { setShortcut([...modifiers, code].join("+")); setError(""); }
    };
    window.addEventListener("keydown", keydown, true);
    return () => { window.removeEventListener("keydown", keydown, true); void api.setShortcutRecording(false); };
  }, []);
  return <Modal title={title} onClose={saving ? () => undefined : onClose} footer={<><button className="cs-button" disabled={saving} onClick={onClose}>取消</button><button className="cs-button cs-button-primary" disabled={saving} onClick={() => { setSaving(true); setError(""); void onSave(shortcut, setError).then((saved) => { if (saved) onClose(); }).catch(() => setError("快捷键未能保存，请重试。其他设置不受影响。")).finally(() => setSaving(false)); }}>确定</button></>}><div className="cs-fields"><p className="cs-field-hint">按下新的组合键（包含 Ctrl、Alt、Shift 或 Win），按 Esc 取消。</p><output className="window-source cs-mono" aria-live="polite">{shortcut}</output>{error && <p role="alert" className="cs-error">{error}</p>}</div></Modal>;
}
