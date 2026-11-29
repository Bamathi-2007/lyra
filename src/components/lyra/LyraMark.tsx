export function LyraMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <circle cx="32" cy="32" r="28" className="fill-primary" />
      <g className="fill-accent">
        <rect x="18" y="27" width="4" height="10" rx="2" />
        <rect x="26" y="20" width="4" height="24" rx="2" />
        <rect x="34" y="15" width="4" height="34" rx="2" />
        <rect x="42" y="23" width="4" height="18" rx="2" />
      </g>
    </svg>
  );
}
