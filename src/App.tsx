import { useCallback, useEffect, useRef, useState } from 'react';
import { ProjectManager } from './components/ProjectManager';
import { Studio } from './components/studio/Studio';
import { MobileStudio } from './components/studio/MobileStudio';
import { LoginScreen } from './components/auth/LoginScreen';
import { CinematicIntro } from './components/cinematic/CinematicIntro';
import { ClosedScreen } from './components/cinematic/ClosedScreen';
import {
  TransitionLayer, type TransitionMode, type TransitionStage,
} from './components/cinematic/TransitionLayer';
import { useStudio } from './store/studioStore';
import { useAuth } from './store/authStore';
import { detectUiMode, type UiMode } from './lib/uiMode';
import { cinematicAudio } from './audio/cinematicAudio';
import { ToastHost } from './components/ui/controls';
import type { Project } from './types';

type Phase = 'intro' | 'auth' | 'reveal' | 'ready';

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
  const account = useAuth((s) => s.account);
  const authStatus = useAuth((s) => s.status);
  const boot = useAuth((s) => s.boot);
  const [phase, setPhase] = useState<Phase>('intro');
  const [mode, setMode] = useState<UiMode>(detectUiMode);
  const [transition, setTransition] = useState<TransitionState | null>(null);
  const [closed, setClosed] = useState(false);
  const timers = useRef<number[]>([]);
  const busy = useRef(false);

  useEffect(() => { void boot(); }, [boot]);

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
    if (useAuth.getState().status !== 'ready') {
      window.setTimeout(completeIntro, 120);
      return;
    }
    setPhase(useAuth.getState().account ? 'reveal' : 'auth');
  }, []);

  const authenticated = useCallback(() => {
    setPhase('reveal');
  }, []);

  const revealDone = useCallback(() => {
    setPhase('ready');
  }, []);

  const openProjectWithTransition = useCallback((next: Project, rect?: DOMRect | null) => {
    if (busy.current) return;
    busy.current = true;
    cinematicAudio.play('projectOpen');
    setTransition({
      key: Date.now(), mode: 'open', stage: 'cover', rect: rect ?? null,
      label: `Abrindo “${next.name}”`, sublabel: 'Preparando viewport, cena e timeline',
    });
    schedule(() => {
      useStudio.getState().openProject(next);
      setTransition((current) => current ? { ...current, stage: 'reveal' } : current);
    }, 540);
    schedule(() => {
      setTransition(null);
      busy.current = false;
    }, 1030);
  }, []);

  const exitStudio = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    cinematicAudio.play('projectClose');
    setTransition({
      key: Date.now(), mode: 'close', stage: 'cover', rect: null,
      label: 'Voltando aos projetos', sublabel: 'Sincronizando cena e timeline',
    });
    schedule(() => {
      useStudio.getState().closeProject();
      setTransition((current) => current ? { ...current, stage: 'reveal' } : current);
    }, 520);
    schedule(() => {
      setTransition(null);
      busy.current = false;
    }, 1060);
  }, []);

  const logout = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    cinematicAudio.play('logout');
    setTransition({
      key: Date.now(), mode: 'logout', stage: 'cover', rect: null,
      label: 'Encerrando sessão', sublabel: 'Protegendo seus projetos locais',
    });
    schedule(() => {
      useAuth.getState().signOut();
      setPhase('auth');
      setTransition((current) => current ? { ...current, stage: 'reveal' } : current);
    }, 520);
    schedule(() => {
      setTransition(null);
      busy.current = false;
    }, 1080);
  }, []);

  const closeApp = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    cinematicAudio.play('shutdown');
    setTransition({
      key: Date.now(), mode: 'shutdown', stage: 'cover', rect: null,
      label: 'Fechando o estúdio', sublabel: 'Salvando sua sessão local',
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
    setPhase(useAuth.getState().account ? 'ready' : 'auth');
  };

  if (closed) return <ClosedScreen onReopen={reopen} />;

  return (
    <>
      {phase === 'intro' && (
        <CinematicIntro mode="boot" onComplete={completeIntro} />
      )}

      {phase === 'auth' && <LoginScreen onAuthenticated={authenticated} />}

      {(phase === 'reveal' || phase === 'ready') && account && (
        project ? (
          mode === 'mobile'
            ? <MobileStudio onExit={exitStudio} />
            : <Studio onExit={exitStudio} />
        ) : (
          <ProjectManager
            onOpenProject={openProjectWithTransition}
            onLogout={logout}
            onCloseApp={closeApp}
          />
        )
      )}

      {phase === 'reveal' && account && (
        <CinematicIntro mode="reveal" onComplete={revealDone} />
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

      {authStatus === 'booting' && phase === 'intro' && (
        <div className="boot-a11y-hint" aria-live="polite">Preparando autenticação local…</div>
      )}

      <ToastHost />
    </>
  );
}
