import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useAuthStore } from '../../store/authStore';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { Capacitor } from '@capacitor/core';
import { tryLockLandscapeOrientation } from '../../hooks/useFullscreenEditor';
import { isMobileDevice } from '../../lib/uiMode';
import { PRISM_LOGO_SRC } from '../ui/Brand';
import { WHATS_NEW_ITEMS } from '../../data/whatsNew';

interface LoginScreenProps {
  onSuccess: () => void;
}

type AuthView = 'login' | 'register' | 'forgot';
type ForgotStep = 'request' | 'confirm';

const PRISM_MECH_SCENE_SRC = '/assets/aistudio/download_d6c65846.jpeg';
const REMEMBER_EMAIL_KEY = 'prism.auth.rememberEmail';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const FEATURED_NEWS = WHATS_NEW_ITEMS.slice(0, 3);

function readRememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBER_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [view, setView] = useState<AuthView>('login');
  const [forgotStep, setForgotStep] = useState<ForgotStep>('request');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(() => readRememberedEmail());
  const [rememberMe, setRememberMe] = useState(() => Boolean(readRememberedEmail()));
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [codeDelivery, setCodeDelivery] = useState<'email' | 'device' | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const [mechBroken, setMechBroken] = useState(false);
  const isNativeApp = Capacitor.isNativePlatform();
  const [forceRotatedHorizontal, setForceRotatedHorizontal] = useState(() => (
    typeof window !== 'undefined' && isNativeApp && isMobileDevice() && window.innerHeight > window.innerWidth
  ));

  const emailRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isNativeApp) {
      setForceRotatedHorizontal(false);
      return;
    }
    tryLockLandscapeOrientation();
    const syncOrientation = () => {
      if (typeof window === 'undefined') return;
      const activeTag = document.activeElement?.tagName;
      const editingInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA';
      const screenPortrait = typeof screen !== 'undefined' && screen.width > 0 && screen.height > 0
        ? screen.height > screen.width
        : window.innerHeight > window.innerWidth;
      if (editingInput && !screenPortrait) return;
      setForceRotatedHorizontal(isMobileDevice() && (screenPortrait || window.innerHeight > window.innerWidth));
    };
    const onGesture = () => {
      tryLockLandscapeOrientation();
    };
    syncOrientation();
    window.addEventListener('resize', syncOrientation);
    window.addEventListener('orientationchange', syncOrientation);
    window.addEventListener('pointerdown', onGesture, { passive: true });
    return () => {
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
      window.removeEventListener('pointerdown', onGesture);
    };
  }, [isNativeApp]);

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const requestPasswordReset = useAuthStore((s) => s.requestPasswordReset);
  const resetPassword = useAuthStore((s) => s.resetPassword);
  const loading = useAuthStore((s) => s.loading);
  const serverError = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);

  const activeError = localError ?? serverError;

  const switchView = (next: AuthView, keepSuccess = false) => {
    if (loading) return;
    setView(next);
    if (next === 'forgot') {
      setForgotStep('request');
      setResetCode('');
      setNewPassword('');
      setConfirmPassword('');
      setGeneratedCode(null);
      setCodeDelivery(null);
      setCodeCopied(false);
    }
    setLocalError(null);
    if (!keepSuccess) setSuccessMsg(null);
    clearError();
  };

  const handleLoginOrRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLocalError(null);
    setSuccessMsg(null);
    clearError();

    const trimmedEmail = email.trim().toLowerCase();
    if (view === 'register' && name.trim().length < 2) {
      setLocalError('Informe seu nome completo (mínimo de 2 caracteres).');
      nameRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!trimmedEmail || !EMAIL_RE.test(trimmedEmail)) {
      setLocalError('Informe um endereço de e-mail válido.');
      emailRef.current?.focus({ preventScroll: true });
      return;
    }
    if (password.length < (view === 'register' ? 6 : 1)) {
      setLocalError(
        view === 'register'
          ? 'A senha deve ter pelo menos 6 caracteres.'
          : 'Digite sua senha para continuar.',
      );
      return;
    }

    cinematicAudio.prime();
    const ok = view === 'login'
      ? await login(trimmedEmail, password)
      : await register(name.trim(), trimmedEmail, password);

    if (ok) {
      try {
        if (rememberMe) {
          localStorage.setItem(REMEMBER_EMAIL_KEY, trimmedEmail);
        } else {
          localStorage.removeItem(REMEMBER_EMAIL_KEY);
        }
      } catch {
        // ignore storage errors
      }
      cinematicAudio.play('success');
      onSuccess();
    } else {
      cinematicAudio.play('click');
    }
  };

  const handleForgotRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLocalError(null);
    setSuccessMsg(null);
    clearError();

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !EMAIL_RE.test(trimmedEmail)) {
      setLocalError('Informe o e-mail cadastrado na sua conta.');
      emailRef.current?.focus({ preventScroll: true });
      return;
    }

    cinematicAudio.prime();
    const res = await requestPasswordReset(trimmedEmail);
    if (res.ok) {
      cinematicAudio.play('click');
      setGeneratedCode(res.verificationCode ?? null);
      setCodeDelivery(res.delivery ?? 'device');
      setResetCode('');
      setCodeCopied(false);
      setForgotStep('confirm');
      setSuccessMsg(
        res.delivery === 'email'
          ? 'Código de verificação enviado para o seu e-mail.'
          : `Código válido por ${res.expiresInMinutes ?? 15} minutos.`,
      );
      requestAnimationFrame(() => codeRef.current?.focus({ preventScroll: true }));
    } else {
      cinematicAudio.play('click');
    }
  };

  const handleForgotConfirm = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLocalError(null);
    setSuccessMsg(null);
    clearError();

    const trimmedEmail = email.trim().toLowerCase();
    const cleanCode = resetCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setLocalError('Digite o código de verificação de 6 dígitos.');
      codeRef.current?.focus({ preventScroll: true });
      return;
    }
    if (newPassword.length < 6) {
      setLocalError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalError('As senhas digitadas não coincidem.');
      return;
    }

    cinematicAudio.prime();
    const ok = await resetPassword(trimmedEmail, cleanCode, newPassword);
    if (ok) {
      cinematicAudio.play('success');
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setResetCode('');
      setGeneratedCode(null);
      setCodeDelivery(null);
      setSuccessMsg('Senha redefinida com sucesso. Entre com sua nova senha.');
      switchView('login', true);
    } else {
      cinematicAudio.play('click');
    }
  };

  const handleCopyCode = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 1800);
    } catch {
      setResetCode(generatedCode);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 1800);
    }
  };

  const statusTone = activeError
    ? 'error'
    : successMsg
      ? 'success'
      : capsLockOn
        ? 'warn'
        : loading
          ? 'busy'
          : 'idle';

  const statusText = activeError
    ? activeError
    : successMsg
      ? successMsg
      : capsLockOn
        ? 'Tecla Caps Lock ativada.'
        : loading
          ? (
              view === 'login'
                ? 'Validando credenciais...'
                : view === 'register'
                  ? 'Criando sua conta...'
                  : forgotStep === 'request'
                    ? 'Gerando código de verificação...'
                    : 'Atualizando senha...'
            )
          : '';

  const renderBrandLockup = (variant: 'form' | 'showcase') => (
    <div className={`pm-brand-lockup is-${variant}`} aria-label="PRISM ENGINE">
      {!logoBroken ? (
        <span className="pm-brand-mark-wrap" aria-hidden="true">
          <img
            src={PRISM_LOGO_SRC}
            alt="Logo PRISM ENGINE"
            className="pm-brand-mark"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setLogoBroken(true)}
          />
        </span>
      ) : (
        <span className="pm-brand-mark-fallback" aria-hidden="true">P</span>
      )}
      <div className="pm-brand-wordmark">
        <span className="pm-brand-name">PRISM</span>
        <span className="pm-brand-sub">
          <span className="pm-brand-rule" aria-hidden="true" />
          <span>ENGINE</span>
          <span className="pm-brand-rule" aria-hidden="true" />
        </span>
      </div>
    </div>
  );

  return (
    <main
      className={`pm-login${forceRotatedHorizontal ? ' is-portrait-horizontal' : ''}`}
      aria-label="Acesso à PRISM ENGINE"
    >
      <div className="pm-login-stage">
        <div className="pm-login-shell">
          {/* Left column: clean PRISM ENGINE authentication form */}
          <section className="pm-login-workspace">
            <div className="pm-login-panel">
              <div className="pm-login-brand-slot">
                {renderBrandLockup('form')}
              </div>

              {view === 'forgot' ? (
                <div className="pm-view-body" key={`forgot-${forgotStep}`}>
                  <button
                    type="button"
                    className="pm-back-link"
                    onClick={() => (forgotStep === 'confirm' ? setForgotStep('request') : switchView('login'))}
                    disabled={loading}
                  >
                    <PrismIcons.ArrowLeft size={14} />
                    <span>{forgotStep === 'confirm' ? 'Alterar e-mail' : 'Voltar para o login'}</span>
                  </button>

                  <header className="pm-panel-head">
                    <h1>{forgotStep === 'request' ? 'Recuperar senha' : 'Definir nova senha'}</h1>
                    <p>
                      {forgotStep === 'request'
                        ? 'Informe o e-mail da sua conta para gerar um código de verificação.'
                        : 'Digite o código de 6 dígitos e cadastre sua nova senha.'}
                    </p>
                  </header>

                  {forgotStep === 'request' ? (
                    <form className="pm-form" onSubmit={handleForgotRequest} noValidate>
                      <label className="pm-field">
                        <span className="pm-field-label">E-mail</span>
                        <div className="pm-input-wrap has-leading">
                          <PrismIcons.Envelope size={15} className="pm-input-ico" aria-hidden="true" />
                          <input
                            ref={emailRef}
                            type="email"
                            name="email"
                            autoComplete="email"
                            placeholder="nome@estudio.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            disabled={loading}
                            aria-invalid={Boolean(activeError)}
                          />
                        </div>
                      </label>

                      {statusText ? (
                        <div
                          className={`pm-feedback is-${statusTone}`}
                          role={activeError ? 'alert' : 'status'}
                          aria-live="polite"
                        >
                          {statusTone === 'success' ? (
                            <PrismIcons.Check size={14} className="pm-feedback-icon" />
                          ) : (
                            <PrismIcons.CircleExclamation size={14} className="pm-feedback-icon" />
                          )}
                          <span className="pm-feedback-text">{statusText}</span>
                        </div>
                      ) : null}

                      <button type="submit" className="pm-submit" disabled={loading}>
                        {loading ? <PrismIcons.Refresh size={16} className="pm-spin" /> : null}
                        <span className="pm-submit-label">
                          {loading ? 'Gerando código...' : 'Continuar'}
                        </span>
                      </button>
                    </form>
                  ) : (
                    <form className="pm-form" onSubmit={handleForgotConfirm} noValidate>
                      {codeDelivery === 'device' && generatedCode ? (
                        <div className="pm-code-notice">
                          <div className="pm-code-notice-meta">
                            <span>Código gerado neste dispositivo</span>
                            <strong className="pm-tabular">{generatedCode}</strong>
                          </div>
                          <button
                            type="button"
                            className="pm-copy-btn"
                            onClick={handleCopyCode}
                            aria-label="Copiar código de verificação"
                          >
                            {codeCopied ? <PrismIcons.Check size={14} /> : <PrismIcons.Copy size={14} />}
                            <span>{codeCopied ? 'Copiado' : 'Copiar'}</span>
                          </button>
                        </div>
                      ) : null}

                      <label className="pm-field">
                        <span className="pm-field-label">Código de verificação</span>
                        <div className="pm-input-wrap has-leading">
                          <PrismIcons.Key size={15} className="pm-input-ico" aria-hidden="true" />
                          <input
                            ref={codeRef}
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            name="code"
                            autoComplete="one-time-code"
                            className="pm-tabular pm-code-input"
                            placeholder="000000"
                            value={resetCode}
                            onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            disabled={loading}
                          />
                        </div>
                      </label>

                      <div className="pm-field">
                        <label htmlFor="pm-new-password" className="pm-field-label">Nova senha</label>
                        <div className="pm-input-wrap has-leading has-trailing">
                          <PrismIcons.Lock size={15} className="pm-input-ico" aria-hidden="true" />
                          <input
                            id="pm-new-password"
                            type={showNewPassword ? 'text' : 'password'}
                            name="new-password"
                            autoComplete="new-password"
                            placeholder="Mínimo de 6 caracteres"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            onKeyUp={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                            onBlur={() => setCapsLockOn(false)}
                            disabled={loading}
                          />
                          <button
                            type="button"
                            className="pm-eye"
                            onClick={() => setShowNewPassword((v) => !v)}
                            aria-label={showNewPassword ? 'Ocultar nova senha' : 'Mostrar nova senha'}
                          >
                            {showNewPassword ? <PrismIcons.EyeSlash size={16} /> : <PrismIcons.Eye size={16} />}
                          </button>
                        </div>
                      </div>

                      <label className="pm-field">
                        <span className="pm-field-label">Confirmar nova senha</span>
                        <div className="pm-input-wrap has-leading">
                          <PrismIcons.Lock size={15} className="pm-input-ico" aria-hidden="true" />
                          <input
                            type={showNewPassword ? 'text' : 'password'}
                            name="confirm-password"
                            autoComplete="new-password"
                            placeholder="Repita a nova senha"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            disabled={loading}
                          />
                        </div>
                      </label>

                      {statusText ? (
                        <div
                          className={`pm-feedback is-${statusTone}`}
                          role={activeError ? 'alert' : 'status'}
                          aria-live="polite"
                        >
                          {statusTone === 'success' ? (
                            <PrismIcons.Check size={14} className="pm-feedback-icon" />
                          ) : (
                            <PrismIcons.CircleExclamation size={14} className="pm-feedback-icon" />
                          )}
                          <span className="pm-feedback-text">{statusText}</span>
                        </div>
                      ) : null}

                      <button type="submit" className="pm-submit" disabled={loading}>
                        {loading ? <PrismIcons.Refresh size={16} className="pm-spin" /> : null}
                        <span className="pm-submit-label">
                          {loading ? 'Redefinindo...' : 'Redefinir senha'}
                        </span>
                      </button>

                      <div className="pm-secondary-row">
                        <button
                          type="button"
                          className="pm-text-link"
                          onClick={handleForgotRequest}
                          disabled={loading}
                        >
                          Gerar novo código
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ) : (
                <div className="pm-view-body" key={view}>
                  <header className="pm-panel-head">
                    <h1>{view === 'login' ? 'Entrar na sua conta' : 'Criar sua conta'}</h1>
                    <p>
                      {view === 'login'
                        ? 'Por favor, informe seus dados para continuar'
                        : 'Cadastre suas credenciais para começar a criar'}
                    </p>
                  </header>

                  <form className="pm-form" onSubmit={handleLoginOrRegister} noValidate>
                    {view === 'register' ? (
                      <label className="pm-field">
                        <span className="pm-field-label">Nome completo</span>
                        <div className="pm-input-wrap has-leading">
                          <PrismIcons.Person size={15} className="pm-input-ico" aria-hidden="true" />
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
                    ) : null}

                    <label className="pm-field">
                      <span className="pm-field-label">E-mail</span>
                      <div className="pm-input-wrap has-leading">
                        <PrismIcons.Envelope size={15} className="pm-input-ico" aria-hidden="true" />
                        <input
                          ref={emailRef}
                          type="email"
                          name="email"
                          autoComplete="email"
                          placeholder="nome@estudio.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          disabled={loading}
                        />
                      </div>
                    </label>

                    <div className="pm-field">
                      <label htmlFor="pm-password" className="pm-field-label">Senha</label>
                      <div className="pm-input-wrap has-leading has-trailing">
                        <PrismIcons.Lock size={15} className="pm-input-ico" aria-hidden="true" />
                        <input
                          id="pm-password"
                          type={showPassword ? 'text' : 'password'}
                          name="password"
                          autoComplete={view === 'login' ? 'current-password' : 'new-password'}
                          placeholder={view === 'register' ? 'Mínimo de 6 caracteres' : '••••••••••••'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          onKeyUp={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                          onBlur={() => setCapsLockOn(false)}
                          disabled={loading}
                        />
                        <button
                          type="button"
                          className="pm-eye"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        >
                          {showPassword ? <PrismIcons.EyeSlash size={16} /> : <PrismIcons.Eye size={16} />}
                        </button>
                      </div>
                    </div>

                    {view === 'login' ? (
                      <div className="pm-form-options">
                        <label className="pm-remember">
                          <input
                            type="checkbox"
                            checked={rememberMe}
                            onChange={(e) => setRememberMe(e.target.checked)}
                            disabled={loading}
                          />
                          <span>Lembrar e-mail</span>
                        </label>
                        <button
                          type="button"
                          className="pm-text-link is-accent"
                          onClick={() => switchView('forgot')}
                          disabled={loading}
                        >
                          Esqueceu a senha?
                        </button>
                      </div>
                    ) : null}

                    {statusText ? (
                      <div
                        className={`pm-feedback is-${statusTone}`}
                        role={activeError ? 'alert' : 'status'}
                        aria-live="polite"
                      >
                        {statusTone === 'success' ? (
                          <PrismIcons.Check size={14} className="pm-feedback-icon" />
                        ) : (
                          <PrismIcons.CircleExclamation size={14} className="pm-feedback-icon" />
                        )}
                        <span className="pm-feedback-text">{statusText}</span>
                      </div>
                    ) : null}

                    <button type="submit" className="pm-submit" disabled={loading}>
                      {loading ? <PrismIcons.Refresh size={16} className="pm-spin" /> : null}
                      <span className="pm-submit-label">
                        {loading
                          ? (view === 'login' ? 'Entrando...' : 'Criando conta...')
                          : (view === 'login' ? 'Entrar' : 'Criar conta')}
                      </span>
                    </button>
                  </form>

                  <div className="pm-divider-row" aria-hidden="true">
                    <span className="pm-divider-line" />
                    <span className="pm-divider-text">OU</span>
                    <span className="pm-divider-line" />
                  </div>

                  <button
                    type="button"
                    className="pm-alt-btn"
                    onClick={() => switchView(view === 'login' ? 'register' : 'login')}
                    disabled={loading}
                  >
                    <PrismIcons.Person size={15} aria-hidden="true" />
                    <span>{view === 'login' ? 'Criar uma conta' : 'Entrar com conta existente'}</span>
                  </button>
                </div>
              )}

              <p className="pm-login-footnote">
                Sincronização segura dos seus projetos pela sua conta PRISM ENGINE.
              </p>
            </div>
          </section>

          {/* Right column: branded PRISM ENGINE obsidian-teal showcase with logo, welcome & news */}
          <section className="pm-login-showcase" aria-label="Boas-vindas e novidades da PRISM ENGINE">
            <div className="pm-showcase-arcs" aria-hidden="true" />
            <div className="pm-login-grid" aria-hidden="true" />
            {!mechBroken ? (
              <img
                src={PRISM_MECH_SCENE_SRC}
                alt=""
                aria-hidden="true"
                className="pm-showcase-bg-art"
                referrerPolicy="no-referrer"
                draggable={false}
                onError={() => setMechBroken(true)}
              />
            ) : null}
            <div className="pm-showcase-scrim" aria-hidden="true" />

            <div className="pm-showcase-content">
              <div className="pm-showcase-top">
                {renderBrandLockup('showcase')}
                <h2 className="pm-showcase-title">Bem-vindo à PRISM ENGINE</h2>
                <p className="pm-showcase-desc">
                  Crie jogos 2D e 3D completos com renderização em tempo real, física, animação, áudio espacial e multiplayer na nuvem.
                </p>
              </div>

              <div className="pm-showcase-news-wrap">
                <div className="pm-showcase-news-card">
                  <div className="pm-showcase-news-head">
                    <PrismIcons.ScrollText size={14} aria-hidden="true" />
                    <span>Novidades da Engine</span>
                  </div>
                  <ul className="pm-showcase-news-list">
                    {FEATURED_NEWS.map((item) => (
                      <li key={item.id} className="pm-showcase-news-item">
                        <div className="pm-showcase-news-meta">
                          <span>{item.tag}</span>
                          <span aria-hidden="true">·</span>
                          <strong>{item.title}</strong>
                        </div>
                        <p>{item.description}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
