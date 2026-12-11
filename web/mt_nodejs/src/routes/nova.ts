import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { query } from '../db';
import { authMiddleware, AuthRequest } from '../auth';

const router = Router();

// ─── In-memory: only transient state (status cache + command queue) ───
// API keys are in the DB (nova_api_keys). This survives restarts.
const novaStatus = new Map<string, { lastStatus: any; lastPollAt: number }>();
const novaCommands = new Map<string, string>();

let migrated = false;
async function ensureSchema(): Promise<void> {
  if (migrated) return;
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS nova_api_keys (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        mt5_login VARCHAR(50) NOT NULL,
        api_key VARCHAR(100) NOT NULL UNIQUE,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    await query(`
      CREATE UNIQUE INDEX IF NOT EXISTS nova_api_keys_user_login
      ON nova_api_keys(user_id, mt5_login)
    `);
    migrated = true;
  } catch (e: any) {
    console.error('[nova ensureSchema]', e.message);
  }
}

async function getUserLogin(userId: number): Promise<string | null> {
  try {
    // 1. Try admin-assigned login from user_mt5_accounts (may be NULL)
    const r1 = await query(
      'SELECT login FROM user_mt5_accounts WHERE user_id = $1 AND login IS NOT NULL ORDER BY id DESC LIMIT 1',
      [userId]
    );
    if (r1.rows[0]?.login) return String(r1.rows[0].login);

    // 2. Fall back to user-entered MT5 login from user_mt5_details
    const r2 = await query(
      'SELECT mt5_login FROM user_mt5_details WHERE user_id = $1 ORDER BY id DESC LIMIT 1',
      [userId]
    );
    if (r2.rows[0]?.mt5_login) return String(r2.rows[0].mt5_login);

    return null;
  } catch (e: any) {
    console.error('[nova getUserLogin]', e.message);
    return null;
  }
}

async function validateKey(account: string, apiKey: string): Promise<boolean> {
  try {
    const r = await query(
      'SELECT 1 FROM nova_api_keys WHERE mt5_login = $1 AND api_key = $2',
      [account, apiKey]
    );
    return r.rows.length > 0;
  } catch { return false; }
}

// ════════════════════════════════════════════════════════════════
// JWT-GATED (user-facing UI)
// ════════════════════════════════════════════════════════════════

