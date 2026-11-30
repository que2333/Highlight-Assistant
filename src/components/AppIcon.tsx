export function AppIcon({ size = 22, className = "" }: { size?: number; className?: string }) {
  return <img src="/app-icon.png" width={size} height={size} className={`app-icon ${className}`} alt="" aria-hidden="true" draggable={false} />;
}
