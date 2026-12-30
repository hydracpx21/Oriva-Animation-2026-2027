export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand" style={compact ? { paddingRight: 0 } : undefined}>
      <div className="mark" aria-hidden="true">
        <img src="/assets/prism-icon.png" alt="" draggable={false} />
      </div>
      <div className="word">
        <b>PRISM</b>
        <span>ENGINE</span>
      </div>
    </div>
  );
}
