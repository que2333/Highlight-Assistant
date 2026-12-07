import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ArrowRight, ArrowUp, Check, Copy, CornerDownLeft, Eraser, FileText, Languages, Lightbulb, Loader2, MessageSquarePlus, Settings, Square, X } from "lucide-react";
import { api, createRequestId, type AiChunkPayload, type AiDonePayload, type AiErrorPayload, type AppSettings, type ChatMessage, type QuickAssistantAction, type ReasoningEffort } from "../lib/tauri";
import { normalizeSettings } from "../lib/selection";
import { MarkdownView } from "../components/MarkdownView";
import { WindowHeader } from "../components/WindowHeader";
import { AppIcon } from "../components/AppIcon";
import { AskAiIcon } from "../components/AskAiIcon";
import { Select } from "../components/Select";
import { ReasoningControl } from "../components/ReasoningControl";
import { ModelPicker } from "../components/ModelPicker";
import { IMAGE_LANGUAGES } from "../lib/screenshotTools";

interface Message { id: string; role: "user" | "assistant"; content: string; reasoning?: string }

const ACTIONS = [
  { id: "ask", label: "回答此问题", description: "围绕你的问题展开回答", icon: AskAiIcon },
  { id: "translate", label: "文本翻译", description: "保留原意，转换为目标语言", icon: Languages },
  { id: "summarize", label: "内容总结", description: "提炼重点，快速读懂长文", icon: FileText },
  { id: "explain", label: "解释说明", description: "把概念和内容讲得更清楚", icon: Lightbulb },
] as const;

