import type { CSSProperties } from 'react';

export type TransitionMode = 'open' | 'close' | 'logout' | 'shutdown';
export type TransitionStage = 'cover' | 'reveal';

interface Props {
  mode: TransitionMode;
  stage: TransitionStage;
  rect?: DOMRect | null;
  label: string;
  sublabel?: string;
}

function contentFor(mode: TransitionMode, label: string, sublabel?: string) {
  const kicker = mode === 'open' ? 'ENTRANDO NA CENA'
    : mode === 'close' ? 'FINALIZANDO SESSÃO DE TRABALHO'
      : mode === 'logout' ? 'PROTEGENDO SUA CONTA'
        : 'ENCERRANDO APLICATIVO';
  const detail = sublabel ?? (
    mode === 'open' ? 'Preparando viewport, cena e timeline'
      : mode === 'close' ? 'Salvando o estado visual do estúdio'
        : mode === 'logout' ? 'Sua sessão local está sendo encerrada'
          : 'Até a próxima criação'
  );
  return { kicker, detail };
}

export function TransitionLayer({ mode, stage, rect, label, sublabel }: Props) {
  const { kicker, detail } = contentFor(mode, label, sublabel);
  const style = (rect
    ? {
      '--ox': `${Math.max(0, rect.left)}px`,
      '--oy': `${Math.max(0, rect.top)}px`,
      '--ow': `${Math.max(24, rect.width)}px`,
      '--oh': `${Math.max(24, rect.height)}px`,
    }
    : {
      '--ox': '36vw',
      '--oy': '36vh',
      '--ow': '28vw',
      '--oh': '28vh',
    }) as CSSProperties;

  return (
    <div
      className={`cine-transition mode-${mode} stage-${stage}`}
      style={style}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {mode === 'open' ? (
        <div className="cine-iris" aria-hidden="true">
          <div className="cine-iris-glow" />
          <div className="cine-iris-grid" />
        </div>
      ) : (
        <>
          <div className="cine-shutter top" aria-hidden="true" />
          <div className="cine-shutter bottom" aria-hidden="true" />
          <div className="cine-sweep" aria-hidden="true" />
        </>
      )}

      <div className="ct-content">
        <div className="ct-mark" aria-hidden="true">
          <img src="/assets/orvia-crest.png" alt="" draggable={false} />
        </div>
        <div className="ct-kicker">{kicker}</div>
        <h2>{label}</h2>
        <p>{detail}</p>
        <div className="ct-line"><span /></div>
      </div>

      <div className="ct-corner top-left" aria-hidden="true" />
      <div className="ct-corner top-right" aria-hidden="true" />
      <div className="ct-corner bottom-left" aria-hidden="true" />
      <div className="ct-corner bottom-right" aria-hidden="true" />
    </div>
  );
}
