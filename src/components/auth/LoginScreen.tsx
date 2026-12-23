import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle, ArrowRight, Check, Eye, EyeOff, Fingerprint, LockKeyhole,
  Clapperboard, Mail, ShieldCheck, UserRound,
} from 'lucide-react';
import { Brand } from '../ui/Brand';
import { SoundToggle } from '../cinematic/SoundToggle';
import { AuthBackdrop } from './AuthBackdrop';
import { hasLocalAccount, useAuth } from '../../store/authStore';
import type { Account } from '../../auth/auth';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { useT } from '../../i18n/useT';

interface Props {
  onAuthenticated: (account: Account) => void;
}

function passwordScore(password: string): number {
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score++;
  return Math.min(4, score);
}

export function LoginScreen({ onAuthenticated }: Props) {
  const t = useT();
  const signIn = useAuth((s) => s.signIn);
  const signUp = useAuth((s) => s.signUp);
  const [mode, setMode] = useState<'login' | 'register'>(() => (hasLocalAccount() ? 'login' : 'register'));
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);

  const register = mode === 'register';
  const score = useMemo(() => passwordScore(password), [password]);
  const strengthLabel = [t('passwordVeryWeak'), t('passwordWeak'), t('passwordFair'), t('passwordStrong'), t('passwordExcellent')][score];

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
    setPassword('');
    setConfirm('');
    cinematicAudio.play('click');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (register && password !== confirm) {
      setError(t('passwordsDontMatch'));
      setShake((n) => n + 1);
      cinematicAudio.play('error');
      return;
    }
    setBusy(true);
    try {
      const account = register
        ? await signUp(name, email, password, remember)
        : await signIn(email, password, remember);
      onAuthenticated(account);
    } catch (e: any) {
      setError(e?.message ?? t('authFailed'));
      setShake((n) => n + 1);
      cinematicAudio.play('error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <AuthBackdrop />
      <div className="auth-vignette" aria-hidden="true" />
      <div className="auth-scanline" aria-hidden="true" />

      <header className="auth-top">
        <Brand />
        <div className="auth-top-right">
          <span className="auth-secure"><ShieldCheck size={12} /> {t('authLocal')}</span>
          <SoundToggle />
        </div>
      </header>

      <main className="auth-layout">
        <section className="auth-panel">
          <div className={`auth-card${shake ? ' shake' : ''}`} key={shake}>
            <div className="auth-eyebrow">
              <span className="auth-pulse" />
              {register ? t('firstAccess') : t('authLocal').toUpperCase()}
            </div>
            <h1>{register ? t('createAccount') : t('loginTitle')}</h1>
            <p className="auth-lead">
              {register ? t('createLead') : t('loginLead')}
            </p>

            <form className="auth-form" onSubmit={submit} noValidate>
              {register && (
                <label className="auth-field">
                  <span><UserRound size={12} /> {t('artistName')}</span>
                  <input
                    className="auth-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('artistPlaceholder')}
                    autoComplete="name"
                    autoFocus
                    maxLength={48}
                  />
                </label>
              )}

              <label className="auth-field">
                <span><Mail size={12} /> {t('email')}</span>
                <input
                  className="auth-input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@estudio.com"
                  autoComplete="email"
                  autoFocus={!register}
                  spellCheck={false}
                />
              </label>

              <label className="auth-field">
                <span><LockKeyhole size={12} /> {t('password')}</span>
                <div className="auth-password">
                  <input
                    className="auth-input"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={register ? t('minEightChars') : t('yourPassword')}
                    autoComplete={register ? 'new-password' : 'current-password'}
                    maxLength={128}
                  />
                  <button type="button" className="auth-eye" onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t('hidePassword') : t('showPassword')}>
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </label>

              {register && (
                <>
                  <div className="auth-strength">
                    <div className="auth-strength-bars">
                      {[0, 1, 2, 3].map((i) => (
                        <span key={i} className={i < score ? `on s${score}` : ''} />
                      ))}
                    </div>
                    <span>{password ? strengthLabel : t('passwordHint')}</span>
                  </div>
                  <label className="auth-field">
                    <span><Check size={12} /> {t('confirmPassword')}</span>
                    <input
                      className="auth-input"
                      type={showPassword ? 'text' : 'password'}
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      placeholder={t('repeatPassword')}
                      autoComplete="new-password"
                      maxLength={128}
                    />
                  </label>
                </>
              )}

              <label className="auth-remember">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <span>{t('remember')}</span>
              </label>

              {error && (
                <div className="auth-error" role="alert">
                  <AlertCircle size={15} />
                  <span>{error}</span>
                </div>
              )}

              <button className="btn primary auth-submit" type="submit" disabled={busy}>
                {busy ? (
                  <><span className="auth-spinner" /> {register ? t('creatingAccount') : t('entering')}</>
                ) : (
                  <>{register ? t('createEnter') : t('enter')} <ArrowRight size={15} /></>
                )}
              </button>
            </form>

            <div className="auth-switch">
              {register ? (
                <>{t('alreadyAccount')} <button type="button" onClick={() => switchMode('login')}>{t('enter')}</button></>
              ) : (
                <>{t('noAccount')} <button type="button" onClick={() => switchMode('register')}>{t('createAccountLink')}</button></>
              )}
            </div>

            <div className="auth-privacy">
              <Fingerprint size={15} />
              <span>{t('localProtected')}</span>
            </div>
          </div>

          <div className="auth-meta">
            <span>OVER STUDIO ANIMATION</span>
            <span>v1.0 · local-first</span>
          </div>
        </section>

        <aside className="auth-showcase" aria-hidden="true">
          <div className="auth-showcase-content">
            <div className="auth-kicker"><Clapperboard size={13} /> {t('tagline')}</div>
            <h2>{t('showcaseTitle1')}<br />{t('showcaseTitle2')}</h2>
            <div className="auth-showcase-tags">
              <span>{t('modeling')}</span><span>Rigging</span><span>{t('animation')}</span><span>{t('render')}</span>
            </div>
          </div>
          <div className="auth-corner">
            <span className="auth-live-dot" /> {t('secureSessionWebgl')}
          </div>
        </aside>
      </main>
    </div>
  );
}
