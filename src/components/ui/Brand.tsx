export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand" style={compact ? { paddingRight: 0 } : undefined}>
      <div className="mark" aria-hidden="true">
        <img src="/assets/orvia-crest.png" alt="" draggable={false} />
      </div>
      <div className="word">
        <b>ORVIA</b>
        <span>ANIMATION</span>
      </div>
    </div>
  );
}
