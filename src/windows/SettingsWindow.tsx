import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { ArrowDown, ArrowUp, Check, Cloud, GripVertical, Pencil, Plus, RotateCcw, Scan, Settings2, TextSelect, Trash2, X } from "lucide-react";
import { api, type AppSettings, type CustomAction } from "../lib/tauri";
import { DEFAULT_ACTION_ORDER, getActions, normalizeSettings } from "../lib/selection";
import { Help, Modal, RadioOptions, SettingGroup, SettingRow, Switch } from "../components/SettingsPrimitives";
import { ActionDialog, FilterDialog, ProviderDialog, ShortcutDialog } from "../components/SettingsDialogs";
import { SelectionToolbar } from "../components/SelectionToolbar";
import { ReasoningControl } from "../components/ReasoningControl";
import { ScreenshotSettings } from "../components/ScreenshotSettings";
import { StatusToast } from "../components/StatusToast";
import { SettingsQueue } from "../lib/settingsQueue";
import { UpdateDialog } from "../components/UpdateDialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { SurfaceTransition } from "../components/SurfaceTransition";
import { AppIcon } from "../components/AppIcon";
import { AskAiIcon } from "../components/AskAiIcon";
import { Select } from "../components/Select";

const SETTINGS_SECTIONS = [
  { id: "selection", title: "划词助手", description: "取词方式、工具栏与功能窗口", icon: TextSelect },
  { id: "screenshot", title: "截图", description: "截图工具、快捷键与保存方式", icon: Scan },
  { id: "quick", title: "快捷助手", description: "启动方式与剪贴板偏好", icon: AskAiIcon },
  { id: "models", title: "模型服务", description: "供应商、功能模型与响应偏好", icon: Cloud },
  { id: "general", title: "通用设置", description: "启动偏好与版本更新", icon: Settings2 },
] as const;

