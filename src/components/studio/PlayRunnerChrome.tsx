import { useEffect, useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { usePlayMode } from '../../store/playMode';
import { useStudio } from '../../store/studioStore';
import { useClock } from '../../store/useClock';
import { audioEngine } from '../../engine/audio/audioEngine';
import { resolveValidPlayCamera } from '../../engine/camera/cinematic';
import { resolveEngineMode } from '../../engine/scene/modeIsolation';
import { usePlatformInput } from '../../lib/uiMode';

export type PlayRunnerWindowMode = 'windowed' | 'maximized';
export type PlayRunnerAspect = 'free' | '16:9' | '9:16';

const SPEED_STEPS = [0.5, 1, 1.5, 2] as const;

export function PlayRunnerChrome({
  windowMode,
  onToggleWindowMode,
  aspect,
  onCycleAspect,
  compact = false,
}: {
  windowMode: PlayRunnerWindowMode;
  onToggleWindowMode: () => void;
  aspect: PlayRunnerAspect;
  onCycleAspect: () => void;
  compact?: boolean;
}) {
  const project = useStudio((s) => s.project);
  const { showKeyboardCommands: showKbd, showMouseCommands: showMouse } = usePlatformInput();
  const playStatus = usePlayMode((s) => s.status);
  const speed = usePlayMode((s) => s.speed);
  const liveFps = usePlayMode((s) => s.liveFps);
  const useActiveCamera = usePlayMode((s) => s.useActiveCamera);
  const togglePlayPause = usePlayMode((s) => s.togglePlayPause);
  const restart = usePlayMode((s) => s.restart);
  const stop = usePlayMode((s) => s.stop);
  const setSpeed = usePlayMode((s) => s.setSpeed);
  const setUseActiveCamera = usePlayMode((s) => s.setUseActiveCamera);
  const { frame, fps } = useClock();
  const [muted, setMuted] = useState(() => audioEngine.isMasterMuted());

  useEffect(() => {
    setMuted(audioEngine.isMasterMuted());
  }, [playStatus]);

  const activeSceneName = useMemo(() => {
    if (!project) return 'Cena Principal';
    const sc = project.scenes?.find((s) => s.id === project.activeSceneId);
    return sc?.name ?? project.name;
  }, [project]);

  const hasCamera = useMemo(
    () => Boolean(project && resolveValidPlayCamera(project, project.activeCameraId)),
    [project],
  );
  const engineMode = resolveEngineMode(project);
  const isPlaying = playStatus === 'playing';

  const elapsedSec = Math.max(0, frame / Math.max(1, fps));
  const mins = Math.floor(elapsedSec / 60);
  const secs = Math.floor(elapsedSec % 60);
  const timeLabel = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const cycleSpeed = () => {
    const idx = SPEED_STEPS.findIndex((v) => Math.abs(v - speed) < 0.05);
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    setSpeed(next);
  };

  const toggleMute = () => {
    const next = !muted;
    audioEngine.setMasterMuted(next);
    setMuted(next);
  };

  return (
    <div
      className={`play-runner-chrome${compact ? ' is-compact' : ''}`}
      role="toolbar"
      aria-label="Janela de execução do jogo"
    >
      <div className="play-runner-identity">
        <span className={`play-runner-state-mark${isPlaying ? ' is-live' : ' is-paused'}`} aria-hidden="true">
          <PrismIcons.Play size={9} />
        </span>
        <span className="play-runner-title" title={`${project?.name ?? ''} · ${activeSceneName}`}>
          {activeSceneName}
        </span>
        <span className="play-runner-divider" aria-hidden="true" />
        <span className="play-runner-telemetry mono">
          {liveFps > 0 ? `${liveFps} FPS` : `${engineMode.toUpperCase()}`}
          <span className="play-runner-dot" aria-hidden="true">·</span>
          {isPlaying ? timeLabel : 'Pausado'}
        </span>
      </div>

      <div className="play-runner-transport" role="group" aria-label="Controles de execução">
        <button
          type="button"
          className={`play-runner-btn${isPlaying ? ' is-active' : ''}`}
          title={showKbd ? (isPlaying ? 'Pausar jogo (Espaço)' : 'Retomar jogo (Espaço)') : (isPlaying ? 'Pausar jogo' : 'Retomar jogo')}
          aria-pressed={!isPlaying}
          onClick={togglePlayPause}
        >
          {isPlaying ? <PrismIcons.Pause size={12} /> : <PrismIcons.Play size={12} />}
          {!compact && <span>{isPlaying ? 'Pausar' : 'Retomar'}</span>}
        </button>

        <button
          type="button"
          className="play-runner-btn"
          title="Reiniciar jogo do início"
          onClick={restart}
        >
          <PrismIcons.Refresh size={12} />
          {!compact && <span>Reiniciar</span>}
        </button>

        <button
          type="button"
          className="play-runner-btn is-stop"
          title={showKbd ? 'Encerrar execução e voltar ao editor (Esc)' : 'Encerrar execução e voltar ao editor'}
          onClick={stop}
        >
          <PrismIcons.Stop size={11} />
          <span>Parar</span>
        </button>

        <button
          type="button"
          className="play-runner-btn play-runner-speed mono"
          title="Velocidade da simulação e tempo"
          onClick={cycleSpeed}
        >
          {speed}×
        </button>
      </div>

      <div className="play-runner-utils">
        {hasCamera && engineMode !== '2d' && (
          <button
            type="button"
            className={`play-runner-icon-btn${useActiveCamera ? ' is-active' : ''}`}
            title={useActiveCamera ? `Usando câmera do jogo (${showMouse ? 'clique' : 'toque'} para câmera livre)` : `Câmera livre (${showMouse ? 'clique' : 'toque'} para usar câmera da cena)`}
            aria-pressed={useActiveCamera}
            onClick={() => setUseActiveCamera(!useActiveCamera)}
          >
            <PrismIcons.Camera size={12} />
            {!compact && <span>{useActiveCamera ? 'Câmera' : 'Livre'}</span>}
          </button>
        )}

        <button
          type="button"
          className={`play-runner-icon-btn mono${aspect !== 'free' ? ' is-active' : ''}`}
          title="Proporção da tela do jogo (Livre / 16:9 / 9:16)"
          onClick={onCycleAspect}
        >
          <PrismIcons.Display size={12} />
          <span>{aspect === 'free' ? 'Livre' : aspect}</span>
        </button>

        <button
          type="button"
          className={`play-runner-icon-btn${muted ? ' is-muted' : ''}`}
          title={muted ? 'Ativar áudio do jogo' : 'Silenciar áudio do jogo'}
          aria-pressed={muted}
          onClick={toggleMute}
        >
          {muted ? <PrismIcons.VolumeXmark size={12} /> : <PrismIcons.Volume size={12} />}
        </button>

        <button
          type="button"
          className="play-runner-icon-btn"
          title={windowMode === 'maximized' ? 'Restaurar janela isolada' : 'Maximizar tela do jogo'}
          aria-pressed={windowMode === 'maximized'}
          onClick={onToggleWindowMode}
        >
          {windowMode === 'maximized' ? <PrismIcons.Minimize size={12} /> : <PrismIcons.Maximize size={12} />}
        </button>

        <button
          type="button"
          className="play-runner-close"
          title={showKbd ? 'Fechar execução (Esc)' : 'Fechar execução'}
          aria-label="Fechar execução"
          onClick={stop}
        >
          <PrismIcons.Xmark size={13} />
        </button>
      </div>
    </div>
  );
}
