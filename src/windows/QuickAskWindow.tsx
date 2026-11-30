import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ArrowUp, Check, ChevronDown, Copy, Eraser, Gauge, Loader2, MessageSquarePlus, Settings, Square } from "lucide-react";
import { api, createRequestId, REASONING_EFFORT_OPTIONS, type AiChunkPayload, type AiDonePayload, type AiErrorPayload, type AppSettings, type ChatMessage, type ReasoningEffort } from "../lib/tauri";
import { normalizeSettings } from "../lib/selection";
import { MarkdownView } from "../components/MarkdownView";
import { WindowHeader } from "../components/WindowHeader";
import { AppIcon } from "../components/AppIcon";

interface Message { id: string; role: "user" | "assistant"; content: string; reasoning?: string }
export function QuickAskWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [pinned, setPinned] = useState(false);
  const [opacity, setOpacity] = useState(100);
  const [session, setSession] = useState("");
  const [effort, setEffort] = useState<ReasoningEffort>("medium");
  const [copiedId, setCopiedId] = useState("");
  const [providerId, setProviderId] = useState("");
  const configRef = useRef<AppSettings | null>(null);
  const request = useRef("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScroll = useRef(true);
  const reset = useCallback(() => {
    const previous = request.current; request.current = "";
    if (previous) void api.cancelAi(previous).catch((reason) => setError(String(reason)));
    setMessages([]); setInput(""); setError(""); setStreaming(false); autoScroll.current = true; inputRef.current?.focus();
  }, []);
  useEffect(() => {
    const apply = (value: AppSettings) => {
      const config = normalizeSettings(value); setSettings(config); configRef.current = config;
      setPinned(config.autoPin); setOpacity(config.windowOpacity); setEffort(config.quickAskReasoningEffort);
      setProviderId((current) => config.providers.some((provider) => provider.id === current) ? current : config.activeProviderId);
    };
    void api.getSettings().then(apply).catch((reason) => setError(String(reason)));
    const open = () => { setSession(createRequestId()); setPinned(configRef.current?.autoPin ?? true); setOpacity(configRef.current?.windowOpacity ?? 100); inputRef.current?.focus(); };
    const listeners = [
      listen<AppSettings>("settings:updated", ({ payload }) => apply(payload)),
      listen("quick-ask:focus", open),
      listen<{ text: string }>("quick-ask:seed", ({ payload }) => { reset(); setInput(`关于这段内容：\n> ${payload.text.replace(/\n/g, "\n> ")}\n\n`); open(); }),
      listen<AiChunkPayload>("ai:chunk", ({ payload }) => {
        if (payload.requestId !== request.current) return;
        setMessages((current) => current.map((message) => message.id === payload.requestId ? { ...message, content: message.content + payload.delta, reasoning: (message.reasoning ?? "") + payload.reasoningDelta } : message));
      }),
      listen<AiDonePayload>("ai:done", ({ payload }) => { if (payload.requestId === request.current) setStreaming(false); }),
      listen<AiErrorPayload>("ai:error", ({ payload }) => { if (payload.requestId === request.current) { setStreaming(false); setError(payload.error); } }),
    ];
    return () => listeners.forEach((listener) => void listener.then((unlisten) => unlisten()));
  }, [reset]);
  useEffect(() => { if (autoScroll.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [messages, error]);
  useEffect(() => {
    const element = inputRef.current;
    if (element) { element.style.height = "0px"; element.style.height = `${Math.min(Math.max(element.scrollHeight, 44), 160)}px`; }
  }, [input]);
  const stop = () => { const active = request.current; request.current = ""; setStreaming(false); if (active) void api.cancelAi(active).catch((reason) => setError(String(reason))); };
  const close = () => { stop(); void api.hideWindow("quick-ask"); };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); if (streaming) stop(); else close(); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") { event.preventDefault(); reset(); }
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, [reset, streaming]);
  const send = async () => {
    const prompt = input.trim(); if (!prompt || streaming) return;
    const history: ChatMessage[] = messages.filter((message) => message.content.trim()).map((message) => ({ role: message.role, content: message.content }));
    history.push({ role: "user", content: prompt });
    const requestId = createRequestId(); request.current = requestId; autoScroll.current = true;
    setInput(""); setError(""); setStreaming(true);
    setMessages((current) => [...current, { id: `user-${requestId}`, role: "user", content: prompt }, { id: requestId, role: "assistant", content: "", reasoning: "" }]);
    try { await api.runQuickAskAi(requestId, history, effort, providerId); }
    catch (reason) { if (request.current === requestId) { setStreaming(false); setError(String(reason)); } }
  };
  const provider = settings?.providers.find((item) => item.id === providerId);
  const modelName = provider ? `${provider.name}: ${provider.model}` : "加载模型…";
  return <div className="window-frame quick-ask-frame" style={{ opacity: opacity / 100 }}>
    <WindowHeader label="quick-ask" className="quick-ask-header" title={<>
      <div className="chat-assistant-badge"><AppIcon size={20} /><span>快捷问答</span></div>
      <label className="chat-model-select" title={modelName}>
        <span>{modelName}</span><ChevronDown size={13} />
        <select aria-label="当前模型" value={providerId} disabled={streaming || !settings} onChange={(event) => setProviderId(event.target.value)}>
          {settings?.providers.map((item) => <option key={item.id} value={item.id}>{item.name}: {item.model}</option>)}
        </select>
      </label>
    </>} pinned={pinned} opacity={opacity} session={session} onPinned={setPinned} onOpacity={setOpacity} onClose={close} onError={setError}>
      <button className="cs-icon-button" aria-label="打开设置" title="设置" onClick={() => void api.openSettings().catch((reason) => setError(String(reason)))}><Settings size={14} /></button>
    </WindowHeader>
    <div ref={scrollRef} className="window-content quick-ask-content" onScroll={() => { const element = scrollRef.current; if (element) autoScroll.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32; }}>
      {!messages.length && !error && <div className="chat-empty quick-ask-empty"><AppIcon size={44} /><span>今天想聊点什么？</span></div>}
      {messages.map((message, index) => <div className="chat-message" data-role={message.role} key={message.id}>
        {message.role === "user" ? message.content : <>
          {settings?.showReasoning && message.reasoning && <details className="reasoning-block"><summary>思考过程</summary><p className="whitespace-pre-wrap mt-2">{message.reasoning}</p></details>}
          {message.content ? <MarkdownView content={message.content} streaming={streaming && index === messages.length - 1} /> : streaming && index === messages.length - 1 ? <div className="window-loading"><Loader2 size={14} className="animate-spin" />{message.reasoning ? "思考中…" : "正在连接模型…"}</div> : null}
          {message.content && <button className="cs-icon-button copy-message" aria-label="复制回答" onClick={() => void api.copyText(message.content).then(() => { setCopiedId(message.id); setTimeout(() => setCopiedId(""), 1400); }).catch((reason) => setError(String(reason)))}>{copiedId === message.id ? <Check size={14} /> : <Copy size={14} />}</button>}
        </>}
      </div>)}
      {error && <div role="alert" className="cs-error break-words text-[13px]">{error}<button className="cs-link block mt-2" onClick={() => void api.openSettings()}>打开设置</button></div>}
    </div>
    <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <textarea ref={inputRef} aria-label="输入问题" title="Enter 发送 · Shift+Enter 换行" rows={1} value={input} placeholder="输入消息…" onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} />
      <div className="chat-composer-toolbar">
        <div className="chat-composer-actions"><button type="button" className="cs-icon-button" aria-label="新对话" title="新对话 (Ctrl+N)" onClick={reset}><MessageSquarePlus size={17} /></button><button type="button" className="cs-icon-button" aria-label="清空输入" title="清空输入" disabled={!input} onClick={() => { setInput(""); inputRef.current?.focus(); }}><Eraser size={17} /></button></div>
        <div className="chat-composer-actions"><label className="chat-effort-select" title="思考强度"><Gauge size={15} /><select aria-label="问答思考强度" value={effort} disabled={streaming} onChange={(event) => setEffort(event.target.value as ReasoningEffort)}>{REASONING_EFFORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.short}</option>)}</select><ChevronDown size={12} /></label>
          {streaming ? <button type="button" className="chat-send" aria-label="停止生成" title="停止生成 (Esc)" onClick={stop}><Square size={13} fill="currentColor" /></button> : <button type="submit" className="chat-send" aria-label="发送消息" title="发送消息 (Enter)" disabled={!input.trim() || !settings}><ArrowUp size={18} /></button>}
        </div>
      </div>
    </form>
  </div>;
}
