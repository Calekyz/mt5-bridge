import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

const API = '/v1';

const DEFAULT_PARAMS = {
  numberOfOrders: 1,
  entryDistance: 50,
  stepDistance: 25,
  lotSize: 0.01,
  trailingStopPoints: 20,
  trailingPendingDistance: 50,
  trailingTriggerProfitPoints: 0,
  magicNumber: 7049,
  maxDailyLoss: 0,
  maxDrawdownPercent: 25,
};

export function NovaVersionII() {
  const [account, setAccount] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [isRegistered, setIsRegistered] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [params, setParams] = useState(DEFAULT_PARAMS);

  // ── Load saved account + key on mount ──
  useEffect(() => {
    const acc = localStorage.getItem('novaAccount');
    const key = localStorage.getItem('novaApiKey');
    if (acc && key) {
      setAccount(acc);
      setApiKey(key);
      setIsRegistered(true);
    }
  }, []);

  // ── Poll status when registered ──
  useEffect(() => {
    if (!isRegistered || !account) return;
    const fetchStatus = async () => {
      try {
        const r = await fetch(`${API}/nova/status?account=${account}`);
        setStatus(await r.json());
      } catch {}
    };
    fetchStatus();
    const id = setInterval(fetchStatus, 5000);
    return () => clearInterval(id);
  }, [isRegistered, account]);

  // ── Generate random API key ──
  const generateApiKey = () => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    setApiKey(`nova-${hex}`);
    toast.info('API key generated — copy it into your EA inputs');
  };

  // ── Register with backend (no reload needed) ──
  const handleRegister = async () => {
    if (!account.trim() || !apiKey.trim()) {
      toast.error('Both account number and API key are required');
      return;
    }
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: account.trim(), apiKey: apiKey.trim() }),
      });
      if (!r.ok) throw new Error(await r.text());
      localStorage.setItem('novaAccount', account.trim());
      localStorage.setItem('novaApiKey', apiKey.trim());
      setIsRegistered(true);
      toast.success('Registered — attach EA on VPS with this API key');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  // ── Reset (logout from Nova) ──
  const reset = () => {
    localStorage.removeItem('novaAccount');
    localStorage.removeItem('novaApiKey');
    setAccount('');
    setApiKey('');
    setIsRegistered(false);
    setStatus(null);
  };

  // ── Save params ──
  const saveParams = async () => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, apiKey, params }),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success('Settings saved');
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  // ── Send command ──
  const sendCommand = async (command: string) => {
    setLoading(true);
    try {
      if (command === 'START' || command === 'RESTART') {
        await fetch(`${API}/nova/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account, apiKey, params }),
        });
      }
      const r = await fetch(`${API}/nova/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, apiKey, command }),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success(`Sent: ${command}`);
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  // ════════════════ SETUP SCREEN ════════════════
  if (!isRegistered) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-6">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-1">Nova Version II</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
            Grid bot with trailing pending orders and remote control.
          </p>

          <div className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                MT5 Account Number
              </label>
              <input
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                placeholder="e.g. 561016660"
                className="w-full rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                API Key
              </label>
              <div className="flex gap-2">
                <input
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="nova-..."
                  className="flex-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder-slate-400"
                />
                <button
                  onClick={generateApiKey}
                  className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-600"
                >
                  Generate
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Save this key — you'll paste it into the EA's <code>UserApiKey</code> input on the VPS.
              </p>
            </div>

            <button
              onClick={handleRegister}
              disabled={loading}
              className="w-full px-4 py-3 rounded-lg bg-emerald-500 text-white text-sm font-bold hover:bg-emerald-600 disabled:opacity-50"
            >
              {loading ? 'Registering...' : 'Register & Continue'}
            </button>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              After registering, attach <code>NovaVersionII.mq5</code> to a chart on your VPS with this API key.
              Once the EA starts polling, live status will appear here.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ════════════════ MAIN DASHBOARD ════════════════
  const s = status?.lastStatus;
  const isActive = s?.tradingEnabled;
  const connected = status?.secondsSincePoll !== null && status?.secondsSincePoll < 15;

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Nova Version II</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">Account {account}</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
              <span className="text-xs font-bold uppercase text-slate-600 dark:text-slate-400">
                {connected ? (isActive ? 'Active' : 'Connected') : 'Offline'}
              </span>
            </div>
            <button onClick={reset} className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 underline">
              Reset
            </button>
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
            <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
              ⏳ Waiting for EA to connect...
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
              Attach NovaVersionII to a chart on your VPS with API key ending <code>...{apiKey.slice(-8)}</code>.
            </p>
          </div>
        )}

        {/* Params */}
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

        {/* Actions */}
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

      {/* Setup card — always visible so user can reference the API key */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-4">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">VPS Setup Reference</h3>
        <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
          <div>API Key: <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono">{apiKey}</code></div>
          <div>Backend: <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono">https://mt5-bridge-swhc.onrender.com/v1</code></div>
          <div>MT5 whitelist: Tools → Options → Expert Advisors → add <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">https://mt5-bridge-swhc.onrender.com</code></div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, positive }: { label: string; value: any; positive?: boolean }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`text-sm font-bold ${positive === false ? 'text-rose-500' : positive === true ? 'text-emerald-500' : 'text-slate-900 dark:text-white'}`}>
        {value ?? '—'}
      </div>
    </div>
  );
}

function Num({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <label className="block">
      <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">{label}</span>
      <input
        type="number"
        value={value}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full mt-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-white"
      />
    </label>
  );
}
