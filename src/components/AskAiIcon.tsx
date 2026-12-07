import { MessageSquareMore } from "lucide-react";

export function AskAiIcon({ size = 18, className }: { size?: number; className?: string }) {
  return <MessageSquareMore size={size} className={className} aria-hidden="true" />;
}
