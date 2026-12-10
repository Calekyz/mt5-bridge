import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

const API = '/v1';

export function NovaVersionII() {
  const [params, setParams] = useState({
    numberOfOrders: 1, entryDistance: 50, stepDistance: 25, lotSize: 0.01,
    trailingStopPoints: 20, trailingPendingDistance: 50, trailingTriggerProfitPoints: 0,
    magicNumber: 7049, maxDailyLoss: 0, maxDrawdownPercent: 25,
  });
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  // Read account + apiKey from localStorage (set during Nova registration)
  const accountNumber = typeof window !== 'undefined' ? (localStorage.getItem('novaAccount') || '') : '';
  const userApiKey    = typeof window !== 'undefined' ? (localStorage.getItem('novaApiKey')    || '') : '';

  useEffect(() => {
    if (!accountNumber) return;
    const fetchStatus = async () => {
      try {
        const r = await fetch(`${API}/nova/status?account=${accountNumber}`);
        setStatus(await r.json());
      } catch {}
    };
    fetchStatus();
    const id = setInterval(fetchStatus, 5000);
    return () => clearInterval(id);
  }, [accountNumber]);

  const saveParams = async () => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/nova/settings`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: accountNumber, apiKey: userApiKey, params }),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success('Settings saved');
    } catch (e: any) { toast.error(e.message); }
    setLoading(false);
  };

  const sendCommand = async (command: string) => {
    setLoading(true);
    try {
      if (command === 'START' || command === 'RESTART') {
        await fetch(`${API}/nova/settings`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: accountNumber, apiKey: userApiKey, params }),
        });
      }
      const r = await fetch(`${API}/nova/command`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: accountNumber, apiKey: userApiKey, command }),
      });
      if (!r.ok) throw new Error(await r.text());
      toast.success(`Sent: ${command}`);
    } catch (e: any) { toast.error(e.message); }
    setLoading(false);
  };

  if (!accountNumber || !userApiKey) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-6">
        <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Nova Version II</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
          You need an MT5 account number and API key to activate Nova.
        </p>
        <div className="grid gap-3 max-w-md">
          <input placeholder="MT5 Account Number" defaultValue={accountNumber}
                 onChange={(e) => localStorage.setItem('novaAccount', e.target.value)}
                 className="rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-white" />
          <input placeholder="API Key" defaultValue={userApiKey}
                 onChange={(e) => localStorage.setItem('novaApiKey', e.target.value)}
                 className="rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-white" />
          <button onClick={() => window.location.reload()}
                  className="px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm font-bold hover:bg-emerald-600">
            Save & Load
          </button>
        </div>
      </div>
    );
  }

  const s = status?.lastStatus;
  const isActive = s?.tradingEnabled;
  const connected = status?.secondsSincePoll !== null && status?.secondsSincePoll < 15;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-6">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Nova Version II</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">Grid bot · trailing pending · account {accountNumber}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-rose-500'}`} />
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase">
            {connected ? (isActive ? 'Active' : 'Connected') : 'Offline'}
          </span>
        </div>
      </div>

      {s && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40">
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

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
        <Num label="Orders" value={params.numberOfOrders} onChange={v => setParams({...params, numberOfOrders: v})} />
        <Num label="Entry (pts)" value={params.entryDistance} onChange={v => setParams({...params, entryDistance: v})} />
        <Num label="Step (pts)" value={params.stepDistance} onChange={v => setParams({...params, stepDistance: v})} />
        <Num label="Lot Size" value={params.lotSize} onChange={v => setParams({...params, lotSize: v})} step={0.01} />
        <Num label="Trail SL" value={params.trailingStopPoints} onChange={v => setParams({...params, trailingStopPoints: v})} />
        <Num label="Trail Pending" value={params.trailingPendingDistance} onChange={v => setParams({...params, trailingPendingDistance: v})} />
        <Num label="Trail Trigger" value={params.trailingTriggerProfitPoints} onChange={v => setParams({...params, trailingTriggerProfitPoints: v})} />
        <Num label="Max DD %" value={params.maxDrawdownPercent} onChange={v => setParams({...params, maxDrawdownPercent: v})} />
        <Num label="Magic" value={params.magicNumber} onChange={v => setParams({...params, magicNumber: v})} />
      </div>

      <div className="flex flex-wrap gap-2">
        <button onClick={saveParams} disabled={loading}
                className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700">
          Save Settings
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

      {!connected && (
        <p className="mt-3 text-xs text-rose-500">
          ⚠ EA hasn't polled recently — check Nova is attached on VPS with this API key, and URL whitelisted.
        </p>
      )}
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
      <input type="number" value={value} step={step}
             onChange={e => onChange(Number(e.target.value))}
             className="w-full mt-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-white" />
    </label>
  );
}
