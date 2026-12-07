import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Copy, Download, Expand, FlipHorizontal2, FlipVertical2, FolderOpen, Image, Loader2, Pencil, Pin, RefreshCw, RotateCcw, RotateCw, Scan, Search, Settings2, Trash2, X, ZoomIn, ZoomOut } from "lucide-react";
import { StatusToast, type StatusMessage } from "../components/StatusToast";
import { Modal } from "../components/SettingsPrimitives";
import { CountUp } from "../components/CountUp";
import { Select } from "../components/Select";
import { api, type ScreenshotLibraryItem } from "../lib/tauri";

const thumbnailTasks: (() => Promise<void>)[] = [];
let activeThumbnails = 0;
function enqueueThumbnail(task: () => Promise<void>) {
  thumbnailTasks.push(task);
  const drain = () => {
    while (activeThumbnails < 2 && thumbnailTasks.length) {
      activeThumbnails++;
      void thumbnailTasks.shift()!().finally(() => { activeThumbnails--; drain(); });
    }
  };
  drain();
}

function Thumbnail({ item }: { item: ScreenshotLibraryItem }) {
  const root = useRef<HTMLDivElement>(null), [source, setSource] = useState(""), [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      enqueueThumbnail(async () => { if (!active) return; try { const image = await api.getScreenshotThumbnail(item.path); if (active) setSource(image); } catch { if (active) setError(true); } });
    }, { rootMargin: "120px" });
    if (root.current) observer.observe(root.current);
    return () => { active = false; observer.disconnect(); };
  }, [item.path]);
  return <div className="xw-image-thumbnail" ref={root}>{source ? <img src={source} alt="截图" draggable={false} /> : <Image size={28} />}{error && <span>无法读取图片</span>}</div>;
}

