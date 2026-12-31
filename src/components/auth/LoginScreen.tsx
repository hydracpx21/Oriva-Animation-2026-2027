import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useAuthStore } from '../../store/authStore';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { tryLockLandscapeOrientation } from '../../hooks/useFullscreenEditor';
import { isMobileDevice } from '../../lib/uiMode';

interface LoginScreenProps {
  onSuccess: () => void;
}

type AuthView = 'login' | 'register' | 'forgot';
type ForgotStep = 'request' | 'confirm';

const PRISM_LOGO_SRC = '/assets/aistudio/download_e48a30da.webp';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [view, setView] = useState<AuthView>('login');
  const [forgotStep, setForgotStep] = useState<ForgotStep>('request');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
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
  const [forceRotatedHorizontal, setForceRotatedHorizontal] = useState(() => (
    typeof window !== 'undefined' && isMobileDevice() && window.innerHeight > window.innerWidth
  ));

  const emailRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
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
  }, []);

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

  const renderBrandLogo = (className: string) => {
    if (logoBroken) {
      return (
        <div className={`${className} pm-logo-fallback`} aria-label="PRISM ENGINE">
          <span>PRISM</span>
          <small>ENGINE</small>
        </div>
      );
    }
    return (
      <img
        src={PRISM_LOGO_SRC}
        alt="PRISM ENGINE"
        className={className}
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setLogoBroken(true)}
      />
    );
  };

  return (
    <main
      className={`pm-login${forceRotatedHorizontal ? ' is-portrait-horizontal' : ''}`}
      aria-label="Acesso à Prism Engine"
    >
      <div className="pm-login-stage">
      <div className="pm-login-shell">
        {/* Left brand showcase — clean architectural game-engine identity */}
        <section className="pm-login-showcase" aria-hidden="true">
          <div className="pm-login-grid" />
          <div className="pm-login-vignette" />
          <div className="pm-login-crosshair" />

          <div className="pm-showcase-top">
            <span className="pm-showcase-eyebrow">Estação de desenvolvimento 2D e 3D</span>
          </div>

          <div className="pm-showcase-center">
            <div className="pm-showcase-logo-frame">
              {renderBrandLogo('pm-showcase-logo')}
            </div>

            <div className="pm-showcase-copy">
              <h1>Engenharia de jogos em tempo real.</h1>
              <p>
                Ambiente integrado para criação de cenas 3D, física, iluminação PBR,
                animação, shaders e programação de gameplay.
              </p>
            </div>

            <div className="pm-showcase-capabilities">
              <span>Renderização PBR</span>
              <span className="pm-dot">·</span>
              <span>Física integrada</span>
              <span className="pm-dot">·</span>
              <span>Visual Scripting e Luau</span>
            </div>
          </div>

          <div className="pm-showcase-foot">
            <span>Prism Engine</span>
            <span>Acesso por credenciais</span>
          </div>
        </section>

        {/* Right authentication workspace */}
        <section className="pm-login-workspace">
          <div className="pm-login-panel">
            <div className="pm-mobile-logo">
              {renderBrandLogo('pm-mobile-logo-img')}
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
                  <h2>{forgotStep === 'request' ? 'Recuperar senha' : 'Definir nova senha'}</h2>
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
                      <div className="pm-input-wrap">
                        <PrismIcons.Envelope size={16} className="pm-input-icon" />
                        <input
                          ref={emailRef}
                          type="email"
                          name="email"
                          autoComplete="email"
                          placeholder="voce@estudio.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          disabled={loading}
                          aria-invalid={Boolean(activeError)}
                        />
                      </div>
                    </label>

                    <div
                      className={`pm-feedback is-${statusTone}`}
                      role={activeError ? 'alert' : 'status'}
                      aria-live="polite"
                    >
                      {statusText ? (
                        <>
                          {statusTone === 'success' ? (
                            <PrismIcons.Check size={14} className="pm-feedback-icon" />
                          ) : (
                            <PrismIcons.CircleExclamation size={14} className="pm-feedback-icon" />
                          )}
                          <span className="pm-feedback-text">{statusText}</span>
                        </>
                      ) : null}
                    </div>

                    <button type="submit" className="pm-submit" disabled={loading}>
                      <span className="pm-submit-label">
                        {loading ? 'Gerando código...' : 'Continuar'}
                      </span>
                      <span className="pm-submit-icon" aria-hidden="true">
                        {loading ? <PrismIcons.Refresh size={16} className="pm-spin" /> : <PrismIcons.ArrowRight size={16} />}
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
                      <div className="pm-input-wrap">
                        <PrismIcons.Key size={16} className="pm-input-icon" />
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
                      <div className="pm-input-wrap">
                        <PrismIcons.Lock size={16} className="pm-input-icon" />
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
                          {showNewPassword ? <PrismIcons.EyeSlash size={15} /> : <PrismIcons.Eye size={15} />}
                        </button>
                      </div>
                    </div>

                    <label className="pm-field">
                      <span className="pm-field-label">Confirmar nova senha</span>
                      <div className="pm-input-wrap">
                        <PrismIcons.Lock size={16} className="pm-input-icon" />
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

                    <div
                      className={`pm-feedback is-${statusTone}`}
                      role={activeError ? 'alert' : 'status'}
                      aria-live="polite"
                    >
                      {statusText ? (
                        <>
                          {statusTone === 'success' ? (
                            <PrismIcons.Check size={14} className="pm-feedback-icon" />
                          ) : (
                            <PrismIcons.CircleExclamation size={14} className="pm-feedback-icon" />
                          )}
                          <span className="pm-feedback-text">{statusText}</span>
                        </>
                      ) : null}
                    </div>

                    <button type="submit" className="pm-submit" disabled={loading}>
                      <span className="pm-submit-label">
                        {loading ? 'Redefinindo...' : 'Redefinir senha'}
                      </span>
                      <span className="pm-submit-icon" aria-hidden="true">
                        {loading ? <PrismIcons.Refresh size={16} className="pm-spin" /> : <PrismIcons.ArrowRight size={16} />}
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
                  <h2>{view === 'login' ? 'Acessar conta' : 'Criar conta'}</h2>
                  <p>
                    {view === 'login'
                      ? 'Entre com seu e-mail e senha para abrir seus projetos.'
                      : 'Cadastre suas credenciais para começar a desenvolver.'}
                  </p>
                </header>

                <div className="pm-tabs" role="tablist" aria-label="Modo de autenticação">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'login'}
                    className={view === 'login' ? 'is-active' : ''}
                    onClick={() => switchView('login')}
                  >
                    Entrar
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'register'}
                    className={view === 'register' ? 'is-active' : ''}
                    onClick={() => switchView('register')}
                  >
                    Criar conta
                  </button>
                </div>

                <form className="pm-form" onSubmit={handleLoginOrRegister} noValidate>
                  {view === 'register' ? (
                    <label className="pm-field">
                      <span className="pm-field-label">Nome completo</span>
                      <div className="pm-input-wrap">
                        <PrismIcons.Person size={16} className="pm-input-icon" />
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
                    <div className="pm-input-wrap">
                      <PrismIcons.Envelope size={16} className="pm-input-icon" />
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

                  <div className="pm-field">
                    <div className="pm-field-label-row">
                      <label htmlFor="pm-password" className="pm-field-label">Senha</label>
                      {view === 'login' ? (
                        <button
                          type="button"
                          className="pm-text-link"
                          onClick={() => switchView('forgot')}
                          disabled={loading}
                        >
                          Esqueceu a senha?
                        </button>
                      ) : null}
                    </div>
                    <div className="pm-input-wrap">
                      <PrismIcons.Lock size={16} className="pm-input-icon" />
                      <input
                        id="pm-password"
                        type={showPassword ? 'text' : 'password'}
                        name="password"
                        autoComplete={view === 'login' ? 'current-password' : 'new-password'}
                        placeholder={view === 'register' ? 'Mínimo de 6 caracteres' : 'Sua senha'}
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
                        {showPassword ? <PrismIcons.EyeSlash size={15} /> : <PrismIcons.Eye size={15} />}
                      </button>
                    </div>
                  </div>

                  <div
                    className={`pm-feedback is-${statusTone}`}
                    role={activeError ? 'alert' : 'status'}
                    aria-live="polite"
                  >
                    {statusText ? (
                      <>
                        {statusTone === 'success' ? (
                          <PrismIcons.Check size={14} className="pm-feedback-icon" />
                        ) : (
                          <PrismIcons.CircleExclamation size={14} className="pm-feedback-icon" />
                        )}
                        <span className="pm-feedback-text">{statusText}</span>
                      </>
                    ) : null}
                  </div>

                  <button type="submit" className="pm-submit" disabled={loading}>
                    <span className="pm-submit-label">
                      {loading
                        ? (view === 'login' ? 'Entrando...' : 'Criando conta...')
                        : (view === 'login' ? 'Entrar' : 'Criar conta')}
                    </span>
                    <span className="pm-submit-icon" aria-hidden="true">
                      {loading ? <PrismIcons.Refresh size={16} className="pm-spin" /> : <PrismIcons.ArrowRight size={16} />}
                    </span>
                  </button>
                </form>

                <div className="pm-switch-row">
                  <span>{view === 'login' ? 'Ainda não tem uma conta?' : 'Já possui uma conta?'}</span>
                  <button
                    type="button"
                    className="pm-text-link is-strong"
                    onClick={() => switchView(view === 'login' ? 'register' : 'login')}
                    disabled={loading}
                  >
                    {view === 'login' ? 'Criar conta' : 'Entrar'}
                  </button>
                </div>
              </div>
            )}

            <footer className="pm-panel-footer">
              <span>Prism Engine</span>
              <span aria-hidden="true">·</span>
              <span>Autenticação segura por e-mail</span>
            </footer>
          </div>
        </section>
      </div>
      </div>
    </main>
  );
}
