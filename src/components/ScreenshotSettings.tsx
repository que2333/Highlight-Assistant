import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, FolderOpen, Image, Keyboard, MonitorSmartphone, Save, Scan, ScrollText, Settings2 } from "lucide-react";
import { api, type AppSettings } from "../lib/tauri";
import { SCREENSHOT_SHORTCUT_LABELS, SCREENSHOT_SHORTCUTS, shortcutLabel } from "../lib/screenshotTools";
import { Modal, RadioOptions, Switch } from "./SettingsPrimitives";
import { StatusToast, type StatusMessage } from "./StatusToast";
import { Select } from "./Select";

export function ScreenshotSettings({ settings, onCommit, onError, onShortcut, feedback }: {
  settings: AppSettings; onCommit: (patch: Partial<AppSettings>) => Promise<boolean>; onError: (message: string) => void;
  onShortcut: (kind: "screenshot-shortcut" | "scroll-shortcut") => void;
  feedback?: StatusMessage | null;
}) {
  const [dialog, setDialog] = useState<"save" | "shortcuts" | "more" | null>(null), [confirm, setConfirm] = useState<number | "clear" | null>(null);
  const [defaultDir, setDefaultDir] = useState("");
  useEffect(() => { void api.getScreenshotDefaultDir().then(setDefaultDir).catch(() => undefined); }, []);
  const guard = (promise: Promise<unknown>) => void promise.catch(reason => onError(String(reason)));
  const choose = async (manual: boolean) => {
    try { const path = await api.chooseScreenshotFolder(manual); if (!path) return false; return await onCommit(manual ? { screenshotManualSaveDir: path } : { screenshotSaveDir: path }); }
    catch (reason) { onError(String(reason)); return false; }
  };
  const row = (label: string, content: ReactNode) => <div className="xw-setting-row" key={label || undefined}><span>{label}</span><div>{content}</div></div>;
  const folder = (manual: boolean) => { const path = (manual ? settings.screenshotManualSaveDir : settings.screenshotSaveDir) || (manual ? settings.screenshotSaveDir : "") || defaultDir; return row(manual ? "" : "保存位置：", <><button className="xw-path" title={path} onClick={() => guard(api.openScreenshotFolder(manual))}>{path || "未设置"}</button><button className="xw-outline" onClick={() => void choose(manual)}>更改</button></>); };
  const shortcuts = { ...SCREENSHOT_SHORTCUTS, ...settings.screenshotToolShortcuts };
  const showRetention = (days: number) => { if (days > 0 && (!settings.screenshotRetentionDays || days < settings.screenshotRetentionDays)) setConfirm(days); else void onCommit({ screenshotRetentionDays: days }); };
  return <section className="setting-group xw-screenshot-settings"><header className="setting-group-title"><h2>截图</h2><button className="xw-outline" onClick={() => guard(api.openScreenshotLibrary())}><Image size={14} />我的图片</button></header>
    <div className="xw-screenshot-launchers"><button onClick={() => guard(api.startScreenshot("screenshot"))}><Scan size={20} />截图<span>{settings.screenshotShortcut}</span></button><button onClick={() => guard(api.startScreenshot("scroll"))}><ScrollText size={20} />长截图<span>{settings.scrollScreenshotShortcut}</span></button><button onClick={() => guard(api.startScreenshot("wrap"))}><MonitorSmartphone size={20} />带壳截图</button></div>
    <div className="xw-settings-entries">{([ ["shortcuts", "快捷键设置", Keyboard, "全局按键与截图工具"], ["save", "保存设置", Save, `${settings.screenshotAutoSave ? "自动保存" : "自动保存已关闭"} · ${settings.screenshotRetentionDays ? `保留 ${settings.screenshotRetentionDays} 天` : "永久保留"}`], ["more", "更多设置", Settings2, "窗口隐藏、二维码与取色"] ] as const).map(([id, title, Icon, description]) => <button key={id} onClick={() => setDialog(id)}><Icon size={18} /><span>{title}<small>{description}</small></span><ChevronRight size={16} /></button>)}</div>
    {row("图片 AI 模型：", <Select label="图片 AI 模型" value={settings.screenshotProviderId} onValueChange={value => void onCommit({ screenshotProviderId: value })} options={[{ value: "", label: "跟随当前模型" }, ...settings.providers.map(provider => ({ value: provider.id, label: `${provider.name} · ${provider.model}` }))]} />)}
    {dialog && <><Modal title={{ save: "保存设置", shortcuts: "快捷键设置", more: "更多设置" }[dialog]} onClose={() => { setDialog(null); setConfirm(null); }}><div className="screenshot-settings-body">
      {dialog === "save" && <>
        {row("截图自动保存", <Switch label="截图自动保存" checked={settings.screenshotAutoSave} onChange={value => void onCommit({ screenshotAutoSave: value })} />)}
        {row("图片保留时间", <RadioOptions label="图片保留时间" value={String(settings.screenshotRetentionDays)} options={[{ value: "0", label: "永久" }, { value: "30", label: "30 天" }, { value: "15", label: "15 天" }, { value: "7", label: "7 天" }]} onChange={value => showRetention(Number(value))} />)}
        {row("", <button className="cs-link cs-error" onClick={() => setConfirm("clear")}>清空图片</button>)}
        {folder(false)}{row("", <button className="xw-outline" onClick={() => guard(api.openScreenshotFolder())}><FolderOpen size={14} />打开文件夹</button>)}
        {row("手动保存", <RadioOptions label="手动保存方式" value={settings.screenshotSaveChoosePath ? "choose" : "auto"} options={[{ value: "auto", label: "自动" }, { value: "choose", label: "手动选择" }]} onChange={value => { void (async () => { if (value === "auto" && !settings.screenshotManualSaveDir && !await choose(true)) return; await onCommit({ screenshotSaveChoosePath: value === "choose" }); })(); }} />)}
        {folder(true)}
      </>}
      {dialog === "more" && <>
        {row("截图时隐藏主界面", <Switch label="截图时隐藏本应用窗口" checked={settings.screenshotHideWindows} onChange={value => void onCommit({ screenshotHideWindows: value })} />)}
        {row("二维码直接打开链接", <Switch label="二维码直接打开链接" checked={settings.screenshotQrAutoOpen} onChange={value => void onCommit({ screenshotQrAutoOpen: value })} />)}
        {row("取色格式", <Select label="取色格式" value={settings.screenshotColorFormat} onValueChange={value => void onCommit({ screenshotColorFormat: value as "hex" | "rgb" })} options={[{ value: "hex", label: "HEX" }, { value: "rgb", label: "RGB" }]} />)}
      </>}
      {dialog === "shortcuts" && <><div className="xw-shortcut-heading">全局快捷键</div>{row("截图", <button className="xw-outline" onClick={() => { setDialog(null); onShortcut("screenshot-shortcut"); }}>{settings.screenshotShortcut}</button>)}{row("长截图", <button className="xw-outline" onClick={() => { setDialog(null); onShortcut("scroll-shortcut"); }}>{settings.scrollScreenshotShortcut}</button>)}<div className="xw-shortcut-heading">工具栏快捷键<button className="xw-text-button" onClick={() => void onCommit({ screenshotToolShortcuts: {} })}>重置</button></div>{Object.entries(SCREENSHOT_SHORTCUT_LABELS).map(([id, label]) => row(label, <Select key={id} label={`${label}快捷键`} value={shortcuts[id]} onValueChange={value => void onCommit({ screenshotToolShortcuts: { ...settings.screenshotToolShortcuts, [id]: value } })} options={[..."1234567890"].map(number => `Digit${number}`).concat([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map(letter => `Key${letter}`), ["Space", "Enter"]).map(code => ({ value: code, label: shortcutLabel(code), disabled: Object.entries(shortcuts).some(([key, value]) => key !== id && value === code) }))} />))}{row("撤销", <span>Ctrl / Cmd + Z</span>)}{row("取消", <span>Esc</span>)}{row("拷贝", <span>Ctrl / Cmd + C</span>)}</>}
    </div>{confirm === null && <StatusToast status={feedback ?? null} inline style={{ position: "relative", inset: "auto", marginTop: 16, justifyContent: "flex-start" }} />}</Modal>{confirm !== null && <Modal title={confirm === "clear" ? "清空图片" : `图片保留 ${confirm} 天`} onClose={() => setConfirm(null)} footer={<><button className="cs-button" onClick={() => setConfirm(null)}>取消</button><button className="cs-button cs-button-danger" onClick={() => { if (confirm === "clear") guard(api.clearScreenshotLibrary().then(() => setConfirm(null))); else void onCommit({ screenshotRetentionDays: confirm }).then(saved => { if (saved) setConfirm(null); }); }}>确定</button></>}><p>{confirm === "clear" ? "将删除本程序记录的自动保存图片，此操作不能撤销。" : `超过 ${confirm} 天的自动保存截图将永久删除。`}</p>{feedback?.error && <StatusToast status={feedback} inline style={{ position: "relative", inset: "auto", marginTop: 16, justifyContent: "flex-start" }} />}</Modal>}</>}
  </section>;
}
