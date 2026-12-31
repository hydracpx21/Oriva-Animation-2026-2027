import { useCallback, useEffect, useRef, useState } from 'react';
import { ProjectManager } from './components/ProjectManager';
import { Studio } from './components/studio/Studio';
import { MobileStudio } from './components/studio/MobileStudio';
import { CinematicIntro } from './components/cinematic/CinematicIntro';
import { ClosedScreen } from './components/cinematic/ClosedScreen';
import { LoginScreen } from './components/auth/LoginScreen';
import {
  TransitionLayer, type TransitionMode, type TransitionStage,
} from './components/cinematic/TransitionLayer';
import { runTransitionTasks } from './components/cinematic/bootTasks';
import { useStudio } from './store/studioStore';
import { useAuthStore } from './store/authStore';
import { detectUiMode, useIsMobileDevice, type UiMode } from './lib/uiMode';
import { cinematicAudio } from './audio/cinematicAudio';
import { ToastHost } from './components/ui/controls';
import { ImportProgressOverlay } from './components/ui/ImportProgressOverlay';
import { UpdateModal } from './components/updater/UpdateModal';
import { AboutLegalModal } from './components/studio/AboutLegalModal';
import { initAutoUpdateCheck } from './updater/updateService';
import { initAutoFullscreen } from './lib/fullscreen';
import type { Project } from './types';

type Phase = 'intro' | 'login' | 'ready';

interface TransitionState {
  key: number;
  mode: TransitionMode;
  stage: TransitionStage;
}

const COVER_MS = 500;
const HOLD_MS = 8000;
const REVEAL_MS = 500;
const TRANSITION_MIN_MS = 9000;

export default function App() {
  const project = useStudio((s) => s.project);
  useIsMobileDevice();
  const [phase, setPhase] = useState<Phase>('intro');
  const [mode, setMode] = useState<UiMode>(detectUiMode);
  const [transition, setTransition] = useState<TransitionState | null>(null);
  const [closed, setClosed] = useState(false);
  const timers = useRef<number[]>([]);
  const busy = useRef(false);
  const activeTransRef = useRef<{
    key: number;
    mode: TransitionMode;
    swap: () => void;
    swapped: boolean;
    revealed: boolean;
    controller: AbortController;
  } | null>(null);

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

  useEffect(() => {
    initAutoUpdateCheck();
    const cleanupFullscreen = initAutoFullscreen();
    return () => {
      cleanupFullscreen();
      timers.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const schedule = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const clearTimers = () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  };

  const runTransition = useCallback((transitionMode: TransitionMode, swap: () => void) => {
    if (busy.current) return;
    busy.current = true;
    clearTimers();
    const key = Date.now();
    const startedAt = performance.now();
    const controller = new AbortController();
    const ctx = { key, mode: transitionMode, swap, swapped: false, revealed: false, controller };
    activeTransRef.current = ctx;
    const tasksDone = runTransitionTasks(transitionMode, controller.signal);
    setTransition({ key, mode: transitionMode, stage: 'cover' });
    schedule(() => {
      if (activeTransRef.current !== ctx) return;
      if (!ctx.swapped) {
        ctx.swapped = true;
        swap();
      }
      void tasksDone.finally(() => {
        if (activeTransRef.current !== ctx || ctx.revealed) return;
        const elapsed = performance.now() - startedAt;
        const remainingHold = Math.max(0, (TRANSITION_MIN_MS - REVEAL_MS) - elapsed);
        schedule(() => {
          if (activeTransRef.current !== ctx || ctx.revealed) return;
          ctx.revealed = true;
          setTransition({ key, mode: transitionMode, stage: 'reveal' });
          schedule(() => {
            if (activeTransRef.current !== ctx) return;
            activeTransRef.current = null;
            setTransition(null);
            busy.current = false;
          }, REVEAL_MS);
        }, remainingHold);
      });
    }, COVER_MS);
  }, []);

  const skipTransition = useCallback(() => {
    const ctx = activeTransRef.current;
    if (!ctx || ctx.revealed || ctx.mode === 'shutdown') return;
    clearTimers();
    ctx.controller.abort();
    if (!ctx.swapped) {
      ctx.swapped = true;
      ctx.swap();
    }
    ctx.revealed = true;
    cinematicAudio.play('click');
    setTransition({ key: ctx.key, mode: ctx.mode, stage: 'reveal' });
    schedule(() => {
      if (activeTransRef.current !== ctx) return;
      activeTransRef.current = null;
      setTransition(null);
      busy.current = false;
    }, 260);
  }, []);

  useEffect(() => {
    if (!transition || transition.stage !== 'cover' || transition.mode === 'shutdown') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        skipTransition();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [transition, skipTransition]);

  const completeIntro = useCallback(() => {
    const user = useAuthStore.getState().user;
    setPhase(user ? 'ready' : 'login');
  }, []);

  const handleLoginSuccess = useCallback(() => {
    if (busy.current) {
      setPhase('ready');
      return;
    }
    runTransition('open', () => {
      setPhase('ready');
    });
  }, [runTransition]);

  const handleLogout = useCallback(() => {
    if (busy.current) return;
    cinematicAudio.play('projectClose');
    runTransition('logout', () => {
      useStudio.getState().closeProject();
      setPhase('login');
    });
  }, [runTransition]);

  const openProjectWithTransition = useCallback((next: Project, _rect?: DOMRect | null) => {
    if (busy.current) return;
    cinematicAudio.play('projectOpen');
    runTransition('open', () => {
      useStudio.getState().openProject(next);
    });
  }, [runTransition]);

  const exitStudio = useCallback(() => {
    if (busy.current) return;
    cinematicAudio.play('projectClose');
    runTransition('close', () => {
      useStudio.getState().closeProject();
    });
  }, [runTransition]);

  const closeApp = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    cinematicAudio.play('shutdown');
    const key = Date.now();
    setTransition({ key, mode: 'shutdown', stage: 'cover' });
    schedule(() => {
      try { void document.exitFullscreen?.(); } catch { /* ignore */ }
      try { window.close(); } catch { /* browser may block programmatic close */ }
    }, HOLD_MS);
    schedule(() => {
      setTransition(null);
      setClosed(true);
      busy.current = false;
    }, TRANSITION_MIN_MS);
  }, []);

  const reopen = () => {
    cinematicAudio.play('click');
    setClosed(false);
    setPhase(useAuthStore.getState().user ? 'ready' : 'login');
  };

  if (closed) {
    return (
      <>
        <ClosedScreen onReopen={reopen} />
        <UpdateModal />
      </>
    );
  }

  return (
    <>
      {phase === 'intro' && (
        <CinematicIntro mode="boot" onComplete={completeIntro} />
      )}

      {phase === 'login' && (
        <LoginScreen onSuccess={handleLoginSuccess} />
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
            onLogout={handleLogout}
          />
        )
      )}

      {transition && (
        <TransitionLayer
          key={transition.key}
          mode={transition.mode}
          stage={transition.stage}
          onSkip={skipTransition}
        />
      )}

      <ToastHost />
      <ImportProgressOverlay />
      <UpdateModal />
      <AboutLegalModal />
    </>
  );
}
