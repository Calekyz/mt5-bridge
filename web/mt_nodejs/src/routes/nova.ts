import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { query } from '../db';
import { authMiddleware, AuthRequest } from '../auth';

const router = Router();

interface NovaState {
  apiKey: string;
  params: any;
  lastStatus: any;
  lastPollAt: number | null;
}

const novaState = new Map<string, NovaState>();
const novaCommands = new Map<string, string>();

// Deterministic api key per user (same every time, no DB needed)
function deriveApiKey(userId: number | string): string {
  const hash = crypto.createHash('sha256').update(`nova-v1:${userId}`).digest('hex');
  return 'nova-' + hash.slice(0, 32);
}

// Fetch user's MT5 account login from user_mt5_accounts.
// Column is `login` — confirmed via Others.ts:17 SELECT login, password, server, mt5_port
async function getUserAccount(userId: number): Promise<{ login: string; vps: string | null } | null> {
  try {
    const result = await query(
      'SELECT login, vps_address FROM user_mt5_accounts WHERE user_id = $1 ORDER BY id DESC LIMIT 1',
      [userId]
    );
    const row = result.rows[0];
    if (!row || !row.login) return null;
    return { login: String(row.login), vps: row.vps_address || null };
  } catch (e: any) {
    console.error('[nova getUserAccount]', e.message);
    return null;
  }
}

// ─── AUTO-SETUP for logged-in user ───
router.get('/my-setup', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    if (!userId) return res.status(401).json({ error: 'unauthorized' });

    const info = await getUserAccount(userId);
    if (!info) {
      return res.status(400).json({
        error: 'No MT5 account linked to your user. Admin must assign your VPS + account first.',
        userId,
      });
    }

    const apiKey = deriveApiKey(userId);

    // Auto-register/refresh state
    const existing = novaState.get(info.login) || ({} as NovaState);
    existing.apiKey = apiKey;
    novaState.set(info.login, existing);

    res.json({
      account: info.login,
      apiKey,
      vps: info.vps,
      userId,
    });
  } catch (err: any) {
    console.error('[nova my-setup]', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── DIAGNOSTIC: dump raw row for logged-in user ───
router.get('/whoami', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const result = await query(
      'SELECT * FROM user_mt5_accounts WHERE user_id = $1',
      [userId]
    );
    res.json({
      user: req.user,
      row_count: result.rows.length,
      rows: result.rows,
      derived_api_key: deriveApiKey(userId),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── EA polls every 5s ───
router.get('/poll', (req: Request, res: Response) => {
  const { account, apiKey, status } = req.query as {
    account?: string; apiKey?: string; status?: string;
  };
  if (!account || !apiKey) return res.status(400).json({ error: 'account and apiKey required' });

  const state = novaState.get(account);
  if (!state || state.apiKey !== apiKey) return res.status(401).json({ error: 'invalid apiKey' });

  try { state.lastStatus = JSON.parse(status || '{}'); } catch (e) {}
  state.lastPollAt = Date.now();

  const command = novaCommands.get(account) || 'NONE';
  novaCommands.delete(account);

  const response: any = { command };
  if ((command === 'START' || command === 'RESTART') && state.params) response.params = state.params;
  res.json(response);
});

// ─── Save params ───
router.post('/settings', (req: Request, res: Response) => {
  const { account, apiKey, params } = req.body;
  if (!account || !apiKey) return res.status(400).json({ error: 'missing fields' });
  const state = novaState.get(account) || ({} as NovaState);
  state.apiKey = apiKey;
  state.params = params;
  novaState.set(account, state);
  res.json({ ok: true });
});

// ─── Send command ───
router.post('/command', (req: Request, res: Response) => {
  const { account, apiKey, command } = req.body;
  if (!['START', 'STOP', 'CLOSE_ALL', 'RESTART', 'UPDATE_PARAMS'].includes(command)) {
    return res.status(400).json({ error: 'invalid command' });
  }
  const state = novaState.get(account);
  if (!state || state.apiKey !== apiKey) return res.status(401).json({ error: 'invalid apiKey' });
  novaCommands.set(account, command);
  res.json({ ok: true, command });
});

// ─── Live status ───
router.get('/status', (req: Request, res: Response) => {
  const { account } = req.query as { account?: string };
  if (!account) return res.status(400).json({ error: 'account required' });
  const state = novaState.get(account);
  if (!state) return res.json({ active: false });
  res.json({
    active: true,
    lastStatus: state.lastStatus || null,
    lastPollAt: state.lastPollAt || null,
    secondsSincePoll: state.lastPollAt ? Math.floor((Date.now() - state.lastPollAt) / 1000) : null,
  });
});

// ─── Legacy register ───
router.post('/register', (req: Request, res: Response) => {
  const { account, apiKey } = req.body;
  if (!account || !apiKey) return res.status(400).json({ error: 'missing fields' });
  const existing = novaState.get(account) || ({} as NovaState);
  existing.apiKey = apiKey;
  novaState.set(account, existing);
  res.json({ ok: true });
});

export default router;
