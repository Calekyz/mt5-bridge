import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

const API = '/v1';

const SETTINGS_DEF = [
  { key: 'numberOfOrders',              label: 'Number of Orders',          type: 'number', default: 1,    min: 1,     step: 1 },
  { key: 'entryDistance',               label: 'Entry Distance (pts)',      type: 'number', default: 50,   min: 10,    step: 1 },
  { key: 'stepDistance',                label: 'Step Distance (pts)',       type: 'number', default: 25,   min: 5,     step: 1 },
  { key: 'lotSize',                     label: 'Lot Size',                  type: 'number', default: 0.01, min: 0.01,  step: 0.01 },
  { key: 'trailingStopPoints',          label: 'Trailing Stop (pts)',       type: 'number', default: 20,   min: 1,     step: 1 },
  { key: 'trailingPendingDistance',     label: 'Trailing Pending (pts)',    type: 'number', default: 50,   min: 1,     step: 1 },
  { key: 'trailingTriggerProfitPoints', label: 'Trail Trigger Profit (pts)', type: 'number', default: 0,    min: 0,     step: 1 },
  { key: 'magicNumber',                 label: 'Magic Number',              type: 'number', default: 7049, min: 1,     step: 1 },
  { key: 'maxDailyLoss',                label: 'Max Daily Loss ($)',        type: 'number', default: 0,    min: 0,     step: 0.01 },
  { key: 'maxDrawdownPercent',          label: 'Max Drawdown (%)',          type: 'number', default: 25,   min: 1,     step: 1 },
];

interface NovaV2CardProps {
  disabled?: boolean;
}

