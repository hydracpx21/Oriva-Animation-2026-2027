import { useEffect, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { Modal } from '../ui/controls';
import { useUpdaterStore } from '../../updater/updateService';
import {
  BETA_ENDS_LABEL,
  BETA_STARTED_LABEL,
  formatBetaCountdown,
  getBetaStatus,
  useBetaProgram,
} from '../../beta/betaProgram';

const TICK_MS = 60_000;

function useBetaStatus() {
  const [status, setStatus] = useState(getBetaStatus);
  useEffect(() => {
    const id = window.setInterval(() => setStatus(getBetaStatus()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  return status;
}

export function BetaBadge() {
  const status = useBetaStatus();
  const openProgram = useBetaProgram((s) => s.openProgram);
  const ended = status.phase === 'ended';

  return (
    <button
      type="button"
      className={`beta-badge${ended ? ' is-ended' : ''}`}
      onClick={openProgram}
      title={
        ended
          ? `Programa beta encerrado em ${BETA_ENDS_LABEL}`
          : `Programa beta oficial · testes até ${BETA_ENDS_LABEL} · ${formatBetaCountdown(status)}`
      }
      aria-label={ended ? 'Beta encerrado' : `Beta, ${formatBetaCountdown(status)}`}
    >
      <span className="beta-badge-dot" aria-hidden="true" />
      <span className="beta-badge-label">{ended ? 'BETA ENCERRADO' : 'BETA'}</span>
      {!ended && <span className="beta-badge-time tb-hide-md">{formatBetaCountdown(status)}</span>}
    </button>
  );
}

export function BetaProgramModal() {
  const status = useBetaStatus();
  const open = useBetaProgram((s) => s.open);
  const endedAcknowledged = useBetaProgram((s) => s.endedAcknowledged);
  const openProgram = useBetaProgram((s) => s.openProgram);
  const closeProgram = useBetaProgram((s) => s.closeProgram);
  const acknowledgeEnded = useBetaProgram((s) => s.acknowledgeEnded);
  const currentVersion = useUpdaterStore((s) => s.currentVersion);
  const platform = useUpdaterStore((s) => s.platform);
  const ended = status.phase === 'ended';

  useEffect(() => {
    if (ended && !endedAcknowledged) openProgram();
  }, [ended, endedAcknowledged, openProgram]);

  if (!open) return null;

  const platformLabel =
    platform === 'android' ? 'Android (APK)' : platform === 'desktop' ? 'PC (instalador .exe)' : 'Navegador (web)';

  return (
    <Modal
      title={ended ? 'Programa beta encerrado' : 'Programa beta oficial'}
      onClose={ended ? acknowledgeEnded : closeProgram}
      maxWidth="520px"
      footer={
        ended ? (
          <button type="button" className="btn primary" onClick={acknowledgeEnded}>
            Entendi
          </button>
        ) : (
          <button type="button" className="btn ghost" onClick={closeProgram}>
            Fechar
          </button>
        )
      }
    >
      <div className="beta-modal-body">
        <div className={`beta-modal-status${ended ? ' is-ended' : ''}`}>
          <PrismIcons.ShieldCheck size={16} aria-hidden="true" />
          <span>
            {ended
              ? `Os testes beta foram encerrados oficialmente em ${BETA_ENDS_LABEL}.`
              : `Testes beta em andamento · ${formatBetaCountdown(status)}`}
          </span>
        </div>

        <dl className="beta-modal-facts">
          <div>
            <dt>Versão em teste</dt>
            <dd>v{currentVersion}</dd>
          </div>
          <div>
            <dt>Plataforma</dt>
            <dd>{platformLabel}</dd>
          </div>
          <div>
            <dt>Início do beta</dt>
            <dd>{BETA_STARTED_LABEL}</dd>
          </div>
          <div>
            <dt>Término oficial</dt>
            <dd>{BETA_ENDS_LABEL}</dd>
          </div>
        </dl>

        <p className="beta-modal-text">
          {ended
            ? 'Esta build continua funcionando normalmente: projetos, arquivos e configurações permanecem salvos no seu dispositivo. A partir de agora, use o verificador de atualizações para receber as versões estáveis.'
            : `Esta é uma build beta do PRISM ENGINE distribuída para testes. Ela recebe atualizações automáticas: quando uma nova versão é publicada, o próprio aplicativo avisa e instala por cima, preservando seus projetos. Em ${BETA_ENDS_LABEL} o período de testes beta se encerra oficialmente.`}
        </p>

        {!ended && (
          <ul className="beta-modal-list">
            <li>Teste modelagem, animação, render e execução de jogos.</li>
            <li>Verifique se a atualização automática encontra novas versões.</li>
            <li>Envie erros e sugestões junto com a versão exibida acima.</li>
          </ul>
        )}
      </div>
    </Modal>
  );
}
