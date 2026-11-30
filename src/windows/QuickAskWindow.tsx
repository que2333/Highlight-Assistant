import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Bot, Check, Copy, Loader2, Plus, Send, Settings, Square } from "lucide-react";
import { api, createRequestId, REASONING_EFFORT_OPTIONS, type AiChunkPayload, type AiDonePayload, type AiErrorPayload, type AppSettings, type ChatMessage, type ReasoningEffort } from "../lib/tauri";
import { normalizeSettings } from "../lib/selection";
import { MarkdownView } from "../components/MarkdownView";
import { WindowHeader } from "../components/WindowHeader";

interface Message { id: string; role: "user" | "assistant"; content: string; reasoning?: string }
const PROMPTS = [
  { name: "翻译成中文", prompt: "请把以下内容翻译成自然的中文：\n" },
  { name: "通俗解释", prompt: "请用通俗易懂的方式解释：\n" },
  { name: "优化表达", prompt: "请优化以下内容的表达：\n" },
  { name: "提炼要点", prompt: "请提炼以下内容的核心要点：\n" },
];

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
    try { await api.runQuickAskAi(requestId, history, effort); }
    catch (reason) { if (request.current === requestId) { setStreaming(false); setError(String(reason)); } }
  };
  return <div className="window-frame" style={{ opacity: opacity / 100 }}>
    <WindowHeader label="quick-ask" title={<><Bot size={14} /><span>快捷问答</span></>} pinned={pinned} opacity={opacity} session={session} onPinned={setPinned} onOpacity={setOpacity} onClose={close} onError={setError}>
      <button className="cs-icon-button" aria-label="新对话" title="新对话 (Ctrl+N)" onClick={reset}><Plus size={14} /></button><button className="cs-icon-button" aria-label="打开设置" title="设置" onClick={() => void api.openSettings()}><Settings size={13} /></button>
    </WindowHeader>
    <div className="window-config"><span className="model-name" title={settings?.model}>{settings?.model}</span><select aria-label="问答思考强度" className="cs-select" value={effort} onChange={(event) => setEffort(event.target.value as ReasoningEffort)}>{REASONING_EFFORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.short}</option>)}</select></div>
    <div ref={scrollRef} className="window-content" onScroll={() => { const element = scrollRef.current; if (element) autoScroll.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32; }}>
      {!messages.length && <div className="chat-empty"><Bot size={28} /><span>有什么可以帮你？</span><p>Enter 发送 · Shift+Enter 换行</p><div className="chat-prompts">{PROMPTS.map((item) => <button className="cs-button" key={item.name} onClick={() => { setInput(item.prompt); inputRef.current?.focus(); }}>{item.name}</button>)}</div></div>}
      {messages.map((message, index) => <div className="chat-message" data-role={message.role} key={message.id}>
        {message.role === "user" ? message.content : <>
          {settings?.showReasoning && message.reasoning && <details className="reasoning-block"><summary>思考过程</summary><p className="whitespace-pre-wrap mt-2">{message.reasoning}</p></details>}
          {message.content ? <MarkdownView content={message.content} streaming={streaming && index === messages.length - 1} /> : streaming && index === messages.length - 1 ? <div className="window-loading"><Loader2 size={14} className="animate-spin" />{message.reasoning ? "思考中…" : "正在连接模型…"}</div> : null}
          {message.content && <button className="cs-icon-button copy-message" aria-label="复制回答" onClick={() => void api.copyText(message.content).then(() => { setCopiedId(message.id); setTimeout(() => setCopiedId(""), 1400); }).catch((reason) => setError(String(reason)))}>{copiedId === message.id ? <Check size={14} /> : <Copy size={14} />}</button>}
        </>}
      </div>)}
      {error && <div role="alert" className="cs-error break-words text-[13px]">{error}<button className="cs-link block mt-2" onClick={() => void api.openSettings()}>打开设置</button></div>}
    </div>
    <form className="window-followup" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <textarea ref={inputRef} aria-label="输入问题" rows={2} value={input} placeholder="输入消息…" onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} />
      {streaming ? <button type="button" className="cs-icon-button" aria-label="停止生成" onClick={stop}><Square size={14} /></button> : <button type="submit" className="cs-icon-button" aria-label="发送消息" disabled={!input.trim()}><Send size={16} /></button>}
    </form>
  </div>;
}