export function NovaV2Card({ disabled }: NovaV2CardProps) {
  const [account, setAccount] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [initialised, setInitialised] = useState(false);
  const [error, setError] = useState('');
  const [showKey, setShowKey] = useState(false);

  const token = () => localStorage.getItem('token');

  // Init: fetch my-setup (JWT-gated)
  useEffect(() => {
    const t = token();
    if (!t) { setError('Not logged in'); return; }
    fetch(`${API}/nova/my-setup`, { headers: { Authorization: `Bearer ${t}` } })
      .then(async r => {
        if (r.status === 401) throw new Error('Session expired — log out and log in again');
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Setup failed');
        return d;
      })
      .then(({ account, apiKey }) => {
        setAccount(account);
        setApiKey(apiKey);
        const s: Record<string, any> = {};
        SETTINGS_DEF.forEach(def => { s[def.key] = def.default; });
        setSettings(s);
        setInitialised(true);
      })
      .catch(e => setError(e.message));
  }, []);

  // Poll status every 5s
  useEffect(() => {
    if (!initialised || !account) return;
    const tick = async () => {
      try {
        const r = await fetch(`${API}/nova/status?account=${account}`);
        setStatus(await r.json());
      } catch {}
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [initialised, account]);

  const isActive = status?.lastStatus?.tradingEnabled;
  const connected = status?.secondsSincePoll !== null && status?.secondsSincePoll < 15;

  const toggle = async () => {
    setLoading(true);
    try {
      const t = token(); if (!t) throw new Error('Not logged in');
      const command = isActive ? 'STOP' : 'START';
      const body: any = { command };
      if (command === 'START') body.params = settings;
      const r = await fetch(`${API}/nova/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success(`Sent: ${command}`);
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  const save = async () => {
    setLoading(true);
    try {
      const t = token(); if (!t) throw new Error('Not logged in');
      const r = await fetch(`${API}/nova/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ params: settings }),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success('Settings saved');
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  const closeAll = async () => {
    if (!confirm('Close ALL Nova positions and pending orders?')) return;
    setLoading(true);
    try {
      const t = token(); if (!t) throw new Error('Not logged in');
      const r = await fetch(`${API}/nova/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ command: 'CLOSE_ALL' }),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success('Close All sent');
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  const rotateKey = async () => {
    if (!confirm('Rotate API key? Old key stops working — update it on the VPS.')) return;
    const t = token(); if (!t) return;
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova/rotate-key`, {
        method: 'POST', headers: { Authorization: `Bearer ${t}` },
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Rotate failed');
      setApiKey(d.apiKey);
      setShowKey(true);
      toast.success('New key generated — update it on the VPS');
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  if (error) {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-700/60 bg-rose-50 dark:bg-rose-500/10 p-4">
        <p className="text-sm text-rose-700 dark:text-rose-400">Nova V2: {error}</p>
      </div>
    );
  }

  if (!initialised) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center text-slate-500 dark:text-slate-400 text-sm animate-pulse">
        Loading Nova V2…
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            🌐 Nova Version II
            <span className={`text-[10px] font-mono px-2 py-0.5 rounded ${
              connected
                ? (isActive ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400' : 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400')
                : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-400'
            }`}>
              {connected ? (isActive ? 'ACTIVE' : 'CONNECTED') : 'OFFLINE'}
            </span>
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Remote grid bot · MT5 {account}
          </p>
        </div>
        <button
          onClick={toggle}
          disabled={loading || disabled}
          className={`px-4 py-2 rounded-lg text-sm font-bold text-white transition ${
            isActive ? 'bg-rose-500 hover:bg-rose-600' : 'bg-emerald-500 hover:bg-emerald-600'
          } disabled:opacity-50`}
        >
          {loading ? '…' : (isActive ? '⏸ Stop' : '▶ Enable')}
        </button>
      </div>

      {/* Offline hint */}
      {!connected && (
        <div className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30">
          <p className="text-xs text-amber-800 dark:text-amber-300">
            ⏳ Waiting for EA to connect. Attach <code>NovaVersionII.mq5</code> to a chart on your VPS with this API key.
          </p>
        </div>
      )}

      {/* Live status */}
      {status?.lastStatus && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Buy</div><div className="font-bold text-slate-900 dark:text-white">{status.lastStatus.openBuy ?? 0}</div></div>
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Sell</div><div className="font-bold text-slate-900 dark:text-white">{status.lastStatus.openSell ?? 0}</div></div>
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Pending</div><div className="font-bold text-slate-900 dark:text-white">{status.lastStatus.pending ?? 0}</div></div>
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Balance</div><div className="font-bold text-slate-900 dark:text-white">${status.lastStatus.balance?.toFixed?.(2) ?? '—'}</div></div>
        </div>
      )}

      {/* Settings grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
        {SETTINGS_DEF.map(def => (
          <label key={def.key} className="block">
            <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400">{def.label}</span>
            <input
              type="number"
              step={(def as any).step || 1}
              min={(def as any).min}
              max={(def as any).max}
              value={settings[def.key] ?? def.default}
              onChange={e => setSettings({ ...settings, [def.key]: Number(e.target.value) })}
              className="w-full mt-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm text-slate-900 dark:text-white"
            />
          </label>
        ))}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-2 mb-4">
        <button onClick={save} disabled={loading}
                className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700">
          💾 Save Settings
        </button>
        <button onClick={closeAll} disabled={loading}
                className="px-3 py-2 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-sm font-bold">
          🚨 Close All
        </button>
      </div>

      {/* VPS key card */}
      <div className="pt-3 border-t border-slate-200 dark:border-slate-700">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400">VPS API Key</span>
          <div className="flex gap-2">
            <button onClick={() => setShowKey(v => !v)} className="text-xs text-slate-500 hover:text-slate-700 underline">
              {showKey ? 'Hide' : 'Show'}
            </button>
            <button onClick={rotateKey} disabled={loading} className="text-xs text-amber-600 hover:text-amber-700 underline">
              Rotate
            </button>
          </div>
        </div>
        <code className="block w-full text-xs bg-slate-100 dark:bg-slate-800 px-2 py-1.5 rounded font-mono text-slate-700 dark:text-slate-300 break-all">
          {showKey ? apiKey : '••••••••••••••••••••••••••••••••'}
        </code>
      </div>
    </div>
  );
}
