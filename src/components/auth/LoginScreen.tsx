import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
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

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const authMode = useAuthStore((s) => s.mode);
  const loading = useAuthStore((s) => s.loading);
  const serverError = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);

  const activeError = localError ?? serverError;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setLocalError(null);
    clearError();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearError();

    const trimmedEmail = email.trim().toLowerCase();
    if (mode === 'register' && name.trim().length < 2) {
      setLocalError('Informe seu nome (mínimo 2 caracteres).');
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setLocalError('Informe um endereço de e-mail válido.');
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

  return (
    <main className="ov-login" aria-label="Acesso à ORVIA ENGINE">
      <div className="ov-login-shell">
        {/* Left editorial identity pane */}
        <section className="ov-login-visual" aria-hidden="true">
          <div className="ov-login-grid" />
          <div className="ov-login-glow" />
          <div className="ov-login-visual-top">
            <Brand />
          </div>
          <div className="ov-login-visual-mid">
            <div className="ov-login-logo-wrap">
              <img src="/assets/orvia-crest.png" alt="" draggable={false} />
            </div>
            <h1>Ambiente criativo em tempo real.</h1>
            <p>
              Modelagem, animação, física, iluminação e Visual Scripting integrados em uma única engine de alto desempenho.
            </p>
          </div>
          <div className="ov-login-visual-foot">
            <span>ORVIA ENGINE</span>
          </div>
        </section>

        {/* Right email & password form pane */}
        <section className="ov-login-pane">
          <div className="ov-login-card">
            <div className="ov-login-mobile-brand">
              <Brand />
            </div>

            <div className="ov-login-head">
              <h2>{mode === 'login' ? 'Entrar na sua conta' : 'Criar nova conta'}</h2>
              <p>
                {mode === 'login'
                  ? 'Use seu e-mail e senha para acessar seus projetos.'
                  : 'Cadastre-se com seu e-mail e defina uma senha de acesso.'}
              </p>
              {authMode === 'local' && (
                <p className="ov-login-local-note">
                  {mode === 'login'
                    ? 'Conta deste dispositivo — funciona sem internet.'
                    : 'A conta é criada neste dispositivo e fica disponível offline.'}
                </p>
              )}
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
              {mode === 'register' && (
                <label className="ov-login-field">
                  <span>Nome</span>
                  <div className="ov-login-input-wrap">
                    <User size={15} className="ov-login-icon" />
                    <input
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
              )}

              <label className="ov-login-field">
                <span>E-mail</span>
                <div className="ov-login-input-wrap">
                  <Mail size={15} className="ov-login-icon" />
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    placeholder="voce@estudio.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={loading}
                    autoFocus={mode === 'login'}
                  />
                </div>
              </label>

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

              {activeError && (
                <div className="ov-login-error" role="alert">
                  {activeError}
                </div>
              )}

              <button
                type="submit"
                className="ov-login-submit"
                disabled={loading}
              >
                <span>
                  {loading
                    ? (mode === 'login' ? 'Entrando...' : 'Criando conta...')
                    : (mode === 'login' ? 'Entrar' : 'Criar conta')}
                </span>
                {!loading && <ArrowRight size={15} />}
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}
