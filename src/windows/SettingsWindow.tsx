import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { ArrowDown, ArrowUp, Check, ChevronRight, FolderOpen, GripVertical, Pencil, Plus, RotateCcw, Settings2, Trash2, X } from "lucide-react";
import { api, type AppSettings, type CustomAction } from "../lib/tauri";
import { DEFAULT_ACTION_ORDER, getActions, normalizeSettings } from "../lib/selection";
import { Help, Modal, RadioOptions, SettingGroup, SettingRow, Switch } from "../components/SettingsPrimitives";
import { ActionDialog, FilterDialog, ProviderDialog, ShortcutDialog } from "../components/SettingsDialogs";
import { SelectionToolbar } from "../components/SelectionToolbar";
import { ReasoningControl } from "../components/ReasoningControl";

type Dialog = "providers" | "filter" | "action" | "search" | "reset" | "quick-shortcut" | "selection-shortcut" | "screenshot-shortcut" | "scroll-shortcut" | "models" | null;
const SHORTCUT_DIALOGS = {
  "quick-shortcut": { title: "快捷问答快捷键", key: "quickAskShortcut" },
  "selection-shortcut": { title: "取词快捷键", key: "selectionShortcut" },
  "screenshot-shortcut": { title: "截图快捷键", key: "screenshotShortcut" },
  "scroll-shortcut": { title: "长截图快捷键", key: "scrollScreenshotShortcut" },
} as const;