type Dialog = "providers" | "filter" | "action" | "search" | "reset" | "quick-shortcut" | "selection-shortcut" | "screenshot-shortcut" | "scroll-shortcut" | "updates" | null;
const SHORTCUT_DIALOGS = {
  "quick-shortcut": { title: "快捷助手快捷键", key: "quickAskShortcut" },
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

export function SettingsWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const queue = useRef<SettingsQueue<AppSettings> | null>(null);
  if (!queue.current) queue.current = new SettingsQueue(async value => normalizeSettings(await api.saveSettings(value)), setSettings, api.getSettings);
  const [platform, setPlatform] = useState("windows");
  const [version, setVersion] = useState("");
  const [status, setStatus] = useState<{ text: string; error?: boolean; warning?: boolean } | null>(null);
  const [loadingError, setLoadingError] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [editingAction, setEditingAction] = useState<CustomAction | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [searchUrl, setSearchUrl] = useState("");
  const [trusted, setTrusted] = useState(true);
  const [quickAssistantVisit, setQuickAssistantVisit] = useState(0);
  const [section, setSection] = useState("selection");
  const contentRef = useRef<HTMLDivElement>(null);
  const settingsReady = settings !== null;
  useEffect(() => {
    if (settingsReady && quickAssistantVisit > 0) setSection("quick");
  }, [settingsReady, quickAssistantVisit]);
  useEffect(() => { contentRef.current?.scrollTo(0, 0); }, [section]);
  const apply = (value: AppSettings) => queue.current!.replace(normalizeSettings(value));

  const commit = useCallback(async (patch: Partial<AppSettings>, onError?: (message: string) => void): Promise<boolean> => {
    try {
      await queue.current!.commit(patch);
      setStatus({ text: "设置已保存" });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (onError) { setStatus(null); onError(message); }
      else setStatus({ text: `保存失败：${message}`, error: true });
      return false;
    }
  }, []);

  const checkUpdate = useCallback(() => {
    setDialog("updates");
  }, []);

  useEffect(() => {
    const listener = listen<string>("screenshot:cleanup-error", (event) => setStatus({ text: event.payload, error: true }));
    return () => { void listener.then((unlisten) => unlisten()); };
  }, []);

  useEffect(() => {
    let active = true;
    const loaded = Promise.all([api.getPlatform(), api.getSettings(), getVersion().catch(() => "未知"), api.getStartupWarning().catch(() => null)]).then(([os, saved, appVersion, warning]) => {
      if (!active) return;
      setPlatform(os); document.body.dataset.platform = os; apply(saved); setVersion(appVersion);
      if (warning) setStatus({ text: warning, warning: true });
      if (os === "macos") void api.checkAccessibility(false).then(setTrusted);
    }).catch((error) => setLoadingError(String(error)));
    const listeners = [
      listen("settings:close-request", () => {
        void queue.current!.flush().then(() => api.finishSettingsClose())
          .catch(() => setStatus({ text: "窗口暂时无法关闭，请稍后重试。", error: true }));
      }),
      listen<AppSettings>("settings:updated", (event) => { if (!queue.current!.isSaving) apply(event.payload); }),
      listen("updater:check", () => void checkUpdate()),
      listen("settings:quick-assistant", () => setQuickAssistantVisit((visit) => visit + 1)),
      listen<boolean>("accessibility:granted", (event) => setTrusted(event.payload)),
    ];
    void Promise.all([loaded, ...listeners]).then(() => { if (active) return api.lazyWindowReady(); }).catch((error) => { if (active) setLoadingError(String(error)); });
    return () => { active = false; listeners.forEach((listener) => void listener.then((unlisten) => unlisten())); };
  }, [checkUpdate]);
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
  const actionRow = (action: typeof actions[number], enable: boolean, index: number, group: typeof actions) => <div className="action-row" key={action.id} data-disabled={!enable} data-dragging={draggedId === action.id} data-drop={dropId === action.id}
    onPointerDown={event => { if ((event.target as HTMLElement).closest("button")) return; event.currentTarget.draggable = true; }}
    onDragStart={(event) => { event.dataTransfer.setData("text/plain", action.id); event.dataTransfer.effectAllowed = "move"; setDraggedId(action.id); }}
    onDragEnd={event => { event.currentTarget.draggable = false; setDraggedId(null); setDropId(null); }} onDragOver={(event) => { event.preventDefault(); setDropId(action.id); }}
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

  const currentSection = SETTINGS_SECTIONS.find(item => item.id === section) ?? SETTINGS_SECTIONS[0];
  return <main className="settings-page settings-workspace"><Tabs className="settings-shell" value={section} onValueChange={setSection} orientation="vertical">
    <aside className="settings-sidebar">
      <div className="settings-brand"><AppIcon size={32} /><div><strong>划词助手</strong><span>偏好设置</span></div></div>
      <TabsList className="settings-nav" aria-label="设置分类">{SETTINGS_SECTIONS.filter(item => item.id !== "screenshot" || platform === "windows").map(({ id, title, icon: Icon }) => <TabsTrigger className="settings-nav-item" key={id} value={id} aria-label={title} title={title}><Icon size={18} aria-hidden="true" /><span>{title}</span></TabsTrigger>)}</TabsList>
      <div className="settings-sidebar-footer"><Check size={14} aria-hidden="true" /><span>设置自动保存</span><span className="settings-version">v{version}</span></div>
    </aside>
    <div className="settings-main" ref={contentRef}><div className="settings-column">
    <header className="settings-page-heading"><h1>{currentSection.title}</h1><p>{currentSection.description}</p></header>
    <TabsContent value="selection"><SurfaceTransition>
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
      <SettingRow title="自动置顶" description="新打开的划词结果窗口自动置顶。快捷助手记住上次手动选择的状态。"><Switch label="自动置顶" checked={settings.autoPin} onChange={(value) => void commit({ autoPin: value })} /></SettingRow>
      <SettingRow title="透明度"><OpacityControl value={settings.windowOpacity} onCommit={(value) => void commit({ windowOpacity: value })} /></SettingRow>
    </SettingGroup>
    <SettingGroup title="功能" action={<div className="cs-input-row"><button className="cs-icon-button" aria-label="重置功能" title="重置功能" onClick={() => setDialog("reset")}><RotateCcw size={16} /></button><button className="cs-icon-button" aria-label="添加功能" title={settings.customActions.length >= 10 ? "最多添加 10 个自定义功能" : "添加功能"} disabled={settings.customActions.length >= 10} onClick={() => { setEditingAction(null); setDialog("action"); }}><Plus size={18} /></button></div>}>
      <div className="toolbar-preview"><SelectionToolbar actions={enabled} compact={settings.toolbarCompact} onAction={(id) => { const item = actions.find((action) => action.id === id); setStatus({ text: `预览：${item?.name}。在其他应用选中文字后即可使用。` }); }} /></div>
      <div className="action-list" aria-label="已启用功能">{enabled.map((action, index) => actionRow(action, true, index, enabled))}</div>
      <div className="action-divider" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData("text/plain"); if (actions.some((item) => item.id === id)) moveAction(id, "", false); setDraggedId(null); setDropId(null); }}>拖动功能到上方启用，下方禁用<Help text="拖动调整顺序；最多启用 8 个功能。也可使用每行的上下移动和启用按钮。" /></div>
      <div className="action-list" aria-label="已禁用功能">{disabled.map((action, index) => actionRow(action, false, index, disabled))}</div>
      {!disabled.length && <p className="cs-empty">所有功能均已启用</p>}
    </SettingGroup>
    <SettingGroup title="高级"><SettingRow title="过滤模式" description="使用应用黑名单或白名单控制划词助手的生效范围。"><RadioOptions label="过滤模式" value={settings.selectionFilterMode} options={[{ value: "off", label: "关闭" }, { value: "whitelist", label: "白名单" }, { value: "blacklist", label: "黑名单" }]} onChange={(value) => void commit({ selectionFilterMode: value })} />{settings.selectionFilterMode !== "off" && <button className="cs-icon-button" aria-label="编辑过滤列表" onClick={() => setDialog("filter")}><Pencil size={14} /></button>}</SettingRow></SettingGroup>
    </>}
    </SurfaceTransition></TabsContent>
    <TabsContent value="screenshot"><SurfaceTransition>{platform === "windows" && <ScreenshotSettings settings={settings} onCommit={commit} onError={text => setStatus({ text, error: true })} onShortcut={setDialog} feedback={status} />}</SurfaceTransition></TabsContent>
    <TabsContent value="quick"><SurfaceTransition>
    <SettingGroup title="快捷助手" id="quick-assistant-settings">
      <SettingRow title="启用快捷助手" description="通过快捷键、托盘菜单或划词工具栏打开快捷助手。">
        <Switch label="启用快捷助手" checked={settings.quickAskEnabled} onChange={(value) => void commit({ quickAskEnabled: value })} />
      </SettingRow>
      {settings.quickAskEnabled && <>
        <SettingRow title="点击托盘图标启动">
          <Switch label="点击托盘图标启动" checked={settings.quickAskTrayClick} onChange={(value) => void commit({ quickAskTrayClick: value })} />
        </SettingRow>
        <SettingRow title="启动时读取剪贴板" description="打开快捷助手时预览剪贴板里的文字，选择操作后才发送。">
          <Switch label="启动时读取剪贴板" checked={settings.quickAskReadClipboard} onChange={(value) => void commit({ quickAskReadClipboard: value })} />
        </SettingRow>
        <SettingRow title="快捷键"><button className="cs-button cs-mono" onClick={() => setDialog("quick-shortcut")}>{settings.quickAskShortcut}</button></SettingRow>
      </>}
    </SettingGroup>
    </SurfaceTransition></TabsContent>
    <TabsContent value="models"><SurfaceTransition>
      <SettingGroup title="供应商" action={<button className="cs-button" onClick={() => setDialog("providers")}><Settings2 size={14} />{settings.providers.length ? "管理供应商" : "添加供应商"}</button>}>
        <SettingRow title="默认模型" description="在管理供应商中选择默认模型，未单独指定模型的功能会使用它。"><span className="model-name">{provider?.model || "未设置"}</span></SettingRow>
        <div className="settings-provider-list">{settings.providers.map(item => <article className="settings-provider-card" key={item.id}><Cloud size={20} aria-hidden="true" /><div><strong>{item.name}</strong><span>{item.model || "未选择模型"}</span></div>{item.id === provider?.id && <span className="settings-badge">默认</span>}</article>)}{!settings.providers.length && <div className="settings-model-empty"><Cloud size={28} /><p>添加模型服务后，即可使用解释、翻译和快捷助手。</p></div>}</div>
      </SettingGroup>
      <SettingGroup title="功能模型">
        <SettingRow title="翻译模型" description="划词、截图和快捷助手的翻译功能优先使用此模型。"><Select label="翻译模型" value={settings.translateProviderId} onValueChange={value => void commit({ translateProviderId: value })} options={[{ value: "", label: "默认模型" }, ...settings.providers.map(item => ({ value: item.id, label: `${item.name} / ${item.model}` }))]} /></SettingRow>
        <SettingRow title="快捷助手模型" description="快捷助手的问答与其他操作使用此模型；翻译优先使用翻译模型。"><Select label="快捷助手响应模型" value={settings.quickAskProviderId} onValueChange={value => void commit({ quickAskProviderId: value })} options={[{ value: "", label: "默认模型" }, ...settings.providers.map(item => ({ value: item.id, label: `${item.name} / ${item.model}` }))]} /></SettingRow>
      </SettingGroup>
      <SettingGroup title="响应偏好">
        <SettingRow title="翻译目标语言"><Select label="默认目标语言" value={settings.translateTargetLang} onValueChange={value => void commit({ translateTargetLang: value })} options={[{ value: "zh-CN", label: "中文（简体）" }, { value: "en", label: "英语" }, { value: "ja", label: "日语" }, { value: "ko", label: "韩语" }, { value: "fr", label: "法语" }]} /></SettingRow>
        {effortSelect("translateReasoningEffort", "翻译思考强度")}
        {effortSelect("explainReasoningEffort", "其他功能思考强度")}
        {effortSelect("quickAskReasoningEffort", "快捷助手思考强度")}
        <SettingRow title="显示思考过程"><Switch label="显示思考过程" checked={settings.showReasoning} onChange={(value) => void commit({ showReasoning: value })} /></SettingRow>
      </SettingGroup>
    </SurfaceTransition></TabsContent>
    <TabsContent value="general"><SurfaceTransition><SettingGroup title="应用设置">
      <SettingRow title="开机启动"><Switch label="开机启动" checked={settings.launchAtLogin} onChange={(value) => void commit({ launchAtLogin: value })} /></SettingRow>
      <SettingRow title="版本"><span className="cs-field-hint">v{version}</span><button className="cs-button" onClick={checkUpdate}>检查更新</button></SettingRow>
    </SettingGroup>
    </SurfaceTransition></TabsContent>
  </div></div></Tabs>
  <StatusToast status={status} onClose={() => setStatus(null)} />
  {dialog === "updates" && <UpdateDialog currentVersion={version} onClose={() => setDialog(null)} />}
  {dialog === "providers" && <ProviderDialog settings={settings} onSave={commit} onClose={() => setDialog(null)} />}
  {dialog === "filter" && settings.selectionFilterMode !== "off" && <FilterDialog mode={settings.selectionFilterMode} values={settings[settings.selectionFilterMode]} onSave={(values) => commit({ [settings.selectionFilterMode]: values })} onClose={() => setDialog(null)} />}
  {dialog === "action" && <ActionDialog action={editingAction} settings={settings} onClose={() => setDialog(null)} onSave={(action) => commit({ customActions: [...settings.customActions.filter((item) => item.id !== action.id), action], selectionActionOrder: settings.selectionActionOrder.includes(action.id) ? settings.selectionActionOrder : [...settings.selectionActionOrder, action.id] })} />}
  {dialog && dialog in SHORTCUT_DIALOGS && (() => { const item = SHORTCUT_DIALOGS[dialog as keyof typeof SHORTCUT_DIALOGS]; return <ShortcutDialog title={item.title} value={settings[item.key]} onSave={(value, onError) => commit({ [item.key]: value }, onError)} onClose={() => setDialog(null)} />; })()}
  {dialog === "search" && <Modal title="搜索设置" onClose={() => setDialog(null)} footer={<><button className="cs-button" onClick={() => setDialog(null)}>取消</button><button className="cs-button cs-button-primary" disabled={!/^https?:\/\//.test(searchUrl) || !searchUrl.includes("{{text}}") } onClick={() => void commit({ searchUrl }).then((saved) => { if (saved) setDialog(null); })}>确定</button></>}><label className="cs-field">搜索地址<input className="cs-input" value={searchUrl} onChange={(event) => setSearchUrl(event.target.value)} /><span className="cs-field-hint">使用 HTTP(S) 地址，并以 {"{{text}}"} 代表搜索关键词。</span></label></Modal>}
  {dialog === "reset" && <Modal title="重置功能" onClose={() => setDialog(null)} footer={<><button className="cs-button" onClick={() => setDialog(null)}>取消</button><button className="cs-button cs-button-primary" onClick={() => void commit({ selectionActions: ["explain", "translate", "search", "copy"], selectionActionOrder: DEFAULT_ACTION_ORDER, customActions: [] }).then((saved) => { if (saved) setDialog(null); })}>重置</button></>}><p>恢复默认功能与顺序，并删除所有自定义功能？模型服务和其他设置会保留。</p></Modal>}
  </main>;
}
