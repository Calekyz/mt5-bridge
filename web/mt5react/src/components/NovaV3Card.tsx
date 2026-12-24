import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

const API = '/v1';

const DEFAULTS = {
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
  maxPositionsPerDirection: 5,
};

const FIELDS: Array<{ key: keyof typeof DEFAULTS; label: string; step: number }> = [
  { key: 'numberOfOrders',              label: 'Orders',                step: 1 },
  { key: 'entryDistance',               label: 'Entry (pts)',           step: 1 },
  { key: 'stepDistance',                label: 'Step (pts)',            step: 1 },
  { key: 'lotSize',                     label: 'Lot Size',              step: 0.01 },
  { key: 'trailingStopPoints',          label: 'Trailing SL (pts)',     step: 1 },
  { key: 'trailingPendingDistance',     label: 'Trailing Pend (pts)',   step: 1 },
  { key: 'trailingTriggerProfitPoints', label: 'Trail Trigger (pts)',   step: 1 },
  { key: 'maxDailyLoss',                label: 'Max Daily Loss ($)',    step: 0.01 },
  { key: 'maxDrawdownPercent',          label: 'Max DD %',              step: 1 },
  { key: 'magicNumber',                 label: 'Magic',                 step: 1 },
  { key: 'maxPositionsPerDirection',    label: 'Max Per Side',          step: 1 },
];

export function NovaV3Card({ disabled }: { disabled?: boolean }) {
  const [settings, setSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('novaV3Settings');
      return saved ? { ...DEFAULTS, ...JSON.parse(saved) } : DEFAULTS;
    } catch { return DEFAULTS; }
  });
  const [enabled, setEnabled] = useState(() => localStorage.getItem('novaV3Enabled') === '1');
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const token = () => localStorage.getItem('token');

  // Poll live status
  useEffect(() => {
    const tick = async () => {
      const t = token();
      if (!t) return;
      try {
        const r = await fetch(`${API}/nova3/status`, {
          headers: { Authorization: `Bearer ${t}` },
        });
        setStatus(await r.json());
      } catch {}
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, []);

  // Persist settings + enabled state
  useEffect(() => { localStorage.setItem('novaV3Settings', JSON.stringify(settings)); }, [settings]);
  useEffect(() => { localStorage.setItem('novaV3Enabled', enabled ? '1' : '0'); }, [enabled]);

  const connected = status?.active === true && !status?.error;

  const sendCommand = async (command: string) => {
    const t = token();
    if (!t) { toast.error('Not logged in'); return; }
    setLoading(true);
    try {
      const body: any = { command };
      if (command === 'START' || command === 'RESTART') body.params = settings;
      const r = await fetch(`${API}/nova3/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Command failed');
      toast.success(`Sent: ${command}`);
      if (command === 'START' || command === 'RESTART') setEnabled(true);
      if (command === 'STOP' || command === 'CLOSE_ALL') setEnabled(false);
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  const saveSettings = async () => {
    const t = token();
    if (!t) { toast.error('Not logged in'); return; }
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova3/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ params: settings }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Save failed');
      toast.success(`Settings pushed to VPS (${data.pushed}/${FIELDS.length})`);
    } catch (e: any) { toast.error(e.message); }
    finally { setLoading(false); }
  };

  const closeAll = async () => {
    if (!confirm('Close ALL Nova V2 positions and pending orders?')) return;
    await sendCommand('CLOSE_ALL');
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            ⚡ Nova Version III
            <span className={`text-[10px] font-mono px-2 py-0.5 rounded ${
              connected
                ? (enabled ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400'
                           : 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400')
                : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-400'
            }`}>
              {connected ? (enabled ? 'ACTIVE' : 'CONNECTED') : 'OFFLINE'}
            </span>
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Remote grid bot · {status?.vps || 'VPS not assigned'}
          </p>
        </div>
        <button
          onClick={() => sendCommand(enabled ? 'STOP' : 'START')}
          disabled={loading || disabled}
          className={`px-4 py-2 rounded-lg text-sm font-bold text-white transition ${
            enabled ? 'bg-rose-500 hover:bg-rose-600' : 'bg-emerald-500 hover:bg-emerald-600'
          } disabled:opacity-50`}
        >
          {loading ? '…' : (enabled ? '⏸ Stop' : '▶ Enable')}
        </button>
      </div>

      {/* Offline warning */}
      {!connected && (
        <div className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30">
          <p className="text-xs text-amber-800 dark:text-amber-300">
            ⚠ VPS unreachable — check that SocketBridgeEA is running on your VPS.
          </p>
          {status?.error && <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-1">{status.error}</p>}
        </div>
      )}

      {/* Live status */}
      {status?.account && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Login</div>
            <div className="font-bold text-slate-900 dark:text-white">{status.account.login ?? '—'}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Balance</div>
            <div className="font-bold text-slate-900 dark:text-white">${status.account.balance?.toFixed?.(2) ?? '—'}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Equity</div>
            <div className="font-bold text-slate-900 dark:text-white">${status.account.equity?.toFixed?.(2) ?? '—'}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Profit</div>
            <div className={`font-bold ${status.account.profit > 0 ? 'text-emerald-500' : status.account.profit < 0 ? 'text-rose-500' : 'text-slate-900 dark:text-white'}`}>
              ${status.account.profit?.toFixed?.(2) ?? '—'}
            </div>
          </div>
        </div>
      )}

      {/* Settings */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
        {FIELDS.map(f => (
          <label key={f.key} className="block">
            <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400">{f.label}</span>
            <input
              type="number"
              step={f.step}
              value={settings[f.key]}
              onChange={e => setSettings({ ...settings, [f.key]: Number(e.target.value) })}
              className="w-full mt-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm text-slate-900 dark:text-white"
            />
          </label>
        ))}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        <button onClick={saveSettings} disabled={loading}
                className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50">
          💾 Save Settings
        </button>
        <button onClick={closeAll} disabled={loading}
                className="px-3 py-2 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-sm font-bold disabled:opacity-50">
          🚨 Close All
        </button>
      </div>
    </div>
  );
}
