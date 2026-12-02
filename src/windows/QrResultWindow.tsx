import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, Copy, ExternalLink } from "lucide-react";
import { api, type ScreenshotQrCode } from "../lib/tauri";
import { ScreenshotResultFrame } from "../components/ScreenshotResultFrame";

export function QrResultWindow() {
  const [codes, setCodes] = useState<ScreenshotQrCode[]>([]), [copied, setCopied] = useState(-1), [error, setError] = useState("");
  const close = () => void getCurrentWindow().close();
  useEffect(() => {
    void api.getQrResult().then(setCodes).catch(reason => setError(String(reason)));
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, []);
  return <ScreenshotResultFrame title="二维码" onClose={close}>
    {codes.map((code, index) => <article key={index} className="xw-qr-result"><p>{code.content}</p><div className="xw-result-actions"><button onClick={() => void api.copyText(code.content).then(() => { setCopied(index); setTimeout(() => setCopied(-1), 2000); }).catch(reason => setError(String(reason)))}>{copied === index ? <Check size={14} /> : <Copy size={14} />}复制</button>{/^https?:\/\//i.test(code.content) && <button onClick={() => void api.openExternal(code.content).catch(reason => setError(String(reason)))}><ExternalLink size={14} />打开链接</button>}</div></article>)}
    {error && <p role="alert" className="cs-error">{error}</p>}
  </ScreenshotResultFrame>;
}
