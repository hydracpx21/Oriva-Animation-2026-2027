import { useCallback, useEffect, useRef, useState } from 'react';
import { ProjectManager } from './components/ProjectManager';
import { Studio } from './components/studio/Studio';
import { MobileStudio } from './components/studio/MobileStudio';
import { CinematicIntro } from './components/cinematic/CinematicIntro';
import { ClosedScreen } from './components/cinematic/ClosedScreen';
import { NetworkGuard } from './components/NetworkGuard';
import {
  TransitionLayer, type TransitionMode, type TransitionStage,
} from './components/cinematic/TransitionLayer';
import { useStudio } from './store/studioStore';
import { detectUiMode, type UiMode } from './lib/uiMode';
import { cinematicAudio } from './audio/cinematicAudio';
import { ToastHost } from './components/ui/controls';
import type { Project } from './types';

type Phase = 'intro' | 'ready';

interface TransitionState {
  key: number;
  mode: TransitionMode;
  stage: TransitionStage;
  rect: DOMRect | null;
  label: string;
  sublabel?: string;
}

export default function App() {
  const project = useStudio((s) => s.project);
  const [phase, setPhase] = useState<Phase>('intro');
  const [mode, setMode] = useState<UiMode>(detectUiMode);
  const [transition, setTransition] = useState<TransitionState | null>(null);
  const [closed, setClosed] = useState(false);
  const timers = useRef<number[]>([]);
  const busy = useRef(false);

  useEffect(() => {
    const coarse = window.matchMedia('(pointer: coarse)');
    const onChange = () => setMode(detectUiMode());
    coarse.addEventListener('change', onChange);
    window.addEventListener('resize', onChange);
    return () => {
      coarse.removeEventListener('change', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, []);

  useEffect(() => () => {
    timers.current.forEach((id) => window.clearTimeout(id));
  }, []);

  const schedule = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const completeIntro = useCallback(() => {
    setPhase('ready');
  }, []);

  const openProjectWithTransition = useCallback((next: Project, _rect?: DOMRect | null) => {
    if (busy.current) return;
    cinematicAudio.play('projectOpen');
    useStudio.getState().openProject(next);
  }, []);

  const exitStudio = useCallback(() => {
    if (busy.current) return;
    cinematicAudio.play('projectClose');
    useStudio.getState().closeProject();
  }, []);

  const closeApp = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    cinematicAudio.play('shutdown');
    setTransition({
      key: Date.now(), mode: 'shutdown', stage: 'cover', rect: null,
      label: 'Closing studio', sublabel: 'Preserving workspace',
    });
    schedule(() => {
      try { void document.exitFullscreen?.(); } catch { /* ignore */ }
      try { window.close(); } catch { /* browser may block programmatic close */ }
    }, 900);
    schedule(() => {
      setTransition(null);
      setClosed(true);
      busy.current = false;
    }, 1420);
  }, []);

  const reopen = () => {
    cinematicAudio.play('click');
    setClosed(false);
    setPhase('ready');
  };

  if (closed) {
    return (
      <>
        <ClosedScreen onReopen={reopen} />
        <NetworkGuard />
      </>
    );
  }

  return (
    <>
      {phase === 'intro' && (
        <CinematicIntro mode="boot" onComplete={completeIntro} />
      )}

      {phase === 'ready' && (
        project ? (
          mode === 'mobile'
            ? <MobileStudio onExit={exitStudio} />
            : <Studio onExit={exitStudio} />
        ) : (
          <ProjectManager
            onOpenProject={openProjectWithTransition}
            onCloseApp={closeApp}
          />
        )
      )}

      {transition && (
        <TransitionLayer
          key={transition.key}
          mode={transition.mode}
          stage={transition.stage}
          rect={transition.rect}
          label={transition.label}
          sublabel={transition.sublabel}
        />
      )}

      <ToastHost />
      <NetworkGuard />
    </>
  );
}
