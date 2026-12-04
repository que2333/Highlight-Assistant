import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, type UpdateInfo } from "../lib/tauri";
import { Modal, SettingRow } from "./SettingsPrimitives";

const RELEASES_URL = "https://github.com/que2333/Highlight-Assistant/releases";
type CheckState = { kind: "checking" } | { kind: "ready"; info: UpdateInfo } | { kind: "error"; message: string };

export function UpdateDialog({ currentVersion, onClose }: { currentVersion: string; onClose: () => void }) {
  const [state, setState] = useState<CheckState>({ kind: "checking" });
  const [openError, setOpenError] = useState("");
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<{ downloaded: number; total: number } | null>(null);
  const sequence = useRef(0);
  const check = useCallback(async () => {
    const request = ++sequence.current;
    setState({ kind: "checking" }); setOpenError("");
    try {
      const info = await api.checkForUpdates();
      if (request === sequence.current) setState({ kind: "ready", info });
    } catch (error) {
      if (request === sequence.current) setState({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }, []);
  useEffect(() => { void check(); return () => { sequence.current++; }; }, [check]);
  useEffect(() => {
    const listener = listen<{ downloaded: number; total: number }>("update:download-progress", event => setProgress(event.payload));
    return () => { void listener.then(unlisten => unlisten()); };
  }, []);
  const open = (url: string) => {
    setOpenError("");
    void api.openExternal(url).catch(() => setOpenError("无法打开浏览器，请稍后重试。"));
  };
  const install = async () => {
    if (!release?.download?.sha256) return;
    setInstalling(true); setProgress(null); setOpenError("");
    try { await api.installUpdate(release.download.url, release.download.sha256, release.download.size); }
    catch (error) { setInstalling(false); setOpenError(error instanceof Error ? error.message : String(error)); }
  };
  const info = state.kind === "ready" ? state.info : null;
  const release = info?.release;
  const published = release?.publishedAt ? new Date(release.publishedAt) : null;
  return <Modal title="版本更新" onClose={onClose} footer={<>
    <button className="cs-button" disabled={state.kind === "checking" || installing} onClick={() => void check()}><RefreshCw size={14} />重新检查</button>
    <button className="cs-button" disabled={installing} onClick={() => open(release?.pageUrl ?? RELEASES_URL)}><ExternalLink size={14} />发布页面</button>
    {release?.download && <button className="cs-button cs-button-primary" disabled={installing || !release.download.sha256} onClick={() => void install()}><Download size={14} />{installing ? "正在更新…" : release.status === "updateAvailable" ? "立即更新" : "下载安装包"}</button>}
  </>}>
    <SettingRow title="当前版本"><span className="cs-mono">v{info?.currentVersion || currentVersion || "未知"}</span></SettingRow>
    {state.kind === "checking" && <p className="update-state" role="status"><Loader2 size={16} className="animate-spin" />正在检查更新…</p>}
    {state.kind === "error" && <p className="update-state cs-error" role="alert">{state.message}</p>}
    {state.kind === "ready" && !release && <p className="update-state" role="status">暂时没有正式发布版本，之后可再次检查。</p>}
    {release && <>
      <SettingRow title="最新正式版"><span className="cs-mono">v{release.version}</span></SettingRow>
      <p className={`update-state${release.status === "upToDate" ? " cs-success" : ""}`} role="status">
        {release.status === "upToDate" && <Check size={16} />}
        {release.status === "updateAvailable" ? "发现新版本，可以下载更新。" : release.status === "upToDate" ? "当前已是最新正式版本" : "当前版本高于最新正式版本，无需更新。"}
      </p>
      <section className="update-notes" aria-label="更新说明"><header><h3>更新说明</h3>{published && !Number.isNaN(published.valueOf()) && <time dateTime={release.publishedAt!}>{published.toLocaleDateString("zh-CN")}</time>}</header><div>{release.notes.trim() || "此版本未填写更新说明，可前往发布页面查看。"}</div></section>
      <p className="cs-field-hint update-download-hint">{release.download ? `安装包 ${(release.download.size / 1024 / 1024).toFixed(1)} MB，下载后会自动校验、安装并重启。` : "当前平台暂未提供安装包，可前往发布页面查看。"}</p>
      {release.download && !release.download.sha256 && <p className="cs-field-hint cs-error">此版本暂时无法验证安装包，请前往发布页面手动下载。</p>}
      {installing && <div className="update-progress" role="status"><Loader2 size={16} className="animate-spin" /><span>{progress?.total ? `正在下载并校验 ${Math.min(100, Math.floor(progress.downloaded / progress.total * 100))}%` : "正在连接更新服务…"}</span></div>}
    </>}
    {openError && <p className="cs-error" role="alert">{openError}</p>}
  </Modal>;
}