export function QuickAskWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [clipboard, setClipboard] = useState("");
  const [activeAction, setActiveAction] = useState(0);
  const [conversationAction, setConversationAction] = useState<QuickAssistantAction>("ask");
  const [targetLang, setTargetLang] = useState("zh-CN");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [pinned, setPinned] = useState(false);
  const [opacity, setOpacity] = useState(100);
  const [session, setSession] = useState("");
  const [effort, setEffort] = useState<ReasoningEffort>("medium");
  const [copiedId, setCopiedId] = useState("");
  const [providerOverride, setProviderOverride] = useState("");
  const configRef = useRef<AppSettings | null>(null);
  const request = useRef("");
  const clipboardRead = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScroll = useRef(true);
  const reset = useCallback(() => {
    clipboardRead.current++;
    const previous = request.current; request.current = "";
    if (previous) void api.cancelAi(previous).catch((reason) => setError(String(reason)));
    setMessages([]);
    setInput("");
    setClipboard("");
    setActiveAction(0);
    setConversationAction("ask");
    setError("");
    setStreaming(false);
    autoScroll.current = true;
  }, []);
  useEffect(() => {
    let active = true;
    const apply = (value: AppSettings) => {
      const previous = configRef.current;
      const config = normalizeSettings(value);
      setSettings(config);
      configRef.current = config;
      setPinned(config.quickAskPinned ?? config.autoPin);
      setOpacity(config.windowOpacity);
      if (previous?.quickAskReasoningEffort !== config.quickAskReasoningEffort) setEffort(config.quickAskReasoningEffort);
      if (previous && (previous.quickAskProviderId !== config.quickAskProviderId || previous.activeProviderId !== config.activeProviderId)) setProviderOverride("");
      if (!config.quickAskEnabled) reset();
      if (!config.quickAskReadClipboard) {
        clipboardRead.current++;
        setClipboard("");
      }
    };
    const open = () => { setSession(createRequestId()); setPinned(configRef.current?.quickAskPinned ?? configRef.current?.autoPin ?? true); setOpacity(configRef.current?.windowOpacity ?? 100); inputRef.current?.focus(); };
    const listeners = [
      listen<AppSettings>("settings:updated", ({ payload }) => apply(payload)),
      listen<{ readClipboard: boolean }>("quick-ask:focus", ({ payload }) => {
        open();
        if (!payload?.readClipboard) return;
        const read = ++clipboardRead.current;
        setClipboard("");
        void api.readClipboardText().then((text) => {
          if (active && clipboardRead.current === read) setClipboard(text.trim());
        }).catch(() => {});
      }),
      listen<{ text: string }>("quick-ask:seed", ({ payload }) => { reset(); setInput(`关于这段内容：\n> ${payload.text.replace(/\n/g, "\n> ")}\n\n`); open(); }),
      listen<AiChunkPayload>("ai:chunk", ({ payload }) => {
        if (payload.requestId !== request.current) return;
        setMessages((current) => current.map((message) => message.id === payload.requestId ? { ...message, content: message.content + payload.delta, reasoning: (message.reasoning ?? "") + payload.reasoningDelta } : message));
      }),
      listen<AiDonePayload>("ai:done", ({ payload }) => {
        if (payload.requestId === request.current) { request.current = ""; setStreaming(false); }
      }),
      listen<AiErrorPayload>("ai:error", ({ payload }) => {
        if (payload.requestId === request.current) { request.current = ""; setStreaming(false); setError(payload.error); }
      }),
    ];
    void Promise.all([Promise.all(listeners), api.getSettings()]).then(async ([, config]) => {
      if (!active) return;
      apply(config);
      await api.lazyWindowReady();
    }).catch((reason) => { if (active) setError(String(reason)); });
    return () => { active = false; listeners.forEach((listener) => void listener.then((unlisten) => unlisten())); };
  }, [reset]);
  useEffect(() => { if (autoScroll.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [messages, error]);
  useEffect(() => {
    const element = inputRef.current;
    if (element) { element.style.height = "0px"; element.style.height = `${Math.min(Math.max(element.scrollHeight, 44), 160)}px`; }
  }, [input, messages.length]);
  useEffect(() => { inputRef.current?.focus(); }, [messages.length === 0]);
  const stop = () => { const active = request.current; request.current = ""; setStreaming(false); if (active) void api.cancelAi(active).catch((reason) => setError(String(reason))); };
  const close = () => { clipboardRead.current++; stop(); void api.hideWindow("quick-ask"); };
  const rememberPinned = (value: boolean) => {
    setPinned(value);
    if (configRef.current) {
      const next = { ...configRef.current, quickAskPinned: value };
      configRef.current = next; setSettings(next);
    }
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); if (streaming) stop(); else close(); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") { event.preventDefault(); reset(); }
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, [reset, streaming]);
  const home = messages.length === 0;
  const showClipboard = home && !!clipboard;
  const draft = input.trim();
  const prompt = showClipboard && clipboard !== draft ? [clipboard, draft].filter(Boolean).join("\n\n") : draft;
  const modelOverride = settings?.providers.some((provider) => provider.id === providerOverride) ? providerOverride : "";
  const selectedAction = ACTIONS[activeAction].id;
  const selectedMode = home ? selectedAction : conversationAction;
  const responseModel = settings?.quickAskProviderId || settings?.activeProviderId || "";
  const providerId = modelOverride || (selectedMode === "translate" ? settings?.translateProviderId : "") || responseModel;
  const provider = settings?.providers.find((item) => item.id === providerId);
  const canSend = !!prompt && !!settings?.quickAskEnabled;

  const clearClipboard = () => {
    clipboardRead.current++;
    setClipboard("");
    inputRef.current?.focus();
  };

  const send = async (action = selectedMode, language?: string) => {
    const rerunTranslation = language !== undefined;
    const source = rerunTranslation ? messages[0]?.content : prompt;
    if (!source || !settings?.quickAskEnabled || (request.current && !rerunTranslation)) return;
    if (rerunTranslation && request.current) stop();
    const lang = language ?? (home ? settings.quickAskTargetLang ?? settings.translateTargetLang : targetLang);
    const history: ChatMessage[] = rerunTranslation ? [] : messages
      .filter((message) => message.content.trim())
      .map(({ role, content }) => ({ role, content }));
    history.push({ role: "user", content: source });
    const requestId = createRequestId();
    request.current = requestId;
    clipboardRead.current++;
    autoScroll.current = true;
    setInput("");
    setClipboard("");
    setError("");
    setStreaming(true);
    setTargetLang(lang);
    setConversationAction(action);
    setMessages((current) => [
      ...(rerunTranslation ? [] : current),
      { id: `user-${requestId}`, role: "user", content: source },
      { id: requestId, role: "assistant", content: "", reasoning: "" },
    ]);
    try { await api.runQuickAskAi(requestId, history, effort, modelOverride || undefined, action, lang); }
    catch (reason) {
      if (request.current === requestId) {
        request.current = "";
        setStreaming(false);
        setError(String(reason));
        setMessages((current) => home || rerunTranslation ? [] : current.slice(0, -2));
        setInput(source);
      }
    }
  };

  const inputField = <textarea ref={inputRef} aria-label={home ? "快捷助手输入" : "输入追问"} rows={1} value={input}
    placeholder={home ? (provider?.model ? `询问 ${provider.model} 获取帮助…` : "输入文字或问题…") : "继续追问…"}
    onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (home && (event.key === "ArrowDown" || event.key === "ArrowUp") && !event.shiftKey) {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setActiveAction((index) => (index + direction + ACTIONS.length) % ACTIONS.length);
      }
      if (event.key === "Backspace" && !input && showClipboard) clearClipboard();
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void send();
      }
    }} />;
  return <div className="window-frame quick-ask-frame" style={{ opacity: opacity / 100 }}>
    <WindowHeader label="quick-ask" className="quick-ask-header" title={<>
      <div className="chat-assistant-badge"><AppIcon size={20} /><span>快捷助手</span></div>
      <ModelPicker providers={settings?.providers ?? []} value={providerId} disabled={streaming || !settings} onChange={setProviderOverride} />
    </>} pinned={pinned} opacity={opacity} session={session} onPinned={rememberPinned} onOpacity={setOpacity} onClose={close} onError={setError}>
      <button className="cs-icon-button" aria-label="快捷助手设置" title="快捷助手设置" onClick={() => void api.openSettings(true).catch((reason) => setError(String(reason)))}><Settings size={14} /></button>
    </WindowHeader>
    {home && <div className="window-content quick-assistant-home">
      <form className="quick-assistant-input" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <AskAiIcon size={23} />
        {inputField}
        <ReasoningControl value={effort} onChange={setEffort} />
      </form>
      {showClipboard && <div className="quick-assistant-clipboard">
        <div><strong>剪贴板</strong><p>{clipboard}</p></div>
        <button type="button" className="cs-icon-button" aria-label="移除剪贴板内容" onClick={clearClipboard}><X size={15} /></button>
      </div>}
      <div className="quick-assistant-actions" aria-label="快捷操作">
        {ACTIONS.map(({ id, label, description, icon: Icon }, index) => <button key={id} type="button"
          data-active={activeAction === index} onPointerMove={() => setActiveAction(index)} onFocus={() => setActiveAction(index)}
          aria-disabled={!canSend} onClick={() => void send(id)}>
          <span className="quick-action-icon"><Icon size={18} aria-hidden="true" /></span><span className="quick-action-copy"><strong>{label}</strong><small>{description}</small></span>
          {activeAction === index && <CornerDownLeft className="quick-assistant-enter" size={16} aria-hidden="true" />}
        </button>)}
      </div>
      <div className="quick-assistant-keyboard"><span><kbd>↑</kbd><kbd>↓</kbd> 选择操作</span><span><kbd>Enter</kbd> 执行</span><span><kbd>Shift + Enter</kbd> 换行</span></div>
      {error && <div role="alert" className="cs-error break-words text-[13px]">{error}</div>}
    </div>}
    {!home && <>
    {conversationAction === "translate" && <div className="quick-assistant-translation translation-controls">
      <span className="detected-language">自动检测</span><ArrowRight size={15} aria-hidden="true" />
      <Select label="翻译目标语言" value={targetLang} options={IMAGE_LANGUAGES.map(([value, label]) => ({ value, label }))}
        onValueChange={lang => { void api.setTranslateTarget(lang, true).catch((reason) => setError(String(reason))); void send("translate", lang); }} />
    </div>}
    <div ref={scrollRef} className="window-content quick-ask-content" onScroll={() => { const element = scrollRef.current; if (element) autoScroll.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32; }}>
      {messages.map((message, index) => <div className="chat-message" data-role={message.role} key={message.id}>
        {message.role === "user" ? message.content : <>
          {settings?.showReasoning && message.reasoning && <details className="reasoning-block"><summary>思考过程</summary><p className="whitespace-pre-wrap mt-2">{message.reasoning}</p></details>}
          {message.content ? <MarkdownView content={message.content} streaming={streaming && index === messages.length - 1} /> : streaming && index === messages.length - 1 ? <div className="window-loading"><Loader2 size={14} className="animate-spin" />{message.reasoning ? "思考中…" : "正在连接模型…"}</div> : null}
          {message.content && <button className="cs-icon-button copy-message" aria-label="复制回答" onClick={() => void api.copyText(message.content).then(() => { setCopiedId(message.id); setTimeout(() => setCopiedId(""), 1400); }).catch((reason) => setError(String(reason)))}>{copiedId === message.id ? <Check size={14} /> : <Copy size={14} />}</button>}
        </>}
      </div>)}
      {error && <div role="alert" className="cs-error break-words text-[13px]">{error}<button className="cs-link block mt-2" onClick={() => void api.openSettings(true)}>打开设置</button></div>}
    </div>
    <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      {inputField}
      <div className="chat-composer-toolbar">
        <div className="chat-composer-actions"><button type="button" className="cs-icon-button" aria-label="新对话" title="新对话 (Ctrl+N)" onClick={reset}><MessageSquarePlus size={17} /></button><button type="button" className="cs-icon-button" aria-label="清空输入" title="清空输入" disabled={!input} onClick={() => { setInput(""); inputRef.current?.focus(); }}><Eraser size={17} /></button></div>
        <div className="chat-composer-actions"><ReasoningControl value={effort} disabled={streaming} onChange={setEffort} />
          {streaming ? <button type="button" className="chat-send" aria-label="停止生成" title="停止生成 (Esc)" onClick={stop}><Square size={13} fill="currentColor" /></button> : <button type="submit" className="chat-send" aria-label="发送消息" title="发送消息 (Enter)" disabled={!input.trim() || !settings}><ArrowUp size={18} /></button>}
        </div>
      </div>
    </form>
    </>}
  </div>;
}
