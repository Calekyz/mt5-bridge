import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

const API = '/v1';

const DEFAULT_PARAMS = {
  numberOfOrders: 1, entryDistance: 50, stepDistance: 25, lotSize: 0.01,
  trailingStopPoints: 20, trailingPendingDistance: 50, trailingTriggerProfitPoints: 0,
  magicNumber: 7049, maxDailyLoss: 0, maxDrawdownPercent: 25,
};

export function NovaVersionII() {
  const [account, setAccount] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [needsRelogin, setNeedsRelogin] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [showKey, setShowKey] = useState(false);

  const token = () => localStorage.getItem('token');

  useEffect(() => {
    const t = token();
    if (!t) { setError('Not logged in'); return; }
    (async () => {
      try {
        const r = await fetch(`${API}/nova/my-setup`, {
          headers: { 'Authorization': `Bearer ${t}` },
        });
        if (r.status === 401) { setNeedsRelogin(true); setError('Session expired — please log out and log in again'); return; }
        const data = await r.json();
        if (!r.ok) { setError(data.error || 'Setup failed'); return; }
        setAccount(data.account);
        setApiKey(data.apiKey);
        setReady(true);
      } catch (e: any) { setError(e.message); }
    })();
  }, []);

  useEffect(() => {
    if (!ready || !account) return;
    const tick = async () => {
      try {
        const r = await fetch(`${API}/nova/status?account=${account}`);
        setStatus(await r.json());
      } catch {}
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [ready, account]);

  const rotateKey = async () => {
    if (!confirm('Rotate API key? Old key stops working immediately. Update it on the VPS after.')) return;
    const t = token(); if (!t) return;
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova/rotate-key`, {
        method: 'POST', headers: { 'Authorization': `Bearer ${t}` },
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Rotate failed');
      setApiKey(data.apiKey);
      setShowKey(true);
      toast.success('New key generated — update it on the VPS');
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  const saveParams = async () => {
    const t = token(); if (!t) return;
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${t}` },
        body: JSON.stringify({ params }),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success('Settings saved');
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  const sendCommand = async (command: string) => {
    const t = token(); if (!t) return;
    setLoading(true);
    try {
      const body: any = { command };
      if (command === 'START' || command === 'RESTART') body.params = params;
      const r = await fetch(`${API}/nova/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${t}` },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success(`Sent: ${command}`);
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  if (needsRelogin) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <div className="rounded-2xl border border-amber-200 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-500/10 p-6">
          <h2 className="text-lg font-bold text-amber-800 dark:text-amber-300 mb-2">Session expired</h2>
          <p className="text-sm text-amber-700 dark:text-amber-400 mb-4">
            Your login token expired (JWT_SECRET was rotated). Log out and log back in to get a fresh one.
          </p>
          <button onClick={() => { localStorage.removeItem('token'); window.location.href = '/'; }}
                  className="px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-bold hover:bg-amber-600">
            Log out & re-login
          </button>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <div className="rounded-2xl border border-rose-200 dark:border-rose-700/60 bg-rose-50 dark:bg-rose-500/10 p-6">
          <h2 className="text-lg font-bold text-rose-800 dark:text-rose-300 mb-2">Nova — Cannot Load</h2>
          <p className="text-sm text-rose-700 dark:text-rose-400">{error}</p>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-8 text-center">
          <div className="animate-pulse text-sm text-slate-500 dark:text-slate-400">Loading Nova…</div>
        </div>
      </div>
    );
  }

  const s = status?.lastStatus;
  const isActive = s?.tradingEnabled;
  const connected = status?.secondsSincePoll !== null && status?.secondsSincePoll < 15;

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Nova Version II</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">MT5 Account {account}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
            <span className="text-xs font-bold uppercase text-slate-600 dark:text-slate-400">
              {connected ? (isActive ? 'Active' : 'Connected') : 'Offline'}
            </span>
          </div>
        </div>

        {s && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40">
            <Stat label="Buy" value={s.openBuy} />
            <Stat label="Sell" value={s.openSell} />
            <Stat label="Pending" value={s.pending} />
            <Stat label="DD %" value={s.drawdown?.toFixed?.(1)} />
            <Stat label="Balance" value={`$${s.balance?.toFixed?.(2) ?? '—'}`} />
            <Stat label="Equity" value={`$${s.equity?.toFixed?.(2) ?? '—'}`} />
            <Stat label="Profit" value={`$${s.profit?.toFixed?.(2) ?? '—'}`} positive={s.profit > 0} />
            <Stat label="Last cmd" value={s.lastCommand} />
          </div>
        )}

        {!s && (
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 mb-4">
            <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">⏳ Waiting for EA to connect…</p>
            <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
              Attach NovaVersionII EA to a chart on your VPS with the API key below.
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
          <Num label="Orders" value={params.numberOfOrders} onChange={(v) => setParams({ ...params, numberOfOrders: v })} />
          <Num label="Entry (pts)" value={params.entryDistance} onChange={(v) => setParams({ ...params, entryDistance: v })} />
          <Num label="Step (pts)" value={params.stepDistance} onChange={(v) => setParams({ ...params, stepDistance: v })} />
          <Num label="Lot Size" value={params.lotSize} onChange={(v) => setParams({ ...params, lotSize: v })} step={0.01} />
          <Num label="Trail SL" value={params.trailingStopPoints} onChange={(v) => setParams({ ...params, trailingStopPoints: v })} />
          <Num label="Trail Pending" value={params.trailingPendingDistance} onChange={(v) => setParams({ ...params, trailingPendingDistance: v })} />
          <Num label="Trail Trigger" value={params.trailingTriggerProfitPoints} onChange={(v) => setParams({ ...params, trailingTriggerProfitPoints: v })} />
          <Num label="Max DD %" value={params.maxDrawdownPercent} onChange={(v) => setParams({ ...params, maxDrawdownPercent: v })} />
          <Num label="Magic" value={params.magicNumber} onChange={(v) => setParams({ ...params, magicNumber: v })} />
        </div>

        <div className="flex flex-wrap gap-2">
          <button onClick={saveParams} disabled={loading}
                  className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700">
            💾 Save Settings
          </button>
          {!isActive ? (
            <button onClick={() => sendCommand('START')} disabled={loading}
                    className="px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm font-bold hover:bg-emerald-600">
              ▶ Activate Nova
            </button>
          ) : (
            <button onClick={() => sendCommand('STOP')} disabled={loading}
                    className="px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-bold hover:bg-amber-600">
              ⏸ Stop Trading
            </button>
          )}
          <button onClick={() => sendCommand('CLOSE_ALL')} disabled={loading}
                  className="px-4 py-2 rounded-lg bg-rose-500 text-white text-sm font-bold hover:bg-rose-600">
            🚨 Close All
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">VPS Setup (one-time)</h3>
          <div className="flex gap-2">
            <button onClick={() => setShowKey((v) => !v)} className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 underline">
              {showKey ? 'Hide key' : 'Show key'}
            </button>
            <button onClick={rotateKey} disabled={loading} className="text-xs text-amber-600 hover:text-amber-700 dark:text-amber-400 underline">
              Rotate key
            </button>
          </div>
        </div>
        <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
          <div><span className="font-semibold">MT5 Account:</span> <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono">{account}</code></div>
          <div><span className="font-semibold">API Key (EA UserApiKey):</span> <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono">{showKey ? apiKey : '••••••••••••••••••••••••••••••••'}</code></div>
          <div><span className="font-semibold">Backend URL (EA input):</span> <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono">https://mt5-bridge-swhc.onrender.com/v1</code></div>
          <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
            <span className="font-semibold">On VPS (once):</span> MT5 → Tools → Options → Expert Advisors → ☑ Allow WebRequest → add <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono">https://mt5-bridge-swhc.onrender.com</code>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, positive }: { label: string; value: any; positive?: boolean }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`text-sm font-bold ${positive === false ? 'text-rose-500' : positive === true ? 'text-emerald-500' : 'text-slate-900 dark:text-white'}`}>{value ?? '—'}</div>
    </div>
  );
}

function Num({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <label className="block">
      <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">{label}</span>
      <input type="number" value={value} step={step} onChange={(e) => onChange(Number(e.target.value))}
             className="w-full mt-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-white" />
    </label>
  );
}