export function ScreenshotLibraryWindow() {
  const [items, setItems] = useState<ScreenshotLibraryItem[]>([]), [error, setError] = useState(""), [loading, setLoading] = useState(false);
  const [opened, setOpened] = useState<ScreenshotLibraryItem | null>(null), [source, setSource] = useState("");
  const [rotation, setRotation] = useState(0), [flipX, setFlipX] = useState(false), [flipY, setFlipY] = useState(false), [zoom, setZoom] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null), panDrag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 }), [stageSize, setStageSize] = useState({ width: 0, height: 0 }), [pan, setPan] = useState({ x: 0, y: 0 });
  const [confirm, setConfirm] = useState<ScreenshotLibraryItem | null>(null);
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const copying = useRef(false);
  const [copyingPath, setCopyingPath] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState("all");
  const [order, setOrder] = useState("newest");
  const copyImage = async (path: string, turn = 0, horizontal = false, vertical = false) => {
    if (copying.current) return;
    copying.current = true; setCopyingPath(path); setError(""); setStatus(null);
    try { await api.openLibraryImage(path, "copy", turn, horizontal, vertical); setStatus({ text: "已复制" }); }
    catch (reason) { setError(String(reason)); }
    finally { copying.current = false; setCopyingPath(null); }
  };
  const guard = (promise: Promise<unknown>) => void promise.catch(reason => setError(String(reason)));
  const refresh = useCallback(async () => { setLoading(true); try { setItems(await api.listScreenshotLibrary()); setError(""); } catch (reason) { setError(String(reason)); } finally { setLoading(false); } }, []);
  useEffect(() => { void refresh(); const listener = listen("screenshot:library-updated", () => void refresh()); return () => { void listener.then(unlisten => unlisten()); }; }, [refresh]);
  useEffect(() => {
    if (!opened) { setSource(""); return; }
    let active = true; setSource(""); setRotation(0); setFlipX(false); setFlipY(false); setZoom(null); setPan({ x: 0, y: 0 }); setImageSize({ width: 0, height: 0 });
    void api.getScreenshotThumbnail(opened.path, true).then(image => { if (active) setSource(image); }).catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [opened]);
  useEffect(() => {
    if (!opened || !stageRef.current) return;
    const observer = new ResizeObserver(entries => { const size = entries[0]?.contentRect; if (size) setStageSize({ width: size.width, height: size.height }); });
    observer.observe(stageRef.current); return () => observer.disconnect();
  }, [opened]);
  const fit = imageSize.width && imageSize.height ? Math.min(1, stageSize.width * .9 / (rotation % 2 ? imageSize.height : imageSize.width), stageSize.height * .9 / (rotation % 2 ? imageSize.width : imageSize.height)) : 1;
  const displayZoom = zoom ?? fit;
  const zoomBy = (direction: number) => setZoom(value => Math.min(8, Math.max(.1, (value ?? fit) + direction * .1)));
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { if (confirm) setConfirm(null); else setOpened(null); }
      if (!opened || confirm || (event.target as HTMLElement).closest("input,select,textarea")) return;
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyC") { event.preventDefault(); void copyImage(opened.path, rotation, flipX, flipY); }
      if (event.code === "ArrowLeft" || event.code === "ArrowRight") { const index = items.findIndex(item => item.path === opened.path), next = items[index + (event.code === "ArrowRight" ? 1 : -1)]; if (next) setOpened(next); }
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, [opened, confirm, items, rotation, flipX, flipY]);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const visibleItems = items.filter(item => {
    const label = `${item.path.split(/[\\/]/).pop()} ${new Date(item.created * 1000).toLocaleDateString("zh-CN")}`.toLowerCase();
    return label.includes(query.trim().toLowerCase()) && (period === "all" || item.created * 1000 >= today.getTime() - (period === "week" ? 6 : 0) * 86400000);
  }).sort((first, second) => order === "newest" ? second.created - first.created : first.created - second.created);
  const groups = new Map<string, ScreenshotLibraryItem[]>();
  for (const item of visibleItems) {
    const date = new Date(item.created * 1000), age = Math.floor((today.getTime() - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
    const label = age === 0 ? "最近" : age === 1 ? "昨天" : date.toLocaleDateString("zh-CN");
    groups.set(label, [...groups.get(label) ?? [], item]);
  }
  const action = (kind: "pin" | "edit" | "copy" | "save") => { if (!opened) return; if (kind === "copy") { void copyImage(opened.path, rotation, flipX, flipY); return; } guard(api.openLibraryImage(opened.path, kind, rotation, flipX, flipY).then(() => { if (kind === "edit") setOpened(null); })); };
  return <main className="xw-library"><header><span className="library-count"><CountUp value={items.length} /> 张图片</span><div><button aria-label="刷新图库" title="刷新图库" disabled={loading} onClick={() => void refresh()}><RefreshCw size={18} className={loading ? "animate-spin" : undefined} /></button><button aria-label="打开图片文件夹" title="打开图片文件夹" onClick={() => guard(api.openScreenshotFolder())}><FolderOpen size={18} /></button><button aria-label="打开设置" title="打开设置" onClick={() => guard(api.openSettings())}><Settings2 size={18} /></button><button className="library-new-capture" onClick={() => guard(api.startScreenshot("screenshot"))}><Scan size={16} />截图</button></div></header>
    <div className="library-filters"><label className="library-search"><Search size={16} aria-hidden="true" /><input value={query} aria-label="搜索图片" placeholder="搜索日期或文件名" onChange={event => setQuery(event.target.value)} />{query && <button className="cs-icon-button" aria-label="清除搜索" onClick={() => setQuery("")}><X size={14} /></button>}</label><Select label="图片时间范围" value={period} onValueChange={setPeriod} options={[{ value: "all", label: "全部时间" }, { value: "today", label: "今天" }, { value: "week", label: "最近 7 天" }]} /><Select label="图片排序" value={order} onValueChange={setOrder} options={[{ value: "newest", label: "最新优先" }, { value: "oldest", label: "最早优先" }]} /></div>
    <div className="xw-library-content" aria-busy={loading}>
      {[...groups].map(([title, entries]) => <section key={title}>
        <h2>{title}<span>{entries.length} 张</span></h2>
        <div className="xw-library-grid">{entries.map(item => <article key={item.path} className="xw-library-card">
          <button className="xw-image-open" aria-label={`查看截图 ${new Date(item.created * 1000).toLocaleTimeString()}`} onClick={() => setOpened(item)}><Thumbnail item={item} /></button>
          <footer><span title={new Date(item.created * 1000).toLocaleString("zh-CN")}>{new Date(item.created * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span><div>
            <button aria-label="贴图" title="贴图" onClick={() => guard(api.openLibraryImage(item.path, "pin"))}><Pin size={15} /></button>
            <button aria-label="编辑截图" title="编辑" onClick={() => guard(api.openLibraryImage(item.path, "edit"))}><Pencil size={15} /></button>
            <button aria-label="复制图片" title="复制" disabled={copyingPath !== null} onClick={() => void copyImage(item.path)}>{copyingPath === item.path ? <Loader2 size={15} className="animate-spin" /> : <Copy size={15} />}</button>
            <button aria-label="删除截图" title="删除" className="xw-library-delete" onClick={() => setConfirm(item)}><Trash2 size={15} /></button>
          </div></footer>
        </article>)}</div>
      </section>)}
      {loading && !items.length && <div className="xw-library-empty" role="status"><Loader2 size={28} className="animate-spin" /><p>正在加载图片…</p></div>}
      {!loading && !visibleItems.length && <div className="xw-library-empty">
        <div className="library-empty-icon">{items.length ? <Search size={28} /> : <Image size={28} />}</div>
        <h2>{items.length ? "没有找到匹配的图片" : "还没有保存的图片"}</h2>
        <p>{items.length ? "试试其他关键词，或调整时间范围。" : "截图保存后会显示在这里，随时编辑、复制或贴图。"}</p>
        {items.length ? <button className="cs-button" onClick={() => { setQuery(""); setPeriod("all"); }}>清除筛选</button> : <button className="cs-button" onClick={() => guard(api.startScreenshot("screenshot"))}><Scan size={15} />开始截图</button>}
      </div>}
    </div>
    {opened && <div className="xw-image-preview" role="dialog" aria-modal="true" aria-label="图片预览"><button className="xw-preview-close" aria-label="关闭预览" onClick={() => setOpened(null)}><X size={22} /></button><div ref={stageRef} className="xw-preview-stage" onWheel={event => zoomBy(event.deltaY < 0 ? 1 : -1)}
      onPointerDown={event => { if (event.button !== 0) return; panDrag.current = { x: event.clientX, y: event.clientY, left: pan.x, top: pan.y }; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => { const drag = panDrag.current; if (drag) setPan({ x: drag.left + event.clientX - drag.x, y: drag.top + event.clientY - drag.y }); }}
      onPointerUp={event => { panDrag.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} onPointerCancel={() => { panDrag.current = null; }}
      onDoubleClick={() => { setZoom(value => value === null ? 1 : null); setPan({ x: 0, y: 0 }); }}>{source && <img src={source} alt="图片预览" draggable={false} onLoad={event => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={{ maxWidth: "none", maxHeight: "none", transform: `translate(${pan.x}px, ${pan.y}px) rotate(${rotation * 90}deg) scale(${displayZoom * (flipX ? -1 : 1)}, ${displayZoom * (flipY ? -1 : 1)})` }} />}</div><div className="xw-preview-tools" role="toolbar" aria-label="预览工具">
      <button aria-label="缩小" onClick={() => zoomBy(-1)}><ZoomOut size={20} /></button><button aria-label="原始大小" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>{Math.round(displayZoom * 100)}%</button><button aria-label="放大" onClick={() => zoomBy(1)}><ZoomIn size={20} /></button><button aria-label="适应窗口" onClick={() => { setZoom(null); setPan({ x: 0, y: 0 }); }}><Expand size={20} /></button>
      <span /><button aria-label="向左旋转" onClick={() => setRotation(value => (value + 3) % 4)}><RotateCcw size={20} /></button><button aria-label="向右旋转" onClick={() => setRotation(value => (value + 1) % 4)}><RotateCw size={20} /></button><button aria-label="水平翻转" onClick={() => setFlipX(value => !value)}><FlipHorizontal2 size={20} /></button><button aria-label="垂直翻转" onClick={() => setFlipY(value => !value)}><FlipVertical2 size={20} /></button>
      <span /><button aria-label="编辑图片" title="编辑" onClick={() => action("edit")}><Pencil size={20} /></button><button aria-label="复制图片" title="复制" disabled={copyingPath !== null} onClick={() => action("copy")}><Copy size={20} /></button><button aria-label="贴图" onClick={() => action("pin")}><Pin size={20} /></button><button aria-label="保存图片" onClick={() => action("save")}><Download size={20} /></button>
    </div></div>}
    {confirm && <Modal title="删除截图" onClose={() => setConfirm(null)} footer={<><button className="cs-button" onClick={() => setConfirm(null)}>取消</button><button className="cs-button cs-button-danger" onClick={() => guard(api.deleteScreenshotLibraryItem(confirm.path).then(() => { setConfirm(null); void refresh(); }))}>删除</button></>}><p>确定删除这张图片？删除后无法恢复。</p></Modal>}
    <StatusToast status={error ? { text: error, error: true } : status} onClose={() => { setError(""); setStatus(null); }} />
  </main>;
}
