import { useRef, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { Brand } from '../ui/Brand';
import { cinematicAudio } from '../../audio/cinematicAudio';

interface LoginScreenProps {
  onSuccess: () => void;
}

type AuthMode = 'login' | 'register';

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const loading = useAuthStore((s) => s.loading);
  const serverError = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);

  const activeError = localError ?? serverError;

  const switchMode = (next: AuthMode) => {
    if (loading || next === mode) return;
    setMode(next);
    setLocalError(null);
    clearError();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLocalError(null);
    clearError();

    const trimmedEmail = email.trim().toLowerCase();
    if (mode === 'register' && name.trim().length < 2) {
      setLocalError('Informe seu nome (mínimo 2 caracteres).');
      nameRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setLocalError('Informe um endereço de e-mail válido.');
      emailRef.current?.focus({ preventScroll: true });
      return;
    }
    if (password.length < (mode === 'register' ? 6 : 1)) {
      setLocalError(
        mode === 'register'
          ? 'A senha deve ter pelo menos 6 caracteres.'
          : 'Digite sua senha para continuar.',
      );
      return;
    }

    cinematicAudio.prime();
    const ok = mode === 'login'
      ? await login(trimmedEmail, password)
      : await register(name.trim(), trimmedEmail, password);

    if (ok) {
      cinematicAudio.play('success');
      onSuccess();
    } else {
      cinematicAudio.play('click');
    }
  };

  const statusTone = activeError ? 'error' : capsLockOn ? 'warn' : loading ? 'busy' : 'idle';
  const statusText = activeError
    ? activeError
    : capsLockOn
      ? 'Caps Lock está ativado.'
      : loading
        ? (mode === 'login' ? 'Validando credenciais...' : 'Criando perfil local...')
        : '';

  return (
    <main className="ov-login" aria-label="Acesso à ORVIA ENGINE">
      <div className="ov-login-shell">
        {/* Left fixed architectural identity pane */}
        <section className="ov-login-visual" aria-hidden="true">
          <div className="ov-login-grid" />
          <div className="ov-login-glow" />

          <div className="ov-login-visual-top">
            <Brand />
            <span className="ov-login-version">2026</span>
          </div>

          <div className="ov-login-visual-mid">
            <div className="ov-login-logo-wrap">
              <img src="/assets/orvia-crest.png" alt="" draggable={false} />
            </div>
            <h1>Criação em tempo real com controle total.</h1>
            <p>
              Modelagem, animação, física, iluminação PBR, Skybox 360°, Visual Scripting e Luau integrados em uma única estação de trabalho.
            </p>
            <div className="ov-login-specs">
              <div className="ov-login-spec">
                <span>Core</span>
                <strong>Godot 4.8</strong>
              </div>
              <div className="ov-login-spec">
                <span>Scripts</span>
                <strong>Visual + Luau</strong>
              </div>
              <div className="ov-login-spec">
                <span>Render</span>
                <strong>WebGL PBR</strong>
              </div>
            </div>
          </div>

          <div className="ov-login-visual-foot">
            <span>DMC Studio LTD.</span>
            <span>ORVIA ENGINE</span>
          </div>
        </section>

        {/* Right strictly fixed-geometry authentication pane */}
        <section className="ov-login-pane">
          <div className="ov-login-card">
            <div className="ov-login-mobile-brand">
              <Brand />
            </div>

            <div className="ov-login-head">
              <h2>{mode === 'login' ? 'Entrar na sua conta' : 'Criar nova conta'}</h2>
              <p>
                {mode === 'login'
                  ? 'Acesse seus projetos e cenas locais com e-mail e senha.'
                  : 'Configure um perfil local para salvar e gerenciar projetos.'}
              </p>
            </div>

            <div className="ov-login-tabs" role="tablist" aria-label="Modo de acesso">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'active' : ''}
                onClick={() => switchMode('login')}
              >
                Entrar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={mode === 'register' ? 'active' : ''}
                onClick={() => switchMode('register')}
              >
                Criar conta
              </button>
            </div>

            <form className="ov-login-form" onSubmit={handleSubmit} noValidate>
              {/* Slot 1: E-mail (fixed position across both modes) */}
              <label className="ov-login-field">
                <span>E-mail</span>
                <div className="ov-login-input-wrap">
                  <Mail size={15} className="ov-login-icon" />
                  <input
                    ref={emailRef}
                    type="email"
                    name="email"
                    autoComplete="email"
                    placeholder="voce@estudio.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={loading}
                  />
                </div>
              </label>

              {/* Slot 2: Senha (fixed position across both modes) */}
              <label className="ov-login-field">
                <span>Senha</span>
                <div className="ov-login-input-wrap">
                  <Lock size={15} className="ov-login-icon" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    placeholder={mode === 'register' ? 'Mínimo de 6 caracteres' : 'Sua senha'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                    onBlur={() => setCapsLockOn(false)}
                    disabled={loading}
                  />
                  <button
                    type="button"
                    className="ov-login-eye"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </label>

              {/* Slot 3: Fixed-height slot — Name input in register mode, session security note in login mode */}
              <div className="ov-login-slot-fixed">
                {mode === 'register' ? (
                  <label className="ov-login-field">
                    <span>Nome</span>
                    <div className="ov-login-input-wrap">
                      <User size={15} className="ov-login-icon" />
                      <input
                        ref={nameRef}
                        type="text"
                        name="name"
                        autoComplete="name"
                        placeholder="Seu nome"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        disabled={loading}
                      />
                    </div>
                  </label>
                ) : (
                  <div className="ov-login-session-note" aria-hidden="true">
                    <ShieldCheck size={15} className="ov-login-note-icon" />
                    <span>Autenticação local protegida por hash PBKDF2-SHA256 neste dispositivo.</span>
                  </div>
                )}
              </div>

              {/* Permanently reserved feedback slot: zero vertical push on errors or status changes */}
              <div
                className={`ov-login-feedback is-${statusTone}`}
                role={activeError ? 'alert' : 'status'}
                aria-live="polite"
              >
                {statusText && (
                  <>
                    <AlertCircle size={14} className="ov-login-feedback-icon" />
                    <span className="ov-login-feedback-text">{statusText}</span>
                  </>
                )}
              </div>

              {/* Fixed-size submit button with fixed 16x16 icon container */}
              <button
                type="submit"
                className="ov-login-submit"
                disabled={loading}
              >
                <span className="ov-login-submit-label">
                  {loading
                    ? (mode === 'login' ? 'Entrando...' : 'Criando conta...')
                    : (mode === 'login' ? 'Entrar' : 'Criar conta')}
                </span>
                <span className="ov-login-submit-icon" aria-hidden="true">
                  {loading ? <Loader2 size={15} className="ov-login-spin" /> : <ArrowRight size={15} />}
                </span>
              </button>
            </form>

            <footer className="ov-login-footer">
              <span>DMC Studio LTD.</span>
              <span aria-hidden="true">·</span>
              <span>ORVIA ENGINE</span>
            </footer>
          </div>
        </section>
      </div>
    </main>
  );
}