function OpacityControl({ value, onCommit }: { value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return <><output className="opacity-value">{draft}%</output><input className="cs-range" aria-label="功能窗口透明度" type="range" min={20} max={100} value={draft} onChange={(event) => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} /></>;
}

function SaveFolderControl({ value, onCommit, onOpen, onChoose }: { value: string; onCommit: (value: string) => void; onOpen: () => void; onChoose: () => void }) {
  const [draft, setDraft] = useState(value);
  const [placeholder, setPlaceholder] = useState("");
  useEffect(() => setDraft(value), [value]);
  useEffect(() => { void api.getScreenshotDefaultDir().then(setPlaceholder).catch(() => undefined); }, []);
  const commit = () => { const next = draft.trim(); if (next !== value) onCommit(next); else setDraft(value); };
  return <><input className="cs-input screenshot-folder" aria-label="截图保存位置" placeholder={placeholder} spellCheck={false} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /><button className="cs-button" onClick={onChoose}>选择</button><button className="cs-button" onClick={onOpen}><FolderOpen size={14} />打开</button></>;
}

export function SettingsWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const current = useRef<AppSettings | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const revision = useRef(0);
  const pending = useRef(0);
  const [platform, setPlatform] = useState("windows");
  const [version, setVersion] = useState("0.2.6");
  const [status, setStatus] = useState<{ text: string; error?: boolean; warning?: boolean } | null>(null);
  const [loadingError, setLoadingError] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [editingAction, setEditingAction] = useState<CustomAction | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [searchUrl, setSearchUrl] = useState("");
  const [trusted, setTrusted] = useState(true);
  const [retention, setRetention] = useState<number | null>(null);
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
        const warning = await api.getStartupWarning().catch(() => null);
        setStatus({ text: warning ?? "设置已保存", warning: !!warning });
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

  const checkUpdate = useCallback(() => {
    void api.openExternal("https://github.com/que2333/Highlight-Assistant/releases").catch((error) => setStatus({ text: String(error), error: true }));
  }, []);

  useEffect(() => {
    const listener = listen<string>("screenshot:cleanup-error", (event) => setStatus({ text: event.payload, error: true }));
    return () => { void listener.then((unlisten) => unlisten()); };
  }, []);

  useEffect(() => {
    void Promise.all([api.getPlatform(), api.getSettings(), getVersion().catch(() => "0.2.6"), api.getStartupWarning().catch(() => null)]).then(([os, saved, appVersion, warning]) => {
      setPlatform(os); document.body.dataset.platform = os; apply(saved); setVersion(appVersion);
      if (warning) setStatus({ text: warning, warning: true });
      if (os === "macos") void api.checkAccessibility(false).then(setTrusted);
    }).catch((error) => setLoadingError(String(error)));
    const listeners = [
      listen<AppSettings>("settings:updated", (event) => { if (!pending.current) apply(event.payload); }),
      listen("updater:check", () => void checkUpdate()),
      listen<boolean>("accessibility:granted", (event) => setTrusted(event.payload)),
    ];
    return () => { listeners.forEach((listener) => void listener.then((unlisten) => unlisten())); };
  }, [checkUpdate]);
  useEffect(() => { if (!status || status.error || status.warning) return; const timer = setTimeout(() => setStatus(null), 1800); return () => clearTimeout(timer); }, [status]);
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
  const effortSelect = (field: "translateReasoningEffort" | "explainReasoningEffort" | "quickAskReasoningEffort", label: string) => <SettingRow title={label}><ReasoningControl label={label} value={settings[field]} onChange={(value) => void commit({ [field]: value })} /></SettingRow>;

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
      <SettingRow title="自动关闭" description="窗口失去焦点后自动关闭；已置顶的窗口不受影响。"><Switch label="自动关闭" checked={settings.autoClose} onChange={(value) => void commit({ autoClose: value })} /></SettingRow>
      <SettingRow title="自动置顶" description="新打开的划词结果窗口自动置顶；快捷问答记住上次手动选择的状态。"><Switch label="自动置顶" checked={settings.autoPin} onChange={(value) => void commit({ autoPin: value })} /></SettingRow>
      <SettingRow title="透明度"><OpacityControl value={settings.windowOpacity} onCommit={(value) => void commit({ windowOpacity: value })} /></SettingRow>
    </SettingGroup>
    <SettingGroup title="功能" action={<div className="cs-input-row"><button className="cs-icon-button" aria-label="重置功能" title="重置功能" onClick={() => setDialog("reset")}><RotateCcw size={16} /></button><button className="cs-icon-button" aria-label="添加功能" title={settings.customActions.length >= 10 ? "最多添加 10 个自定义功能" : "添加功能"} disabled={settings.customActions.length >= 10} onClick={() => { setEditingAction(null); setDialog("action"); }}><Plus size={18} /></button></div>}>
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
    {platform === "windows" && <SettingGroup title="截图">
      <SettingRow title="截图快捷键" description="按下快捷键后框选屏幕区域，可标注、复制、保存或贴图；工具栏中按 C 转长截图，按 K 选择带壳截图。也可从托盘菜单开始截图。"><button className="cs-button cs-mono" onClick={() => setDialog("screenshot-shortcut")}>{settings.screenshotShortcut}</button></SettingRow>
      <SettingRow title="长截图快捷键" description="框选需要滚动的区域，点击开始后自动滚动并拼接。也可从托盘菜单开始长截图或带壳截图。"><button className="cs-button cs-mono" onClick={() => setDialog("scroll-shortcut")}>{settings.scrollScreenshotShortcut || "未设置"}</button></SettingRow>
      <SettingRow title="截图时隐藏本应用窗口" description="截图前暂时隐藏设置、快捷问答和划词结果窗口，结束后恢复。贴图不会被隐藏。"><Switch label="截图时隐藏本应用窗口" checked={settings.screenshotHideWindows} onChange={(value) => void commit({ screenshotHideWindows: value })} /></SettingRow>
      <SettingRow title="自动保存" description="点击对号时复制图片，并自动保存到下方文件夹。下载按钮可另外选择保存路径；手动导出的文件不受保留期限影响。"><Switch label="截图自动保存" checked={settings.screenshotAutoSave} onChange={(value) => void commit({ screenshotAutoSave: value })} /></SettingRow>
      <SettingRow title="保存位置" description="自动保存的截图存放在此处。下载时选定的新文件夹也会被记住。留空使用默认位置。"><SaveFolderControl value={settings.screenshotSaveDir} onCommit={(value) => void commit({ screenshotSaveDir: value })} onChoose={() => void api.chooseScreenshotFolder().then((path) => { if (path) void commit({ screenshotSaveDir: path }); }).catch((error) => setStatus({ text: String(error), error: true }))} onOpen={() => void api.openScreenshotFolder().catch((error) => setStatus({ text: String(error), error: true }))} /></SettingRow>
      <SettingRow title="图片保留时间" description="只清理本程序记录的自动保存图片；你手动导出、修改或放入文件夹的其他图片会保留。"><select className="cs-select" aria-label="图片保留时间" value={settings.screenshotRetentionDays} onChange={(event) => { const days = Number(event.target.value); if (days > 0 && (settings.screenshotRetentionDays === 0 || days < settings.screenshotRetentionDays)) setRetention(days); else void commit({ screenshotRetentionDays: days }); }}><option value={0}>永久</option><option value={30}>30 天</option><option value={15}>15 天</option><option value={7}>7 天</option></select></SettingRow>
      <SettingRow title="图片 AI 模型" description="用于截图解释和翻译，请选择支持图片输入的模型。留空跟随当前模型。"><select className="cs-select" aria-label="图片 AI 模型" value={settings.screenshotProviderId} onChange={(event) => void commit({ screenshotProviderId: event.target.value })}><option value="">跟随当前模型</option>{settings.providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name} · {provider.model}</option>)}</select></SettingRow>
    </SettingGroup>}
    <SettingGroup title="应用设置">
      <SettingRow title="快捷问答" description="使用全局快捷键打开独立的 AI 对话窗口。"><button className="cs-button cs-mono" onClick={() => setDialog("quick-shortcut")}>{settings.quickAskShortcut}</button></SettingRow>
      <SettingRow title="开机启动"><Switch label="开机启动" checked={settings.launchAtLogin} onChange={(value) => void commit({ launchAtLogin: value })} /></SettingRow>
      <SettingRow title="模型服务"><button className="cs-button" onClick={() => setDialog("providers")}>管理供应商<ChevronRight size={14} /></button></SettingRow>
      <SettingRow title="版本"><span className="cs-field-hint">v{version}</span><button className="cs-button" onClick={checkUpdate}>查看发布版本</button></SettingRow>
    </SettingGroup>
    <footer className="settings-footnote"><span>划词助手</span><span>设置自动保存</span></footer>
  </div>
  {status && <div className="settings-status" role={status.error || status.warning ? "alert" : "status"} data-error={status.error} data-warning={status.warning}>{!status.error && !status.warning && <Check size={14} className="settings-status-success" />}<span>{status.text}</span><button className="cs-icon-button" aria-label="关闭提示" onClick={() => setStatus(null)}><X size={12} /></button></div>}
  {retention !== null && <Modal title={`修改图片保留时间为 ${retention} 天`} onClose={() => setRetention(null)} footer={<><button className="cs-button" onClick={() => setRetention(null)}>取消</button><button className="cs-button cs-button-primary" onClick={() => void commit({ screenshotRetentionDays: retention }).then((saved) => { if (saved) setRetention(null); })}>确定</button></>}><p>超过 {retention} 天的自动保存截图将被永久删除，此操作无法撤销。手动导出的图片不受影响。</p></Modal>}
  {dialog === "providers" && <ProviderDialog settings={settings} onSave={commit} onClose={() => setDialog(null)} />}
  {dialog === "filter" && settings.selectionFilterMode !== "off" && <FilterDialog mode={settings.selectionFilterMode} values={settings[settings.selectionFilterMode]} onSave={(values) => commit({ [settings.selectionFilterMode]: values })} onClose={() => setDialog(null)} />}
  {dialog === "action" && <ActionDialog action={editingAction} settings={settings} onClose={() => setDialog(null)} onSave={(action) => commit({ customActions: [...settings.customActions.filter((item) => item.id !== action.id), action], selectionActionOrder: settings.selectionActionOrder.includes(action.id) ? settings.selectionActionOrder : [...settings.selectionActionOrder, action.id] })} />}
  {dialog && dialog in SHORTCUT_DIALOGS && (() => { const item = SHORTCUT_DIALOGS[dialog as keyof typeof SHORTCUT_DIALOGS]; return <ShortcutDialog title={item.title} value={settings[item.key]} onSave={(value) => commit({ [item.key]: value })} onClose={() => setDialog(null)} />; })()}
  {dialog === "search" && <Modal title="搜索设置" onClose={() => setDialog(null)} footer={<><button className="cs-button" onClick={() => setDialog(null)}>取消</button><button className="cs-button cs-button-primary" disabled={!/^https?:\/\//.test(searchUrl) || !searchUrl.includes("{{text}}") } onClick={() => void commit({ searchUrl }).then((saved) => { if (saved) setDialog(null); })}>确定</button></>}><label className="cs-field">搜索地址<input className="cs-input" value={searchUrl} onChange={(event) => setSearchUrl(event.target.value)} /><span className="cs-field-hint">使用 HTTP(S) 地址，并以 {"{{text}}"} 代表搜索关键词。</span></label></Modal>}
  {dialog === "reset" && <Modal title="重置功能" onClose={() => setDialog(null)} footer={<><button className="cs-button" onClick={() => setDialog(null)}>取消</button><button className="cs-button cs-button-primary" onClick={() => void commit({ selectionActions: ["explain", "translate", "search", "copy"], selectionActionOrder: DEFAULT_ACTION_ORDER, customActions: [] }).then((saved) => { if (saved) setDialog(null); })}>重置</button></>}><p>恢复默认功能与顺序，并删除所有自定义功能？模型服务和其他设置会保留。</p></Modal>}
  {dialog === "models" && <Modal title="模型设置" onClose={() => setDialog(null)}><div className="cs-fields"><SettingRow title="目标语言"><select className="cs-select" aria-label="默认目标语言" value={settings.translateTargetLang} onChange={(event) => void commit({ translateTargetLang: event.target.value })}><option value="zh-CN">中文（简体）</option><option value="en">英语</option><option value="ja">日语</option><option value="ko">韩语</option><option value="fr">法语</option></select></SettingRow>{effortSelect("translateReasoningEffort", "翻译思考强度")}{effortSelect("explainReasoningEffort", "其他功能思考强度")}{effortSelect("quickAskReasoningEffort", "快捷问答思考强度")}<SettingRow title="显示思考过程"><Switch label="显示思考过程" checked={settings.showReasoning} onChange={(value) => void commit({ showReasoning: value })} /></SettingRow></div></Modal>}
  </main>;
}
