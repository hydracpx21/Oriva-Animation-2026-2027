import { useEffect } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { Modal } from '../ui/controls';
import { formatBytes, selectPlatformAsset, useUpdaterStore } from '../../updater/updateService';

export function UpdateModal() {
  const modalOpen = useUpdaterStore((s) => s.modalOpen);
  const currentVersion = useUpdaterStore((s) => s.currentVersion);
  const isAndroidNative = useUpdaterStore((s) => s.isAndroidNative);
  const platform = useUpdaterStore((s) => s.platform);
  const status = useUpdaterStore((s) => s.status);
  const release = useUpdaterStore((s) => s.release);
  const error = useUpdaterStore((s) => s.error);
  const progress = useUpdaterStore((s) => s.progress);
  const dismissForLater = useUpdaterStore((s) => s.dismissForLater);
  const startUpdate = useUpdaterStore((s) => s.startUpdate);
  const openPermissionAndWait = useUpdaterStore((s) => s.openPermissionAndWait);
  const retryInstall = useUpdaterStore((s) => s.retryInstall);

  // When user returns from Android's "Permitir desta fonte" screen, auto-try launching installer
  useEffect(() => {
    if (!modalOpen || status !== 'permission_required' || !isAndroidNative) return;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void retryInstall();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [modalOpen, status, isAndroidNative, retryInstall]);

  if (!modalOpen || !release) return null;

  const isBusy = status === 'downloading';
  const pct = progress?.percent ?? 0;
  const asset = selectPlatformAsset(release, platform);
  const fileLabel = platform === 'desktop' ? 'instalador' : 'APK';
  const phaseLabel =
    progress?.phase === 'connecting'
      ? 'Conectando ao servidor de atualização...'
      : progress?.phase === 'verifying'
        ? `Verificando integridade do ${fileLabel}...`
        : `Baixando nova versão do ${fileLabel}...`;

  return (
    <Modal
      title="Nova versão disponível"
      onClose={dismissForLater}
      footer={
        <>
          {status === 'update_available' && (
            <>
              <button type="button" className="btn ghost" onClick={dismissForLater}>
                Depois
              </button>
              <button type="button" className="btn primary" onClick={() => void startUpdate()}>
                <PrismIcons.Download size={14} /> Atualizar agora
              </button>
            </>
          )}

          {status === 'downloading' && (
            <button type="button" className="btn ghost" disabled>
              <PrismIcons.Refresh size={14} className="net-spin" /> Atualizando...
            </button>
          )}

          {status === 'permission_required' && (
            <>
              <button type="button" className="btn ghost" onClick={dismissForLater}>
                Depois
              </button>
              <button type="button" className="btn" onClick={() => void openPermissionAndWait()}>
                <PrismIcons.ShieldCheck size={14} /> Autorizar
              </button>
              <button type="button" className="btn primary" onClick={() => void retryInstall()}>
                Instalar agora
              </button>
            </>
          )}

          {status === 'installer_opened' && (
            <>
              <button type="button" className="btn ghost" onClick={dismissForLater}>
                Fechar
              </button>
              {isAndroidNative && (
                <button type="button" className="btn primary" onClick={() => void retryInstall()}>
                  Abrir instalador novamente
                </button>
              )}
            </>
          )}

          {status === 'error' && (
            <>
              <button type="button" className="btn ghost" onClick={dismissForLater}>
                Depois
              </button>
              <button type="button" className="btn primary" onClick={() => void startUpdate()}>
                <PrismIcons.Download size={14} /> Tentar novamente
              </button>
            </>
          )}
        </>
      }
    >
      <div className="updater-modal-body">
        <div className="updater-version-row">
          <span className="updater-version-pill">v{currentVersion}</span>
          <PrismIcons.ArrowRight size={14} aria-hidden="true" />
          <span className="updater-version-pill is-new">v{release.version}</span>
          {asset && asset.size > 0 && (
            <span className="updater-size">{formatBytes(asset.size)}</span>
          )}
        </div>

        <p className="updater-release-title">{release.name}</p>

        {release.notes && (
          <div className="updater-notes">
            <pre>{release.notes}</pre>
          </div>
        )}

        <div className="updater-preserve-note">
          <PrismIcons.ShieldCheck size={15} aria-hidden="true" />
          <span>
            A atualização instala por cima da versão atual e preserva todos os seus projetos e configurações.
          </span>
        </div>

        {isBusy && (
          <div className="updater-progress-wrap" role="status" aria-live="polite">
            <div className="updater-progress-meta">
              <span>{phaseLabel}</span>
              <span>
                {progress && progress.totalBytes > 0
                  ? `${pct}% · ${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)}`
                  : `${formatBytes(progress?.downloadedBytes ?? 0)}`}
              </span>
            </div>
            <div className="updater-progress-track">
              <div className="updater-progress-fill" style={{ width: `${Math.max(4, pct)}%` }} />
            </div>
          </div>
        )}

        {status === 'permission_required' && (
          <div className="updater-callout is-warn" role="status">
            <PrismIcons.CircleExclamation size={15} aria-hidden="true" />
            <span>
              Autorize o Android a instalar atualizações da PRISM ENGINE e depois toque em <b>Instalar agora</b>.
            </span>
          </div>
        )}

        {status === 'installer_opened' && (
          <div className="updater-callout is-ok" role="status">
            <PrismIcons.CircleCheck size={15} aria-hidden="true" />
            <span>
              {isAndroidNative
                ? 'Instalador do Android aberto. Confirme para concluir a atualização.'
                : platform === 'desktop'
                  ? 'Instalador do PC baixado e iniciado. Conclua a instalação para atualizar por cima da versão atual — projetos e configurações são preservados.'
                  : 'Download do APK iniciado. No Android, abra o arquivo baixado para atualizar por cima da versão atual.'}
            </span>
          </div>
        )}

        {status === 'error' && error && (
          <div className="updater-callout is-err" role="alert">
            <PrismIcons.CircleExclamation size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
