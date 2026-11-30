import { MessageCircleQuestion } from "lucide-react";

export function AskAiIcon({ size = 18, className }: { size?: number; className?: string }) {
  return <MessageCircleQuestion size={size} className={className} aria-hidden="true" />;
}