router.get('/my-setup', authMiddleware, async (req: AuthRequest, res: Response) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const login = await getUserLogin(userId);
    if (!login) {
      res.status(400).json({
        error: 'No MT5 account found. Add your MT5 credentials in the MT5 Details page, or ask admin to set up your VPS.',
      });
      return;
    }
    const existing = await query(
      'SELECT api_key FROM nova_api_keys WHERE user_id = $1 AND mt5_login = $2',
      [userId, login]
    );
    let apiKey: string;
    if (existing.rows[0]?.api_key) {
      apiKey = existing.rows[0].api_key;
    } else {
      apiKey = 'nova-' + crypto.randomBytes(16).toString('hex');
      await query(
        'INSERT INTO nova_api_keys (user_id, mt5_login, api_key) VALUES ($1, $2, $3)',
        [userId, login, apiKey]
      );
    }
    res.json({ account: login, apiKey });
  } catch (err: any) {
    console.error('[nova my-setup]', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.post('/rotate-key', authMiddleware, async (req: AuthRequest, res: Response) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const newKey = 'nova-' + crypto.randomBytes(16).toString('hex');
    const upd = await query(
      `UPDATE nova_api_keys SET api_key = $1, updated_at = NOW()
       WHERE user_id = $2 RETURNING mt5_login`,
      [newKey, userId]
    );
    if (upd.rows[0]) {
      const login = upd.rows[0].mt5_login;
      novaStatus.delete(login);
      novaCommands.delete(login);
      res.json({ ok: true, apiKey: newKey, account: login });
      return;
    }
    const login = await getUserLogin(userId);
    if (!login) {
      res.status(400).json({ error: 'No MT5 account linked' });
      return;
    }
    await query(
      'INSERT INTO nova_api_keys (user_id, mt5_login, api_key) VALUES ($1, $2, $3)',
      [userId, login, newKey]
    );
    novaStatus.delete(login);
    novaCommands.delete(login);
    res.json({ ok: true, apiKey: newKey, account: login });
  } catch (err: any) {
    console.error('[nova rotate-key]', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Send command — MUST use JWT (not apiKey). Frontend calls this.
router.post('/command', authMiddleware, async (req: AuthRequest, res: Response) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const { command, params } = req.body;
    if (!['START', 'STOP', 'CLOSE_ALL', 'RESTART', 'UPDATE_PARAMS'].includes(command)) {
      res.status(400).json({ error: 'invalid command' });
      return;
    }
    const login = await getUserLogin(userId);
    if (!login) {
      res.status(400).json({ error: 'No MT5 account linked' });
      return;
    }
    if (params && typeof params === 'object') {
      const s = novaStatus.get(login) || { lastStatus: {}, lastPollAt: 0 };
      s.lastStatus = { ...s.lastStatus, params };
      novaStatus.set(login, s);
    }
    novaCommands.set(login, command);
    res.json({ ok: true, command, account: login });
  } catch (err: any) {
    console.error('[nova command]', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.post('/settings', authMiddleware, async (req: AuthRequest, res: Response) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const { params } = req.body;
    const login = await getUserLogin(userId);
    if (!login) {
      res.status(400).json({ error: 'No MT5 account linked' });
      return;
    }
    const s = novaStatus.get(login) || { lastStatus: {}, lastPollAt: 0 };
    s.lastStatus = { ...s.lastStatus, params };
    novaStatus.set(login, s);
    res.json({ ok: true });
  } catch (err: any) {
    console.error('[nova settings]', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.get('/whoami', authMiddleware, async (req: AuthRequest, res: Response) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const accounts = await query(
      'SELECT id, login, vps_address, label FROM user_mt5_accounts WHERE user_id = $1',
      [userId]
    );
    const keys = await query(
      'SELECT mt5_login, created_at, updated_at FROM nova_api_keys WHERE user_id = $1',
      [userId]
    );
    res.json({ user: req.user, mt5_accounts: accounts.rows, nova_keys: keys.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════
// EA-FACING (apiKey, no JWT — EA can't authenticate with JWT)
// ════════════════════════════════════════════════════════════════

router.get('/poll', async (req: Request, res: Response) => {
  await ensureSchema();
  const account = String(req.query.account || '');
  const apiKey = String(req.query.apiKey || '');
  const status = req.query.status as string | undefined;
  if (!account || !apiKey) {
    res.status(400).json({ error: 'account and apiKey required' });
    return;
  }
  if (!(await validateKey(account, apiKey))) {
    res.status(401).json({ error: 'invalid credentials' });
    return;
  }
  const s = novaStatus.get(account) || { lastStatus: null, lastPollAt: 0 };
  try { s.lastStatus = JSON.parse(status || '{}'); } catch {}
  s.lastPollAt = Date.now();
  novaStatus.set(account, s);

  const command = novaCommands.get(account) || 'NONE';
  novaCommands.delete(account);

  const response: any = { command };
  if ((command === 'START' || command === 'RESTART') && s.lastStatus?.params) {
    response.params = s.lastStatus.params;
  }
  res.json(response);
});

router.get('/status', async (req: Request, res: Response) => {
  const account = String(req.query.account || '');
  if (!account) {
    res.status(400).json({ error: 'account required' });
    return;
  }
  const s = novaStatus.get(account);
  if (!s) {
    res.json({ active: false });
    return;
  }
  res.json({
    active: true,
    lastStatus: s.lastStatus || null,
    lastPollAt: s.lastPollAt || null,
    secondsSincePoll: s.lastPollAt ? Math.floor((Date.now() - s.lastPollAt) / 1000) : null,
  });
});

export default router;
