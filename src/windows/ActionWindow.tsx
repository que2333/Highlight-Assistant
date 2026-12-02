import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowRight, Check, ChevronDown, CircleX, Copy, Globe2, Loader2, RotateCw, Settings2, Sparkles, Square } from "lucide-react";
import { api, createRequestId, type ActionOpenPayload, type AiChunkPayload, type AiDonePayload, type AiErrorPayload, type AppSettings, type ReasoningEffort } from "../lib/tauri";
import { getActions, normalizeSettings } from "../lib/selection";
import { MarkdownView } from "../components/MarkdownView";
import { WindowHeader } from "../components/WindowHeader";
import { ScreenshotResultFrame } from "../components/ScreenshotResultFrame";
import { IMAGE_LANGUAGES } from "../lib/screenshotTools";

interface Turn { id: string; role: "user" | "assistant"; content: string; reasoning?: string }

export function ActionWindow() {
  const [windowLabel] = useState(() => getCurrentWindow().label);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const settingsRef = useRef<AppSettings | null>(null);
  const [action, setAction] = useState("");
  const [source, setSource] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [targetLang, setTargetLang] = useState("zh-CN");
  const [effort, setEffort] = useState<ReasoningEffort>("none");
  const [pinned, setPinned] = useState(false);
  const [opacity, setOpacity] = useState(100);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [footerVisible, setFooterVisible] = useState(true);
  const [session, setSession] = useState("");
  const request = useRef("");
  const imageResults = useRef(new Map<string, Turn>()), resultKey = useRef("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScroll = useRef(true);
  const footerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const startRun = useCallback(async (nextAction: string, text: string, lang: string, nextEffort: ReasoningEffort, useCache = false) => {
    if (!text) return;
    const previous = request.current;
    const requestId = createRequestId(); request.current = requestId;
    if (previous) void api.cancelAi(previous).catch(() => {});
    autoScroll.current = true;
    setAction(nextAction); setSource(text); setTargetLang(lang); setEffort(nextEffort);
    setError(""); setCopied(false); setStreaming(true);
    const config = settingsRef.current, provider = config?.providers.find(item => item.id === (config.screenshotProviderId || config.activeProviderId));
    const key = JSON.stringify([nextAction, lang, nextEffort, provider?.id, provider?.baseUrl, provider?.model]);
    resultKey.current = key;
    const cached = useCache ? imageResults.current.get(key) : undefined;
    if (cached) { setTurns([{ ...cached, id: requestId }]); setStreaming(false); return; }
    setTurns([{ id: requestId, role: "assistant", content: "", reasoning: "" }]);
    try { await api.runSelectionAi(requestId, nextAction, text, lang, nextEffort, []); }
    catch (reason) { if (request.current === requestId) { setError(String(reason)); setStreaming(false); } }
  }, []);
  useEffect(() => {
    let active = true;
    let opened = false;
    const apply = (value: AppSettings) => {
      if (!active) return;
      const next = normalizeSettings(value);
      if (!settingsRef.current || settingsRef.current.autoPin !== next.autoPin) setPinned(next.autoPin);
      settingsRef.current = next; setSettings(next); setOpacity(next.windowOpacity);
    };
    const open = (payload: ActionOpenPayload) => {
      // A window is assigned once. The ready reply and open event may race.
      if (!active || opened) return;
      opened = true;
      setImage(payload.image ?? null);
      const config = settingsRef.current;
      setPinned(payload.pinned ?? config?.autoPin ?? true); setOpacity(config?.windowOpacity ?? 100); setSession(createRequestId()); setShowOriginal(false);
      void startRun(payload.action, payload.text, payload.targetLang, payload.reasoningEffort);
    };
    const listeners = [
      listen<AppSettings>("settings:updated", (event) => apply(event.payload)),
      listen<ActionOpenPayload>("action:open", (event) => open(event.payload)),
      listen<AiChunkPayload>("ai:chunk", ({ payload }) => {
        if (payload.requestId !== request.current) return;
        setTurns((current) => current.map((turn) => turn.id === payload.requestId ? { ...turn, content: turn.content + payload.delta, reasoning: (turn.reasoning ?? "") + payload.reasoningDelta } : turn));
      }),
      listen<AiDonePayload>("ai:done", ({ payload }) => { if (payload.requestId === request.current) { setStreaming(false); const key = resultKey.current; setTurns(current => { const result = current.find(turn => turn.id === payload.requestId); if (!payload.aborted && result?.content) imageResults.current.set(key, result); return current; }); } }),
      listen<AiErrorPayload>("ai:error", ({ payload }) => { if (payload.requestId === request.current) { setStreaming(false); setError(payload.error); } }),
    ];
    void Promise.all([Promise.all(listeners), api.getSettings()]).then(async ([, value]) => {
      if (!active) return;
      apply(value);
      const context = await api.actionWindowReady();
      if (active && context) open(context);
    }).catch((reason) => { if (active) setError(String(reason)); });
    return () => { active = false; listeners.forEach((listener) => void listener.then((unlisten) => unlisten())); if (footerTimer.current) clearTimeout(footerTimer.current); };
  }, [startRun]);
  useEffect(() => { setFooterVisible(true); footerTimer.current = setTimeout(() => setFooterVisible(false), 3000); return () => { if (footerTimer.current) clearTimeout(footerTimer.current); }; }, [session]);
  useEffect(() => { if (autoScroll.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [turns, error]);
  const latest = [...turns].reverse().find((turn) => turn.role === "assistant");
  const stop = async () => { const active = request.current; request.current = ""; setStreaming(false); if (active) await api.cancelAi(active).catch((reason) => setError(String(reason))); };
  const close = () => { void stop(); void api.hideWindow(windowLabel); };
  const copy = async () => {
    if (!latest?.content || streaming) return;
    try { await api.copyText(latest.content); setCopied(true); setTimeout(() => setCopied(false), 1400); }
    catch (reason) { setError(String(reason)); }
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((event.target as HTMLElement).tagName) || (event.target as HTMLElement).isContentEditable || window.getSelection()?.toString()) return;
      if (event.ctrlKey || event.metaKey) { if (event.key.toLowerCase() === "c" && latest?.content && !streaming) { event.preventDefault(); void copy(); } return; }
      if (event.key === "Escape") { event.preventDefault(); if (streaming && !image) void stop(); else close(); }
      if (event.key.toLowerCase() === "c") { event.preventDefault(); void copy(); }
      if (event.key.toLowerCase() === "r") { event.preventDefault(); void startRun(action, source, targetLang, effort); }
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, [streaming, action, source, targetLang, effort, latest?.content, startRun, image]);
  const selectionAction = settings ? getActions(settings).find((item) => item.id === action) : undefined;
  const Icon = selectionAction?.icon ?? Sparkles;
  const revealFooter = () => { setFooterVisible(true); if (footerTimer.current) clearTimeout(footerTimer.current); footerTimer.current = setTimeout(() => setFooterVisible(false), 3000); };
  if (image) return <ScreenshotResultFrame title={action === "translate" ? "翻译" : "解释"} onClose={close} scrollRef={scrollRef} onScroll={() => { const element = scrollRef.current; if (element) autoScroll.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32; }}>
    {action === "translate" && <div className="xw-translation-controls"><button disabled>自动识别</button><ArrowRight size={20} /><select aria-label="翻译目标语言" value={targetLang} onChange={event => { const language = event.target.value; void api.setTranslateTarget(language).catch(reason => setError(String(reason))); void startRun(action, source, language, effort, true); }}>{IMAGE_LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>}
    <div className="xw-answer" aria-live="polite">{latest?.content ? <MarkdownView content={latest.content} streaming={streaming} /> : streaming ? <div className="xw-result-loading"><span /><span /><span /></div> : null}</div>
    {!streaming && latest?.content && <div className="xw-result-actions"><button onClick={() => void copy()}>{copied ? <Check size={14} /> : <Copy size={14} />}复制</button><button onClick={() => void startRun(action, source, targetLang, effort)}><RotateCw size={14} />重新生成</button></div>}
    {error && <div role="alert" className="cs-error"><p>{error}</p><div className="xw-result-actions"><button onClick={() => void startRun(action, source, targetLang, effort)}>重试</button><button onClick={() => void api.openSettings()}>打开设置</button></div></div>}
  </ScreenshotResultFrame>;
  return <div className="window-frame" style={{ opacity: opacity / 100 }} onMouseMove={revealFooter} onFocusCapture={revealFooter}>
    <WindowHeader label={windowLabel} title={<><Icon size={14} /><span>{image ? "截图" : ""}{selectionAction?.name ?? "划词结果"}</span></>} pinned={pinned} opacity={opacity} session={session} onPinned={setPinned} onOpacity={setOpacity} onClose={close} onError={setError} />
    <div ref={scrollRef} className="window-content action-content" onScroll={() => { const element = scrollRef.current; if (element) autoScroll.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32; }}>
      {action === "translate" && <div className="translation-controls"><span className="detected-language"><Globe2 size={13} />自动检测</span><ArrowRight size={16} className="text-[var(--text-secondary)]" /><select aria-label="翻译目标语言" className="cs-select" value={targetLang} onChange={(event) => { const lang = event.target.value; setTargetLang(lang); void api.setTranslateTarget(lang).catch((reason) => setError(String(reason))); void startRun(action, source, lang, effort); }}>{IMAGE_LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="cs-icon-button" aria-label="翻译设置" title="翻译设置" onClick={() => void api.openSettings()}><Settings2 size={14} /></button><button className="original-toggle" aria-expanded={showOriginal} onClick={() => setShowOriginal(!showOriginal)}>{showOriginal ? "隐藏原文" : "显示原文"}<ChevronDown size={14} style={{ transform: showOriginal ? "rotate(180deg)" : undefined }} /></button></div>}
      {image && action !== "translate" && <button className="original-toggle" onClick={() => setShowOriginal(!showOriginal)}>{showOriginal ? "隐藏截图" : "查看截图"}</button>}
      {source && showOriginal && <div className="window-source">{image ? <img src={image} alt="当前分析的截图" style={{ maxWidth: "100%", maxHeight: 280, objectFit: "contain" }} /> : <>{source}<div className="flex justify-end"><button className="cs-icon-button" aria-label="复制原文" onClick={() => void api.copyText(source).catch((reason) => setError(String(reason)))}><Copy size={12} /></button></div></>}</div>}
      {!source && !error && <div className="window-loading"><Loader2 size={14} className="animate-spin" />正在准备…</div>}
      {turns.map((turn, index) => <div key={turn.id} className="chat-message" data-role={turn.role}>
        {turn.role === "assistant" && settings?.showReasoning && turn.reasoning && <details className="reasoning-block"><summary>思考过程</summary><p className="whitespace-pre-wrap mt-2">{turn.reasoning}</p></details>}
        {turn.role === "user" ? turn.content : turn.content ? <MarkdownView content={turn.content} streaming={streaming && index === turns.length - 1} /> : streaming && index === turns.length - 1 ? <div className="window-loading"><Loader2 size={14} className="animate-spin" />{turn.reasoning ? "思考中…" : "正在连接模型…"}</div> : null}
      </div>)}
      {error && <div role="alert" className="cs-error text-[13px] break-words"><p>{error}</p><div className="cs-input-row mt-2"><button className="cs-link" onClick={() => void startRun(action, source, targetLang, effort)}>重试</button><button className="cs-link" onClick={() => void api.openSettings()}>打开设置</button></div></div>}
    </div>
    <div className="window-footer" style={{ opacity: footerVisible ? 1 : 0 }} onMouseEnter={revealFooter}>
      <button onClick={() => { if (streaming) void stop(); else close(); }}>{streaming ? <Square size={12} /> : <CircleX size={14} />}<span>Esc {streaming ? "停止" : "关闭"}</span></button>
      <button disabled={!source} onClick={() => void startRun(action, source, targetLang, effort)}><RotateCw size={14} /><span>R 重新生成</span></button>
      <button disabled={!latest?.content || streaming} onClick={() => void copy()}>{copied ? <Check size={14} /> : <Copy size={14} />}<span>{copied ? "已复制" : "C 复制"}</span></button>
    </div>
  </div>;
}
