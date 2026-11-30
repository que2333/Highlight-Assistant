import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { ArrowDown, ArrowUp, Check, ChevronRight, GripVertical, Loader2, Pencil, Plus, RotateCcw, Settings2, Trash2, X } from "lucide-react";
import { api, REASONING_EFFORT_OPTIONS, type AppSettings, type CustomAction, type ReasoningEffort } from "../lib/tauri";
import { DEFAULT_ACTION_ORDER, getActions, normalizeSettings } from "../lib/selection";
import { Help, Modal, RadioOptions, SettingGroup, SettingRow, Switch } from "../components/SettingsPrimitives";
import { ActionDialog, FilterDialog, ProviderDialog, ShortcutDialog } from "../components/SettingsDialogs";
import { SelectionToolbar } from "../components/SelectionToolbar";

type Dialog = "providers" | "filter" | "action" | "search" | "reset" | "quick-shortcut" | "selection-shortcut" | "models" | null;

function OpacityControl({ value, onCommit }: { value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return <><output className="opacity-value">{draft}%</output><input className="cs-range" aria-label="功能窗口透明度" type="range" min={20} max={100} value={draft} onChange={(event) => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} /></>;
}

export function SettingsWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const current = useRef<AppSettings | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const revision = useRef(0);
  const pending = useRef(0);
  const [platform, setPlatform] = useState("windows");
  const [version, setVersion] = useState("0.2.3");
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [loadingError, setLoadingError] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [editingAction, setEditingAction] = useState<CustomAction | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [searchUrl, setSearchUrl] = useState("");
  const [trusted, setTrusted] = useState(true);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState(0);
  const [updateText, setUpdateText] = useState("");
  const [updateVersion, setUpdateVersion] = useState("");
  const updateRef = useRef<Update | null>(null);
  const apply = (value: AppSettings) => { const normalized = normalizeSettings(value); current.current = normalized; setSettings(normalized); };

  const commit = useCallback((patch: Partial<AppSettings>): Promise<boolean> => {
    if (!current.current) return Promise.resolve(false);
    const next = { ...current.current, ...patch };
    current.current = next; setSettings(next);
    const ownRevision = ++revision.current;
    pending.current++;
    const result = queue.current.then(async () => {
      try {
        const saved = await api.saveSettings(next);
        if (ownRevision === revision.current) apply(saved);
        setStatus({ text: "设置已保存" });
        return true;
      } catch (error) {
        setStatus({ text: `保存失败：${String(error)}`, error: true });
        if (ownRevision === revision.current) {
          try { apply(await api.getSettings()); } catch { setStatus({ text: "无法读取已保存设置，请重新打开设置窗口。", error: true }); }
        }
        return false;
      } finally { pending.current--; }
    });
    queue.current = result;
    return result;
  }, []);

  const checkUpdate = useCallback(async () => {
    setChecking(true); setUpdateText("");
    try {
      const update = await check(); updateRef.current = update;
      setUpdateVersion(update?.version ?? "");
      setUpdateText(update ? `发现新版本 ${update.version}` : "当前已是最新版本");
    } catch (error) { setUpdateText(`检查更新失败：${String(error)}`); }
    finally { setChecking(false); }
  }, []);

  useEffect(() => {
    void Promise.all([api.getPlatform(), api.getSettings(), getVersion().catch(() => "0.2.3"), api.getStartupWarning().catch(() => null)]).then(([os, saved, appVersion, warning]) => {
      setPlatform(os); document.body.dataset.platform = os; apply(saved); setVersion(appVersion);
      if (warning) setStatus({ text: warning, error: true });
      if (os === "macos") void api.checkAccessibility(false).then(setTrusted);
    }).catch((error) => setLoadingError(String(error)));
    const listeners = [
      listen<AppSettings>("settings:updated", (event) => { if (!pending.current) apply(event.payload); }),
      listen("updater:check", () => void checkUpdate()),
      listen<boolean>("accessibility:granted", (event) => setTrusted(event.payload)),
    ];
    return () => { listeners.forEach((listener) => void listener.then((unlisten) => unlisten())); };
  }, [checkUpdate]);
  useEffect(() => { if (!status || status.error) return; const timer = setTimeout(() => setStatus(null), 1800); return () => clearTimeout(timer); }, [status]);
  useEffect(() => {
    if (platform !== "macos" || trusted) return;
    const focus = () => void api.checkAccessibility(false).then(setTrusted);
    window.addEventListener("focus", focus); return () => window.removeEventListener("focus", focus);
  }, [platform, trusted]);

  if (!settings) return <div className="settings-page flex items-center justify-center"><p role={loadingError ? "alert" : "status"}>{loadingError || "加载中…"}</p></div>;
  const actions = getActions(settings);
  const enabled = actions.filter((action) => settings.selectionActions.includes(action.id));
  const disabled = actions.filter((action) => !settings.selectionActions.includes(action.id));
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId) ?? settings.providers[0];
  const toggleAction = (id: string, enable: boolean) => {
    if (!enable && enabled.length === 1) { setStatus({ text: "至少保留一个启用的功能", error: true }); return; }
    if (enable && enabled.length >= 8) { setStatus({ text: "最多启用 8 个功能，请先禁用其他功能", error: true }); return; }
    const nextEnabled = enable ? [...enabled.map((item) => item.id), id] : enabled.filter((item) => item.id !== id).map((item) => item.id);
    void commit({ selectionActions: nextEnabled, selectionActionOrder: [...nextEnabled, ...actions.map((item) => item.id).filter((item) => !nextEnabled.includes(item))] });
  };
  const moveAction = (id: string, target: string, enable: boolean) => {
    const sourceEnabled = enabled.some((item) => item.id === id);
    if (sourceEnabled !== enable && ((enable && enabled.length >= 8) || (!enable && enabled.length === 1))) { setStatus({ text: enable ? "最多启用 8 个功能" : "至少保留一个启用的功能", error: true }); return; }
    const nextEnabled = enabled.map((item) => item.id).filter((item) => item !== id);
    const nextDisabled = disabled.map((item) => item.id).filter((item) => item !== id);
    const destination = enable ? nextEnabled : nextDisabled;
    const index = destination.indexOf(target);
    destination.splice(index < 0 ? destination.length : index, 0, id);
    void commit({ selectionActions: nextEnabled, selectionActionOrder: [...nextEnabled, ...nextDisabled] });
  };
  const actionRow = (action: typeof actions[number], enable: boolean, index: number, group: typeof actions) => <div className="action-row" key={action.id} draggable data-disabled={!enable} data-dragging={draggedId === action.id} data-drop={dropId === action.id}
    onDragStart={(event) => { event.dataTransfer.setData("text/plain", action.id); event.dataTransfer.effectAllowed = "move"; setDraggedId(action.id); }}
    onDragEnd={() => { setDraggedId(null); setDropId(null); }} onDragOver={(event) => { event.preventDefault(); setDropId(action.id); }}
    onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData("text/plain"); if (actions.some((item) => item.id === id) && id !== action.id) moveAction(id, action.id, enable); setDraggedId(null); setDropId(null); }}>
    <GripVertical size={16} aria-hidden="true" className="text-[var(--text-muted)]" /><action.icon size={18} className="action-row-icon" /><span className="action-row-name">{action.name}</span>
    <div className="action-row-ops">
      <button className="cs-icon-button" title="上移" aria-label={`上移${action.name}`} disabled={index === 0} onClick={() => moveAction(action.id, group[index - 1].id, enable)}><ArrowUp size={14} /></button>
      <button className="cs-icon-button" title="下移" aria-label={`下移${action.name}`} disabled={index === group.length - 1} onClick={() => moveAction(action.id, group[index + 2]?.id ?? "", enable)}><ArrowDown size={14} /></button>
      {settings.customActions.some((item) => item.id === action.id) && <>
        <button className="cs-icon-button" aria-label={`编辑${action.name}`} onClick={() => { setEditingAction(settings.customActions.find((item) => item.id === action.id)!); setDialog("action"); }}><Pencil size={14} /></button>
        <button className="cs-icon-button danger" aria-label={`删除${action.name}`} disabled={enable && enabled.length === 1} onClick={() => void commit({ customActions: settings.customActions.filter((item) => item.id !== action.id), selectionActions: settings.selectionActions.filter((id) => id !== action.id), selectionActionOrder: settings.selectionActionOrder.filter((id) => id !== action.id) })}><Trash2 size={14} /></button>
      </>}
      {action.id === "search" && <button className="cs-icon-button" aria-label="搜索设置" onClick={() => { setSearchUrl(settings.searchUrl); setDialog("search"); }}><Settings2 size={14} /></button>}
      <button className="cs-icon-button" title={enable ? "禁用" : "启用"} aria-label={`${enable ? "禁用" : "启用"}${action.name}`} onClick={() => toggleAction(action.id, !enable)}>{enable ? <X size={14} /> : <Plus size={14} />}</button>
    </div>
  </div>;
  const effortSelect = (field: "translateReasoningEffort" | "explainReasoningEffort" | "quickAskReasoningEffort", label: string) => <SettingRow title={label}><select aria-label={label} className="cs-select" value={settings[field]} onChange={(event) => void commit({ [field]: event.target.value as ReasoningEffort })}>{REASONING_EFFORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></SettingRow>;

  return <main className="settings-page"><div className="settings-column">
    <section className="setting-group"><header className="setting-group-title"><div className="setting-header"><h1>划词助手</h1><a className="cs-link" href="https://github.com/que2333/Highlight-Assistant/issues" target="_blank" rel="noreferrer" onClick={(event) => { event.preventDefault(); void api.openExternal(event.currentTarget.href).catch((error) => setStatus({ text: String(error), error: true })); }}>FAQ &amp; 反馈</a></div><div className="settings-enable"><span>启用</span><Switch label="启用划词助手" checked={settings.selectionEnabled} onChange={(value) => void commit({ selectionEnabled: value, autoPopupOnSelect: true })} /></div></header>{!settings.selectionEnabled && <div className="toolbar-preview"><SelectionToolbar actions={enabled} compact={settings.toolbarCompact} onAction={() => setStatus({ text: "划词助手已关闭，启用后可使用工具栏。" })} /></div>}</section>
    {platform === "macos" && !trusted && <section className="setting-group cs-fields"><p>请授予辅助功能权限，以便获取选中文本。</p><div className="cs-input-row"><button className="cs-button" onClick={() => void api.openAccessibilitySettings()}>打开系统设置</button><button className="cs-button" onClick={() => void api.resetAccessibilityPermission().catch((error) => setStatus({ text: String(error), error: true }))}>重置旧记录</button></div></section>}
    {settings.selectionEnabled && <><SettingGroup title="工具栏">
      <SettingRow title="取词方式" description="选中文本后显示工具栏，或使用按键主动触发。快捷键仅在启用划词助手时生效。"><RadioOptions label="取词方式" value={settings.selectionTriggerMode} options={[{ value: "selected", label: "选中即显示" }, ...(platform === "windows" ? [{ value: "ctrlkey" as const, label: "按下 Ctrl 键" }] : []), { value: "shortcut", label: "快捷键" }]} onChange={(value) => void commit({ selectionTriggerMode: value })} /></SettingRow>
      {settings.selectionTriggerMode === "shortcut" && <SettingRow title="取词快捷键"><button className="cs-button cs-mono" onClick={() => setDialog("selection-shortcut")}>{settings.selectionShortcut}</button></SettingRow>}
      <SettingRow title="简洁模式" description="工具栏仅显示功能图标，隐藏文字标签。"><Switch label="简洁模式" checked={settings.toolbarCompact} onChange={(value) => void commit({ toolbarCompact: value })} /></SettingRow>
    </SettingGroup>
    <SettingGroup title="功能窗口">
      <SettingRow title="跟随工具栏" description="功能窗口显示在划词位置附近，关闭后显示在屏幕中央。"><Switch label="跟随工具栏" checked={settings.followToolbar} onChange={(value) => void commit({ followToolbar: value })} /></SettingRow>
      <SettingRow title="记住窗口大小" description="保留上次调整的功能窗口大小；关闭后每次打开恢复默认大小。"><Switch label="记住窗口大小" checked={settings.rememberWindowSize} onChange={(value) => void commit({ rememberWindowSize: value })} /></SettingRow>
      <SettingRow title="自动关闭" description="窗口失去焦点后自动隐藏；已置顶的窗口不受影响。"><Switch label="自动关闭" checked={settings.autoClose} onChange={(value) => void commit({ autoClose: value })} /></SettingRow>
      <SettingRow title="自动置顶" description="新打开的功能窗口自动置顶。"><Switch label="自动置顶" checked={settings.autoPin} onChange={(value) => void commit({ autoPin: value })} /></SettingRow>
      <SettingRow title="透明度"><OpacityControl value={settings.windowOpacity} onCommit={(value) => void commit({ windowOpacity: value })} /></SettingRow>
    </SettingGroup>
    <SettingGroup title="功能" action={<div className="cs-input-row"><button className="cs-icon-button" aria-label="重置功能" title="重置功能" onClick={() => setDialog("reset")}><RotateCcw size={16} /></button><button className="cs-icon-button" aria-label="添加功能" title="添加功能" onClick={() => { setEditingAction(null); setDialog("action"); }}><Plus size={18} /></button></div>}>
      <SettingRow title="默认模型"><span className="model-name" title={provider?.model}>{provider?.model || "未设置"}</span><button className="cs-icon-button" aria-label="配置默认模型" onClick={() => setDialog("providers")}><ChevronRight size={16} /></button></SettingRow>
      <SettingRow title="翻译模型" description="可单独指定翻译模型；未指定时使用默认模型。"><select className="cs-select" aria-label="翻译模型" value={settings.translateProviderId} onChange={(event) => void commit({ translateProviderId: event.target.value })}><option value="">默认模型</option>{settings.providers.map((item) => <option key={item.id} value={item.id}>{item.name} / {item.model}</option>)}</select><button className="cs-icon-button" aria-label="模型与推理设置" onClick={() => setDialog("models")}><Settings2 size={14} /></button></SettingRow>
      <div className="toolbar-preview"><SelectionToolbar actions={enabled} compact={settings.toolbarCompact} onAction={(id) => { const item = actions.find((action) => action.id === id); setStatus({ text: `预览：${item?.name}。在其他应用选中文字后即可使用。` }); }} /></div>
      <div className="action-list" aria-label="已启用功能">{enabled.map((action, index) => actionRow(action, true, index, enabled))}</div>
      <div className="action-divider" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData("text/plain"); if (actions.some((item) => item.id === id)) moveAction(id, "", false); setDraggedId(null); setDropId(null); }}>拖动功能到上方启用，下方禁用<Help text="拖动调整顺序；最多启用 8 个功能。也可使用每行的上下移动和启用按钮。" /></div>
      <div className="action-list" aria-label="已禁用功能">{disabled.map((action, index) => actionRow(action, false, index, disabled))}</div>
      {!disabled.length && <p className="cs-empty">所有功能均已启用</p>}
    </SettingGroup>
    <SettingGroup title="高级"><SettingRow title="过滤模式" description="使用应用黑名单或白名单控制划词助手的生效范围。"><RadioOptions label="过滤模式" value={settings.selectionFilterMode} options={[{ value: "off", label: "关闭" }, { value: "whitelist", label: "白名单" }, { value: "blacklist", label: "黑名单" }]} onChange={(value) => void commit({ selectionFilterMode: value })} />{settings.selectionFilterMode !== "off" && <button className="cs-icon-button" aria-label="编辑过滤列表" onClick={() => setDialog("filter")}><Pencil size={14} /></button>}</SettingRow></SettingGroup>
    </>}
    <SettingGroup title="应用设置">
      <SettingRow title="快捷问答" description="使用全局快捷键打开独立的 AI 对话窗口。"><button className="cs-button cs-mono" onClick={() => setDialog("quick-shortcut")}>{settings.quickAskShortcut}</button></SettingRow>
      <SettingRow title="开机启动"><Switch label="开机启动" checked={settings.launchAtLogin} onChange={(value) => void commit({ launchAtLogin: value })} /></SettingRow>
      <SettingRow title="模型服务"><button className="cs-button" onClick={() => setDialog("providers")}>管理供应商<ChevronRight size={14} /></button></SettingRow>
      <SettingRow title="版本"><span className="cs-field-hint">v{version}</span><button className="cs-button" disabled={checking} onClick={() => void checkUpdate()}>{checking && <Loader2 size={13} className="animate-spin" />}检查更新</button></SettingRow>
      {updateText && <p role="status" className="cs-field-hint mt-3" style={{ overflowWrap: "anywhere" }}>{updateText}</p>}
      {updateVersion && <button className="cs-button mt-3" disabled={installing} onClick={() => { setInstalling(true); let downloaded = 0; let total = 0; void updateRef.current?.downloadAndInstall((event) => { if (event.event === "Started") total = event.data.contentLength ?? 0; if (event.event === "Progress") { downloaded += event.data.chunkLength; if (total) setProgress(Math.round(downloaded / total * 100)); } }).then(() => relaunch()).catch((error) => { setInstalling(false); setUpdateText(String(error)); }); }}>{installing ? `下载中 ${progress}%` : `安装 v${updateVersion}`}</button>}
    </SettingGroup>
    <footer className="settings-footnote"><span>划词助手</span><span>设置自动保存</span></footer>
  </div>
  {status && <div className="settings-status" role={status.error ? "alert" : "status"} data-error={status.error}>{!status.error && <Check size={14} />}<span>{status.text}</span><button className="cs-icon-button" aria-label="关闭提示" onClick={() => setStatus(null)}><X size={12} /></button></div>}
  {dialog === "providers" && <ProviderDialog settings={settings} onSave={commit} onClose={() => setDialog(null)} />}
  {dialog === "filter" && settings.selectionFilterMode !== "off" && <FilterDialog mode={settings.selectionFilterMode} values={settings[settings.selectionFilterMode]} onSave={(values) => commit({ [settings.selectionFilterMode]: values })} onClose={() => setDialog(null)} />}
  {dialog === "action" && <ActionDialog action={editingAction} settings={settings} onClose={() => setDialog(null)} onSave={(action) => commit({ customActions: [...settings.customActions.filter((item) => item.id !== action.id), action], selectionActionOrder: settings.selectionActionOrder.includes(action.id) ? settings.selectionActionOrder : [...settings.selectionActionOrder, action.id] })} />}
  {(dialog === "quick-shortcut" || dialog === "selection-shortcut") && <ShortcutDialog title={dialog === "quick-shortcut" ? "快捷问答快捷键" : "取词快捷键"} value={dialog === "quick-shortcut" ? settings.quickAskShortcut : settings.selectionShortcut} onSave={(value) => commit(dialog === "quick-shortcut" ? { quickAskShortcut: value } : { selectionShortcut: value })} onClose={() => setDialog(null)} />}
  {dialog === "search" && <Modal title="搜索设置" onClose={() => setDialog(null)} footer={<><button className="cs-button" onClick={() => setDialog(null)}>取消</button><button className="cs-button cs-button-primary" disabled={!/^https?:\/\//.test(searchUrl) || !searchUrl.includes("{{text}}") } onClick={() => void commit({ searchUrl }).then((saved) => { if (saved) setDialog(null); })}>确定</button></>}><label className="cs-field">搜索地址<input className="cs-input" value={searchUrl} onChange={(event) => setSearchUrl(event.target.value)} /><span className="cs-field-hint">使用 HTTP(S) 地址，并以 {"{{text}}"} 代表搜索关键词。</span></label></Modal>}
  {dialog === "reset" && <Modal title="重置功能" onClose={() => setDialog(null)} footer={<><button className="cs-button" onClick={() => setDialog(null)}>取消</button><button className="cs-button cs-button-primary" onClick={() => void commit({ selectionActions: ["explain", "translate", "search", "copy"], selectionActionOrder: DEFAULT_ACTION_ORDER, customActions: [] }).then((saved) => { if (saved) setDialog(null); })}>重置</button></>}><p>恢复默认功能与顺序，并删除所有自定义功能？模型服务和其他设置会保留。</p></Modal>}
  {dialog === "models" && <Modal title="模型设置" onClose={() => setDialog(null)}><div className="cs-fields"><SettingRow title="目标语言"><select className="cs-select" aria-label="默认目标语言" value={settings.translateTargetLang} onChange={(event) => void commit({ translateTargetLang: event.target.value })}><option value="zh-CN">中文（简体）</option><option value="en">英语</option><option value="ja">日语</option><option value="ko">韩语</option><option value="fr">法语</option></select></SettingRow>{effortSelect("translateReasoningEffort", "翻译思考强度")}{effortSelect("explainReasoningEffort", "其他功能思考强度")}{effortSelect("quickAskReasoningEffort", "快捷问答思考强度")}<SettingRow title="显示思考过程"><Switch label="显示思考过程" checked={settings.showReasoning} onChange={(value) => void commit({ showReasoning: value })} /></SettingRow></div></Modal>}
  </main>;
}
