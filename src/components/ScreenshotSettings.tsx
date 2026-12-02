import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, FolderOpen, Image, Keyboard, MonitorSmartphone, Save, Scan, ScrollText, Settings2, X } from "lucide-react";
import { api, type AppSettings } from "../lib/tauri";
import { SCREENSHOT_SHORTCUT_LABELS, SCREENSHOT_SHORTCUTS, shortcutLabel } from "../lib/screenshotTools";

export function ScreenshotSettings({ settings, onCommit, onError, onShortcut }: {
  settings: AppSettings; onCommit: (patch: Partial<AppSettings>) => Promise<boolean>; onError: (message: string) => void;
  onShortcut: (kind: "screenshot-shortcut" | "scroll-shortcut") => void;
}) {
  const [dialog, setDialog] = useState<"save" | "shortcuts" | "more" | null>(null), [confirm, setConfirm] = useState<number | "clear" | null>(null);
  const [defaultDir, setDefaultDir] = useState("");
  useEffect(() => { void api.getScreenshotDefaultDir().then(setDefaultDir).catch(() => undefined); }, []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && dialog) { event.stopImmediatePropagation(); if (confirm !== null) setConfirm(null); else setDialog(null); } };
    document.addEventListener("keydown", close, true); return () => document.removeEventListener("keydown", close, true);
  }, [dialog, confirm]);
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
    <div className="xw-settings-entries">{([ ["shortcuts", "快捷键设置", Keyboard], ["save", "保存设置", Save], ["more", "更多设置", Settings2] ] as const).map(([id, title, Icon]) => <button key={id} onClick={() => setDialog(id)}><Icon size={18} /><span>{title}</span><ChevronRight size={16} /></button>)}</div>
    {row("图片 AI 模型：", <select aria-label="图片 AI 模型" value={settings.screenshotProviderId} onChange={event => void onCommit({ screenshotProviderId: event.target.value })}><option value="">跟随当前模型</option>{settings.providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name} · {provider.model}</option>)}</select>)}
    {dialog && createPortal(<div className="xw-settings-backdrop" onPointerDown={event => { if (event.target === event.currentTarget && confirm === null) setDialog(null); }}><section className="xw-settings-dialog" role="dialog" aria-modal="true" aria-label={{ save: "保存设置", shortcuts: "快捷键设置", more: "更多设置" }[dialog]}><header>{ { save: "保存设置", shortcuts: "快捷键设置", more: "更多设置" }[dialog]}<button aria-label="关闭截图设置" onClick={() => setDialog(null)}><X size={18} /></button></header><div className="xw-settings-body">
      {dialog === "save" && <>
        {row("截图自动保存：", <input type="checkbox" aria-label="截图自动保存" checked={settings.screenshotAutoSave} onChange={event => void onCommit({ screenshotAutoSave: event.target.checked })} />)}
        {row("图片保留时间：", <>{[[0, "永久"], [30, "30天"], [15, "15天"], [7, "7天"]].map(([days, label]) => <label key={days}><input type="radio" name="screenshot-retention" checked={settings.screenshotRetentionDays === days} onChange={() => showRetention(Number(days))} />{label}</label>)}</>)}
        {row("", <button className="xw-text-button" onClick={() => setConfirm("clear")}>清空图片</button>)}
        {folder(false)}{row("", <button className="xw-outline" onClick={() => guard(api.openScreenshotFolder())}><FolderOpen size={14} />打开文件夹</button>)}
        {row("手动保存：", <><label><input type="radio" name="screenshot-manual" checked={!settings.screenshotSaveChoosePath} onChange={() => { void (async () => { if (!settings.screenshotManualSaveDir && !await choose(true)) return; await onCommit({ screenshotSaveChoosePath: false }); })(); }} />自动</label><label><input type="radio" name="screenshot-manual" checked={settings.screenshotSaveChoosePath} onChange={() => void onCommit({ screenshotSaveChoosePath: true })} />手动选择</label></>)}
        {folder(true)}
      </>}
      {dialog === "more" && <>
        {row("截图时隐藏主界面", <input type="checkbox" aria-label="截图时隐藏本应用窗口" checked={settings.screenshotHideWindows} onChange={event => void onCommit({ screenshotHideWindows: event.target.checked })} />)}
        {row("识别二维码后直接跳转链接", <input type="checkbox" aria-label="二维码直接打开链接" checked={settings.screenshotQrAutoOpen} onChange={event => void onCommit({ screenshotQrAutoOpen: event.target.checked })} />)}
        {row("取色格式", <select aria-label="取色格式" value={settings.screenshotColorFormat} onChange={event => void onCommit({ screenshotColorFormat: event.target.value as "hex" | "rgb" })}><option value="hex">HEX</option><option value="rgb">RGB</option></select>)}
      </>}
      {dialog === "shortcuts" && <><div className="xw-shortcut-heading">全局快捷键</div>{row("截图", <button className="xw-outline" onClick={() => { setDialog(null); onShortcut("screenshot-shortcut"); }}>{settings.screenshotShortcut}</button>)}{row("长截图", <button className="xw-outline" onClick={() => { setDialog(null); onShortcut("scroll-shortcut"); }}>{settings.scrollScreenshotShortcut}</button>)}<div className="xw-shortcut-heading">工具栏快捷键<button className="xw-text-button" onClick={() => void onCommit({ screenshotToolShortcuts: {} })}>重置</button></div>{Object.entries(SCREENSHOT_SHORTCUT_LABELS).map(([id, label]) => row(label, <select key={id} aria-label={`${label}快捷键`} value={shortcuts[id]} onChange={event => void onCommit({ screenshotToolShortcuts: { ...settings.screenshotToolShortcuts, [id]: event.target.value } })}>{[..."1234567890"].map(number => `Digit${number}`).concat([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map(letter => `Key${letter}`), ["Space", "Enter"]).map(code => <option key={code} value={code} disabled={Object.entries(shortcuts).some(([key, value]) => key !== id && value === code)}>{shortcutLabel(code)}</option>)}</select>))}{row("撤销", <span>Ctrl / Cmd + Z</span>)}{row("取消", <span>Esc</span>)}{row("拷贝", <span>Ctrl / Cmd + C</span>)}</>}
    </div></section>{confirm !== null && <div className="xw-confirm" role="alertdialog" aria-modal="true" aria-label="确认清理图片"><h3>{confirm === "clear" ? "确定要清空图片？" : `修改图片保留时间为 ${confirm} 天`}</h3><p>{confirm === "clear" ? "将删除本程序记录的自动保存图片，此操作不能撤销。" : `超过 ${confirm} 天的自动保存截图将永久删除。`}</p><footer><button className="xw-outline" onClick={() => setConfirm(null)}>取消</button><button className="xw-primary" onClick={() => { if (confirm === "clear") guard(api.clearScreenshotLibrary().then(() => setConfirm(null))); else void onCommit({ screenshotRetentionDays: confirm }).then(saved => { if (saved) setConfirm(null); }); }}>确定</button></footer></div>}</div>, document.body)}
  </section>;
}
