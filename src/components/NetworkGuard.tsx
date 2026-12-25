import { CheckCircle2, Loader2, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useT } from '../i18n/useT';

export function NetworkGuard() {
  const t = useT();
  const { status, checking, rttMs, restoredFlash, retryNow } = useNetworkStatus();

  return (
    <>
      {status === 'offline' && (
        <div className="net-offline-overlay" role="alertdialog" aria-modal="true" aria-labelledby="net-offline-title">
          <div className="net-offline-card">
            <div className="net-offline-mark" aria-hidden="true">
              <img src="/assets/orvia-crest.png" alt="" draggable={false} />
            </div>

            <div className="net-offline-badge">
              <WifiOff size={13} aria-hidden="true" />
              <span>{t('offlineBadge')}</span>
            </div>

            <h1 id="net-offline-title">{t('offlineTitle')}</h1>
            <p>{t('offlineDesc')}</p>

            <button
              type="button"
              className="net-retry-btn"
              onClick={() => void retryNow()}
              disabled={checking}
            >
              {checking ? (
                <Loader2 size={15} className="net-spin" aria-hidden="true" />
              ) : (
                <RefreshCw size={15} aria-hidden="true" />
              )}
              <span>{checking ? t('offlineChecking') : t('offlineRetry')}</span>
            </button>
          </div>
        </div>
      )}

      {status === 'slow' && (
        <div className="net-banner net-banner-slow" role="status" aria-live="polite">
          <Wifi size={14} className="net-slow-icon" aria-hidden="true" />
          <div className="net-banner-copy">
            <b>{t('slowTitle')}</b>
            <span>
              {t('slowDesc')}
              {rttMs !== null ? ` (${rttMs} ms)` : ''}
            </span>
          </div>
          <button
            type="button"
            className="net-banner-retry"
            onClick={() => void retryNow()}
            disabled={checking}
            title={t('offlineRetry')}
            aria-label={t('offlineRetry')}
          >
            {checking ? <Loader2 size={13} className="net-spin" /> : <RefreshCw size={13} />}
          </button>
        </div>
      )}

      {status === 'online' && restoredFlash && (
        <div className="net-banner net-banner-restored" role="status" aria-live="polite">
          <CheckCircle2 size={14} aria-hidden="true" />
          <span>{t('connectionRestored')}</span>
        </div>
      )}
    </>
  );
}
