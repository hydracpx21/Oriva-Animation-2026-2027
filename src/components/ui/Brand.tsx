export const PRISM_LOGO_SRC = '/assets/aistudio/download_e48a30da.webp';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand" style={compact ? { paddingRight: 0 } : undefined}>
      <div className="mark" aria-hidden="true">
        <img src={PRISM_LOGO_SRC} alt="" draggable={false} />
      </div>
      <div className="word">
        <b>PRISM</b>
        <span>ENGINE</span>
      </div>
    </div>
  );
}
