import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Check, Copy, Loader2, RotateCw, Send, Sparkles, Square } from "lucide-react";
import { api, createRequestId, REASONING_EFFORT_OPTIONS, type ActionOpenPayload, type AiChunkPayload, type AiDonePayload, type AiErrorPayload, type AppSettings, type ChatMessage, type ReasoningEffort } from "../lib/tauri";
import { getActions, normalizeSettings } from "../lib/selection";
import { MarkdownView } from "../components/MarkdownView";
import { WindowHeader } from "../components/WindowHeader";

interface Turn { id: string; role: "user" | "assistant"; content: string; reasoning?: string }

export function ActionWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const settingsRef = useRef<AppSettings | null>(null);
  const [action, setAction] = useState("translate");
  const [source, setSource] = useState("");
  const [targetLang, setTargetLang] = useState("zh-CN");
  const [effort, setEffort] = useState<ReasoningEffort>("none");
  const [pinned, setPinned] = useState(false);
  const [opacity, setOpacity] = useState(100);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [input, setInput] = useState("");
  const [footerVisible, setFooterVisible] = useState(true);
  const [session, setSession] = useState("");
  const request = useRef("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScroll = useRef(true);
  const footerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const startRun = useCallback(async (nextAction: string, text: string, lang: string, nextEffort: ReasoningEffort) => {
    if (!text) return;
    const previous = request.current;
    const requestId = createRequestId(); request.current = requestId;
    if (previous) void api.cancelAi(previous).catch(() => {});
    autoScroll.current = true;
    setAction(nextAction); setSource(text); setTargetLang(lang); setEffort(nextEffort);
    setError(""); setCopied(false); setStreaming(true);
    setTurns([{ id: requestId, role: "assistant", content: "", reasoning: "" }]);
    try { await api.runSelectionAi(requestId, nextAction, text, lang, nextEffort, []); }
    catch (reason) { if (request.current === requestId) { setError(String(reason)); setStreaming(false); } }
  }, []);
  useEffect(() => {
    const apply = (value: AppSettings) => {
      const next = normalizeSettings(value); settingsRef.current = next; setSettings(next);
      setPinned(next.autoPin); setOpacity(next.windowOpacity);
    };
    void api.getSettings().then(apply).catch((reason) => setError(String(reason)));
    const listeners = [
      listen<AppSettings>("settings:updated", (event) => apply(event.payload)),
      listen<ActionOpenPayload>("action:open", (event) => {
        const config = settingsRef.current;
        setPinned(config?.autoPin ?? true); setOpacity(config?.windowOpacity ?? 100); setSession(createRequestId()); setInput("");
        void startRun(event.payload.action, event.payload.text, event.payload.targetLang, event.payload.reasoningEffort);
      }),
      listen<AiChunkPayload>("ai:chunk", ({ payload }) => {
        if (payload.requestId !== request.current) return;
        setTurns((current) => current.map((turn) => turn.id === payload.requestId ? { ...turn, content: turn.content + payload.delta, reasoning: (turn.reasoning ?? "") + payload.reasoningDelta } : turn));
      }),
      listen<AiDonePayload>("ai:done", ({ payload }) => { if (payload.requestId === request.current) setStreaming(false); }),
      listen<AiErrorPayload>("ai:error", ({ payload }) => { if (payload.requestId === request.current) { setStreaming(false); setError(payload.error); } }),
    ];
    return () => { listeners.forEach((listener) => void listener.then((unlisten) => unlisten())); if (footerTimer.current) clearTimeout(footerTimer.current); };
  }, [startRun]);
  useEffect(() => { if (autoScroll.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [turns, error]);
  const latest = [...turns].reverse().find((turn) => turn.role === "assistant");
  const stop = async () => { const active = request.current; request.current = ""; setStreaming(false); if (active) await api.cancelAi(active).catch((reason) => setError(String(reason))); };
  const close = () => { void stop(); void api.hideWindow("action"); };
  const copy = async () => {
    if (!latest?.content) return;
    try { await api.copyText(latest.content); setCopied(true); setTimeout(() => setCopied(false), 1400); }
    catch (reason) { setError(String(reason)); }
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((event.target as HTMLElement).tagName) || (event.target as HTMLElement).isContentEditable || window.getSelection()?.toString()) return;
      if (event.key === "Escape") { event.preventDefault(); if (streaming) void stop(); else close(); }
      if (event.key.toLowerCase() === "c") { event.preventDefault(); void copy(); }
      if (event.key.toLowerCase() === "r" && !streaming) { event.preventDefault(); void startRun(action, source, targetLang, effort); }
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, [streaming, action, source, targetLang, effort, latest?.content, startRun]);
  const followUp = async () => {
    const question = input.trim(); if (!question || !source || streaming) return;
    const history: ChatMessage[] = turns.filter((turn) => turn.content.trim()).map((turn) => ({ role: turn.role, content: turn.content }));
    history.push({ role: "user", content: question });
    const requestId = createRequestId(); request.current = requestId; autoScroll.current = true;
    setInput(""); setError(""); setStreaming(true);
    setTurns((current) => [...current, { id: `user-${requestId}`, role: "user", content: question }, { id: requestId, role: "assistant", content: "", reasoning: "" }]);
    try { await api.runSelectionAi(requestId, action, source, targetLang, effort, history); }
    catch (reason) { if (request.current === requestId) { setError(String(reason)); setStreaming(false); } }
  };
  const selectionAction = settings ? getActions(settings).find((item) => item.id === action) : undefined;
  const Icon = selectionAction?.icon ?? Sparkles;
  const revealFooter = () => { setFooterVisible(true); if (footerTimer.current) clearTimeout(footerTimer.current); footerTimer.current = setTimeout(() => setFooterVisible(false), 3000); };
  return <div className="window-frame" style={{ opacity: opacity / 100 }} onMouseMove={revealFooter} onFocusCapture={revealFooter}>
    <WindowHeader label="action" title={<><Icon size={14} /><span>{selectionAction?.name ?? "翻译"}</span></>} pinned={pinned} opacity={opacity} session={session} onPinned={setPinned} onOpacity={setOpacity} onClose={close} onError={setError} />
    <div className="window-config">
      {action === "translate" ? <><span>自动检测语言</span><select aria-label="翻译目标语言" className="cs-select" value={targetLang} onChange={(event) => { setTargetLang(event.target.value); void startRun(action, source, event.target.value, effort); }}><option value="zh-CN">中文（简体）</option><option value="en">英语</option><option value="ja">日语</option><option value="ko">韩语</option><option value="fr">法语</option></select></> : <><span className="model-name">{settings?.model}</span><select aria-label="思考强度" className="cs-select" value={effort} onChange={(event) => setEffort(event.target.value as ReasoningEffort)}>{REASONING_EFFORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.short}</option>)}</select></>}
    </div>
    <div ref={scrollRef} className="window-content" onScroll={() => { const element = scrollRef.current; if (element) autoScroll.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32; }}>
      {source && <details className="window-source"><summary>选中文本</summary><p className="mt-2">{source}</p></details>}
      {!source && <div className="chat-empty"><Icon size={24} /><p>在其他应用中选中文字，然后选择一项功能。</p></div>}
      {turns.map((turn, index) => <div key={turn.id} className="chat-message" data-role={turn.role}>
        {turn.role === "assistant" && settings?.showReasoning && turn.reasoning && <details className="reasoning-block"><summary>思考过程</summary><p className="whitespace-pre-wrap mt-2">{turn.reasoning}</p></details>}
        {turn.role === "user" ? turn.content : turn.content ? <MarkdownView content={turn.content} streaming={streaming && index === turns.length - 1} /> : streaming && index === turns.length - 1 ? <div className="window-loading"><Loader2 size={14} className="animate-spin" />{turn.reasoning ? "思考中…" : "正在连接模型…"}</div> : null}
      </div>)}
      {error && <div role="alert" className="cs-error text-[13px] break-words"><p>{error}</p><div className="cs-input-row mt-2"><button className="cs-link" onClick={() => void startRun(action, source, targetLang, effort)}>重试</button><button className="cs-link" onClick={() => void api.openSettings()}>打开设置</button></div></div>}
    </div>
    <div className="window-footer" style={{ opacity: footerVisible || streaming ? 1 : 0 }} onMouseEnter={revealFooter}>
      <button disabled={!latest?.content} onClick={() => void copy()}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? "已复制" : "复制"}<kbd>C</kbd></button>
      <button disabled={!source || streaming} onClick={() => void startRun(action, source, targetLang, effort)}><RotateCw size={12} />重新生成<kbd>R</kbd></button>
      {streaming && <button onClick={() => void stop()}><Square size={11} />停止<kbd>Esc</kbd></button>}
    </div>
    {source && <form className="window-followup" onSubmit={(event) => { event.preventDefault(); void followUp(); }}><input aria-label="继续追问" value={input} onChange={(event) => setInput(event.target.value)} placeholder="继续追问…" onKeyDown={(event) => { if (event.nativeEvent.isComposing && event.key === "Enter") event.preventDefault(); }} /><button type="submit" className="cs-icon-button" disabled={!input.trim() || streaming} aria-label="发送追问"><Send size={15} /></button></form>}
  </div>;
}
