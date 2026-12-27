import React, { useState } from 'react';
import { Scale, BookOpen, FileCheck, ShieldCheck } from 'lucide-react';
import {
  registerWithEmail,
  resetPassword,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/firebase';

export function AuthScreen() {
  const [mode, setMode] = useState<'signin' | 'register' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleGoogle = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message.replace('Firebase: ', '') : 'Google sign-in could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email.trim(), password);
      } else if (mode === 'register') {
        await registerWithEmail(email.trim(), password, displayName);
        setMessage('Account created. Please check your inbox if verification is enabled in your project.');
      } else {
        await resetPassword(email.trim());
        setMessage('Password reset instructions have been sent if this email is registered.');
      }
    } catch (err) {
      const text = err instanceof Error ? err.message.replace('Firebase: ', '') : 'Authentication failed.';
      setError(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAF8] text-[#142019] flex flex-col lg:flex-row">
      {/* Left Editorial Brief */}
      <div className="lg:w-[54%] bg-[#1B4332] text-white px-8 py-12 lg:px-16 lg:py-20 flex flex-col justify-between">
        <div className="flex items-center gap-3">
          <Scale className="w-6 h-6 text-[#D8BF8E]" aria-hidden="true" />
          <span className="font-editorial text-2xl font-bold tracking-tight">Caseleaf AI</span>
        </div>

        <div className="max-w-xl my-12 lg:my-0">
          <p className="text-xs tracking-widest uppercase text-[#D8BF8E] mb-4">
            Indian Legal Research Workspace
          </p>
          <h1 className="font-editorial text-4xl lg:text-5xl font-bold leading-[1.1] text-balance mb-6">
            Verified answers grounded strictly in your case records.
          </h1>
          <p className="text-[#DCE8E1] text-base leading-relaxed mb-10 max-w-lg">
            Upload agreements, judgments, scanned PDFs, correspondence, and call recordings. Review noisy pages carefully, ask questions in English, Hindi, or Hinglish, and verify every citation against the exact source passage.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 border-t border-white/15 pt-8">
            <div>
              <FileCheck className="w-5 h-5 text-[#D8BF8E] mb-2" aria-hidden="true" />
              <div className="text-sm font-semibold mb-1">Exact Citations</div>
              <p className="text-xs text-[#C7D9CF] leading-relaxed">
                Server-checked verbatim quotes linked to original pages and timestamps.
              </p>
            </div>
            <div>
              <BookOpen className="w-5 h-5 text-[#D8BF8E] mb-2" aria-hidden="true" />
              <div className="text-sm font-semibold mb-1">Scan Awareness</div>
              <p className="text-xs text-[#C7D9CF] leading-relaxed">
                Suppresses watermarks and flags unclear figures instead of guessing prices.
              </p>
            </div>
            <div>
              <ShieldCheck className="w-5 h-5 text-[#D8BF8E] mb-2" aria-hidden="true" />
              <div className="text-sm font-semibold mb-1">Matter Isolation</div>
              <p className="text-xs text-[#C7D9CF] leading-relaxed">
                Every case, search query, citation, and export stays scoped to your account.
              </p>
            </div>
          </div>
        </div>

        <div className="text-xs text-[#B6CCC0]">
          Built for advocates, chambers, and law students preparing matters under Indian law.
        </div>
      </div>

      {/* Right Sign-in Panel */}
      <div className="flex-1 flex items-center justify-center px-6 py-12 lg:px-16">
        <div className="w-full max-w-md bg-white border border-[#DCE4DF] rounded-xl p-8">
          <h2 className="font-editorial text-3xl font-bold text-[#142019] mb-1">
            {mode === 'signin' ? 'Sign in to workspace' : mode === 'register' ? 'Create your account' : 'Reset password'}
          </h2>
          <p className="text-sm text-[#4C5B52] mb-6">
            {mode === 'signin'
              ? 'Access your private matters and saved legal research.'
              : mode === 'register'
                ? 'Start with a sample Indian arbitration case ready for review.'
                : 'Enter your email address to receive a password reset link.'}
          </p>

          <button
            type="button"
            onClick={handleGoogle}
            disabled={busy}
            className="w-full py-2.5 px-4 border border-[#DCE4DF] bg-white hover:bg-[#F2F7F4] text-[#142019] text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.82-.07-1.64-.22-2.44H12v4.62h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.79Z"/>
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.73-4.96H1.28v3.1A12 12 0 0 0 12 24Z"/>
              <path fill="#FBBC05" d="M5.27 14.28a7.2 7.2 0 0 1 0-4.56v-3.1H1.28a12 12 0 0 0 0 10.76l3.99-3.1Z"/>
              <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44A11.96 11.96 0 0 0 12 0 12 12 0 0 0 1.28 6.62l3.99 3.1c.95-2.85 3.6-4.96 6.73-4.96Z"/>
            </svg>
            Continue with Google
          </button>

          <div className="flex items-center gap-3 my-5">
            <div className="h-px flex-1 bg-[#DCE4DF]" />
            <span className="text-xs text-[#4C5B52]">or use email</span>
            <div className="h-px flex-1 bg-[#DCE4DF]" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#142019] mb-1">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Adv. Ananya Kulkarni"
                  className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25 focus:border-[#1B4332]"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#142019] mb-1">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@chambers.in"
                className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25 focus:border-[#1B4332]"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#142019] mb-1">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25 focus:border-[#1B4332]"
                />
              </div>
            )}

            {error && (
              <div role="alert" className="text-xs text-[#8C1D18] bg-[#FDF2F2] border border-[#F2C6C4] rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            {message && (
              <div role="status" className="text-xs text-[#1B4332] bg-[#F2F7F4] border border-[#C6DDD0] rounded-lg px-3 py-2">
                {message}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 bg-[#1B4332] hover:bg-[#23533E] text-white text-sm font-medium rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              {busy
                ? 'Please wait...'
                : mode === 'signin'
                  ? 'Sign in'
                  : mode === 'register'
                    ? 'Create account'
                    : 'Send reset link'}
            </button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#4C5B52]">
            {mode === 'signin' ? (
              <>
                <button type="button" onClick={() => setMode('register')} className="hover:text-[#1B4332] underline-offset-2 hover:underline cursor-pointer">
                  New here? Create account
                </button>
                <button type="button" onClick={() => setMode('reset')} className="hover:text-[#1B4332] underline-offset-2 hover:underline cursor-pointer">
                  Forgot password?
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setMode('signin')} className="hover:text-[#1B4332] underline-offset-2 hover:underline cursor-pointer">
                Back to sign in
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
