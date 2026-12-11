import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

const API = '/v1';

const SETTINGS_DEF = [
  { key: 'numberOfOrders',              label: 'Number of Orders',            default: 1,    step: 1 },
  { key: 'entryDistance',               label: 'Entry Distance (pts)',        default: 50,   step: 1 },
  { key: 'stepDistance',                label: 'Step Distance (pts)',         default: 25,   step: 1 },
  { key: 'lotSize',                     label: 'Lot Size',                    default: 0.01, step: 0.01 },
  { key: 'trailingStopPoints',          label: 'Trailing Stop (pts)',         default: 20,   step: 1 },
  { key: 'trailingPendingDistance',     label: 'Trailing Pending (pts)',      default: 50,   step: 1 },
  { key: 'trailingTriggerProfitPoints', label: 'Trail Trigger (pts)',         default: 0,    step: 1 },
  { key: 'magicNumber',                 label: 'Magic Number',                default: 7049, step: 1 },
  { key: 'maxDailyLoss',                label: 'Max Daily Loss ($)',          default: 0,    step: 0.01 },
  { key: 'maxDrawdownPercent',          label: 'Max Drawdown (%)',            default: 25,   step: 1 },
];

export function NovaV2Card({ disabled }: { disabled?: boolean }) {
  const [account, setAccount] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [needsManualLogin, setNeedsManualLogin] = useState(false);
  const [manualLogin, setManualLogin] = useState('');
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [initialised, setInitialised] = useState(false);
  const [error, setError] = useState('');
  const [showKey, setShowKey] = useState(false);

  const token = () => localStorage.getItem('token');

  const trySetup = async (): Promise<boolean> => {
    const t = token();
    if (!t) { setError('Not logged in'); return false; }
    try {
      const r = await fetch(`${API}/nova/my-setup`, {
        headers: { Authorization: `Bearer ${t}` },
      });
      if (r.status === 401) { setError('Session expired — log out and log in again'); return false; }
      const data = await r.json();
      if (!r.ok) {
        // Not a hard error — user can enter login manually
        setNeedsManualLogin(true);
        return false;
      }
      setAccount(data.account);
      setApiKey(data.apiKey);
      const s: Record<string, any> = {};
      SETTINGS_DEF.forEach(def => { s[def.key] = def.default; });
      setSettings(s);
      setInitialised(true);
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    }
  };

  useEffect(() => { trySetup(); }, []);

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

  const submitManualLogin = async () => {
    if (!manualLogin.trim()) { toast.error('Enter your MT5 account number'); return; }
    const t = token(); if (!t) return;
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova/set-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ login: manualLogin.trim() }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Failed to save account');
      setAccount(data.account);
      setApiKey(data.apiKey);
      const s: Record<string, any> = {};
      SETTINGS_DEF.forEach(def => { s[def.key] = def.default; });
      setSettings(s);
      setInitialised(true);
      setNeedsManualLogin(false);
      toast.success(`Account ${data.account} saved`);
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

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

  // ═══ MANUAL LOGIN SCREEN ═══
  if (needsManualLogin) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6">
        <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
          🌐 Nova Version II
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
          Could not auto-detect your MT5 account. Enter it manually (5 seconds, one-time):
        </p>
        <label className="block mb-3">
          <span className="text-xs font-bold uppercase text-slate-500 dark:text-slate-400">MT5 Account Number</span>
          <input
            type="text"
            value={manualLogin}
            onChange={e => setManualLogin(e.target.value)}
            placeholder="e.g. 561016660"
            className="w-full mt-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
          />
          <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 block">
            Find in MT5: bottom-right of chart, or Account window (Ctrl+T)
          </span>
        </label>
        <button
          onClick={submitManualLogin}
          disabled={loading}
          className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold disabled:opacity-50"
        >
          {loading ? 'Saving…' : 'Save & Continue'}
        </button>
      </div>
    );
  }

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

      {!connected && (
        <div className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30">
          <p className="text-xs text-amber-800 dark:text-amber-300">
            ⏳ Waiting for EA to connect. Attach <code>NovaVersionII.mq5</code> to a chart on your VPS with the API key below.
          </p>
        </div>
      )}

      {status?.lastStatus && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Buy</div><div className="font-bold text-slate-900 dark:text-white">{status.lastStatus.openBuy ?? 0}</div></div>
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Sell</div><div className="font-bold text-slate-900 dark:text-white">{status.lastStatus.openSell ?? 0}</div></div>
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Pending</div><div className="font-bold text-slate-900 dark:text-white">{status.lastStatus.pending ?? 0}</div></div>
          <div><div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Balance</div><div className="font-bold text-slate-900 dark:text-white">${status.lastStatus.balance?.toFixed?.(2) ?? '—'}</div></div>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
        {SETTINGS_DEF.map(def => (
          <label key={def.key} className="block">
            <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400">{def.label}</span>
            <input
              type="number"
              step={def.step}
              value={settings[def.key] ?? def.default}
              onChange={e => setSettings({ ...settings, [def.key]: Number(e.target.value) })}
              className="w-full mt-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm text-slate-900 dark:text-white"
            />
          </label>
        ))}
      </div>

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

      <div className="pt-3 border-t border-slate-200 dark:border-slate-700">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400">VPS API Key</span>
          <button onClick={() => setShowKey(v => !v)} className="text-xs text-slate-500 hover:text-slate-700 underline">
            {showKey ? 'Hide' : 'Show'}
          </button>
        </div>
        <code className="block w-full text-xs bg-slate-100 dark:bg-slate-800 px-2 py-1.5 rounded font-mono text-slate-700 dark:text-slate-300 break-all">
          {showKey ? apiKey : '••••••••••••••••••••••••••••••••'}
        </code>
      </div>
    </div>
  );
}
