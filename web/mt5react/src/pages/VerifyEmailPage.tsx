import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';

const API = '/v1';

export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [error, setError] = useState('');

  const token = params.get('token');
  const [emailInput, setEmailInput] = useState('');
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    if (!token) { setStatus('error'); setError('No token in URL. Enter your email below to get a new link.'); return; }
    (async () => {
      try {
        const r = await fetch(`${API}/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Verification failed');
        setStatus('success');
        setTimeout(() => navigate('/'), 2500);
      } catch (e: any) {
        setStatus('error');
        setError(e.message || 'Invalid or expired link.');
      }
    })();
  }, [token, navigate]);

  const resend = async () => {
    if (!emailInput.trim()) return;
    setResending(true);
    try {
      await fetch(`${API}/auth/resend-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailInput.trim() }),
      });
      setResent(true);
    } catch {}
    setResending(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50 dark:bg-slate-950">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-8">
        {status === 'loading' && (
          <div className="text-center">
            <div className="animate-spin h-8 w-8 border-2 border-emerald-500 border-t-transparent rounded-full mx-auto mb-4" />
            <p className="text-slate-700 dark:text-slate-300">Verifying your email…</p>
          </div>
        )}

        {status === 'success' && (
          <div className="text-center">
            <div className="text-4xl mb-3">✅</div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Email verified</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">Redirecting to dashboard…</p>
          </div>
        )}

        {status === 'error' && (
          <div>
            <div className="text-4xl mb-3 text-center">❌</div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white mb-2 text-center">Verification failed</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-4 text-center">{error}</p>

            {!resent ? (
              <>
                <p className="text-xs font-bold uppercase text-slate-500 dark:text-slate-400 mb-2">
                  Request a new link
                </p>
                <div className="flex gap-2 mb-3">
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@example.com"
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                  />
                  <button
                    onClick={resend}
                    disabled={resending || !emailInput.trim()}
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold disabled:opacity-50"
                  >
                    {resending ? '…' : 'Resend'}
                  </button>
                </div>
              </>
            ) : (
              <div className="text-center p-4 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30">
                <p className="text-sm text-emerald-800 dark:text-emerald-300">
                  ✅ If your account exists and needs verification, we've sent a new link. Check your inbox.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
