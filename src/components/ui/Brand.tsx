export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand" style={compact ? { paddingRight: 0 } : undefined}>
      <div className="mark" />
      <div className="word">
        <b>OVER</b>
        <span>STUDIO ANIMATION</span>
      </div>
    </div>
  );
}
