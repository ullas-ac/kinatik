import { ArrowRight, Eye, EyeOff, KeyRound, Loader2, Moon, ShieldCheck, Sun, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandLogo } from './BrandLogo';

interface AuthScreenProps {
  theme: 'dark' | 'light';
  hasPasswordAccounts: boolean;
  onToggleTheme: () => void;
  onLogin: (creds: { email: string; password: string }) => Promise<void>;
  onSignup: (payload: { name: string; email: string; password: string }) => Promise<void>;
}

/**
 * Spatial sign-in and account-creation gate.
 * Self-signup accounts default to Admin so workspace creators can invite teammates and assign roles.
 */
export function AuthScreen({
  theme,
  hasPasswordAccounts,
  onToggleTheme,
  onLogin,
  onSignup,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(hasPasswordAccounts ? 'login' : 'signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setMode(hasPasswordAccounts ? 'login' : 'signup');
  }, [hasPasswordAccounts]);

  const switchMode = (nextMode: 'login' | 'signup') => {
    setMode(nextMode);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Email address is required.');
      return;
    }

    if (mode === 'signup') {
      if (!name.trim()) {
        setError('Full name is required.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Password is required.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        await onSignup({ name: name.trim(), email: cleanEmail, password });
      } else {
        await onLogin({ email: cleanEmail, password });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col relative overflow-hidden">
      <header className="h-14 px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <BrandLogo />
          <span className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--kn-text)]">Kinatik</span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
          className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)] border border-[var(--kn-outline-variant)] hover:text-[var(--kn-text)]"
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 pb-12">
        <div className="w-full max-w-[420px] p-6 sm:p-7 rounded-3xl panel-surface border border-[var(--kn-outline-variant)] flex flex-col gap-5 animate-modal">
          <div className="text-center flex flex-col items-center gap-2">
            <div className="w-11 h-11 rounded-2xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center">
              <BrandLogo size={26} />
            </div>
            <div>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--kn-text)]">
                {mode === 'signup' ? 'Create your Kinatik account' : 'Sign in to Kinatik'}
              </h1>
              <p className="text-[12px] text-[var(--kn-text-muted)] mt-0.5">
                {mode === 'signup'
                  ? 'Self-hosted agentic workflow studio & orchestration'
                  : 'Enter your email and password or Admin invite credentials'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 p-1 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-1">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`py-1.5 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'login'
                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)] shadow-sm border border-[var(--kn-outline-variant)]'
                  : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
              }`}
            >
              <KeyRound size={13} />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`py-1.5 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'signup'
                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)] shadow-sm border border-[var(--kn-outline-variant)]'
                  : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
              }`}
            >
              <UserPlus size={13} />
              <span>Create Account</span>
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            {mode === 'signup' && (
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-[var(--kn-text-muted)]">Full Name</label>
                <input
                  type="text"
                  required
                  autoComplete="name"
                  disabled={submitting}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="kn-input px-3 py-2 text-[13px]"
                />
              </div>
            )}

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-[var(--kn-text-muted)]">Email Address</label>
              <input
                type="email"
                required
                autoComplete="email"
                disabled={submitting}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="kn-input px-3 py-2 text-[13px]"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-[var(--kn-text-muted)]">Password</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'signup' ? 6 : 1}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  disabled={submitting}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'signup' ? 'Minimum 6 characters' : 'Enter password'}
                  className="kn-input px-3 py-2 pr-9 text-[13px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            {mode === 'signup' && (
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-[var(--kn-text-muted)]">Confirm Password</label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  disabled={submitting}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="kn-input px-3 py-2 text-[13px]"
                />
              </div>
            )}

            {mode === 'signup' && (
              <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2 text-[11px] text-[var(--kn-success)]">
                <ShieldCheck size={14} className="shrink-0" />
                <span>Account creators receive Admin access by default and can invite teammates or assign Admin roles.</span>
              </div>
            )}

            {error && (
              <div className="px-3 py-2 rounded-xl bg-[var(--kn-error-container)] border border-[var(--kn-error)]/30 text-[12px] text-[var(--kn-on-error-container)]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 w-full py-2.5 rounded-xl gloss-cta text-[13px] font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>{mode === 'signup' ? 'Creating account...' : 'Signing in...'}</span>
                </>
              ) : (
                <>
                  <span>{mode === 'signup' ? 'Create Admin Account' : 'Sign In'}</span>
                  <ArrowRight size={14} />
                </>
              )}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
