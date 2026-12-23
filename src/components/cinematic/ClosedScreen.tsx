import { Power, RotateCcw } from 'lucide-react';

export function ClosedScreen({ onReopen }: { onReopen: () => void }) {
  return (
    <div className="app-closed">
      <div className="app-closed-glow" aria-hidden="true" />
      <div className="app-closed-mark" aria-hidden="true"><span /></div>
      <div className="app-closed-kicker">OVER STUDIO ANIMATION</div>
      <h1>Estúdio encerrado</h1>
      <p>Sua sessão local foi preservada. Até a próxima criação.</p>
      <button type="button" className="btn primary" onClick={onReopen}>
        <RotateCcw size={14} /> Reabrir aplicativo
      </button>
      <div className="app-closed-hint"><Power size={12} /> Você já pode fechar esta aba com segurança.</div>
    </div>
  );
}
