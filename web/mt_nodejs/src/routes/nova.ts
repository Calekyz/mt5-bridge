import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import axios from 'axios';
import { query } from '../db';
import { fetchAccount } from '../services/SocketBridgeApi';
import { authMiddleware, AuthRequest } from '../auth';

const router = Router();

// In-memory command queue (short-lived: consumed on next poll)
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
    // NEW: persistent status table
    await query(`
      CREATE TABLE IF NOT EXISTS nova_status (
        account VARCHAR(50) PRIMARY KEY,
        last_status JSONB,
        last_poll_at TIMESTAMP DEFAULT NOW()
      )
    `);
    migrated = true;
  } catch (e: any) {
    console.error('[nova ensureSchema]', e.message);
  }
}

async function getUserLogin(userId: number): Promise<string | null> {
  try {
    // 1. admin-assigned login (usually NULL if admin only set VPS)
    const r1 = await query(
      'SELECT login FROM user_mt5_accounts WHERE user_id = $1 AND login IS NOT NULL ORDER BY id DESC LIMIT 1',
      [userId]
    );
    if (r1.rows[0]?.login) return String(r1.rows[0].login);

    // 2. user-entered MT5 details (from /mt5-details page — usually empty too)
    const r2 = await query(
      'SELECT mt5_login FROM user_mt5_details WHERE user_id = $1 ORDER BY id DESC LIMIT 1',
      [userId]
    );
    if (r2.rows[0]?.mt5_login) return String(r2.rows[0].mt5_login);

    // 3. NEW: auto-discover from VPS bridge /v1/account
    // (works whenever SocketBridgeEA is running — same prerequisite as NOVA/SMC)
    const vpsR = await query(
      'SELECT vps_address FROM user_mt5_accounts WHERE user_id = $1 AND vps_address IS NOT NULL ORDER BY id DESC LIMIT 1',
      [userId]
    );
    const vpsAddress = vpsR.rows[0]?.vps_address;
    if (vpsAddress) {
      try {
        const account: any = await fetchAccount(vpsAddress);
        const login = account?.login ?? account?.data?.login;
        if (login) {
          // Persist so future calls skip VPS
          await query(
            'UPDATE user_mt5_accounts SET login = $1 WHERE user_id = $2',
            [String(login), userId]
          );
          console.log('[nova] auto-discovered MT5 login', login, 'from VPS', vpsAddress);
          return String(login);
        }
      } catch (e: any) {
        console.error('[nova] VPS auto-discover failed:', e.message);
      }
    }

    return null;
  } catch (e: any) {
    console.error('[nova getUserLogin]', e.message);
    return null;
  }
}

async function getUserVps(userId: number): Promise<string | null> {
  try {
    const r = await query(
      'SELECT vps_address FROM user_mt5_accounts WHERE user_id = $1 AND vps_address IS NOT NULL ORDER BY id DESC LIMIT 1',
      [userId]
    );
    return r.rows[0]?.vps_address || null;
  } catch { return null; }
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

// Push command to VPS bridge EA (like NOVA/SMC do)
async function pushToVps(vpsAddress: string | null, command: string, params: any): Promise<boolean> {
  if (!vpsAddress) return false;
  const cleanBase = vpsAddress.replace(/\/$/, '');
  try {
    // Set NovaV2_Enable global
    await axios.post(`${cleanBase}/v1/global/set`, {
      name: 'NovaV2_Enable',
      value: (command === 'START' || command === 'RESTART') ? 1 : 0
    }, { timeout: 3000 });

    // Push params if starting
    if ((command === 'START' || command === 'RESTART') && params) {
      for (const [k, v] of Object.entries(params)) {
        await axios.post(`${cleanBase}/v1/global/set`, {
          name: `NovaV2_${k}`, value: v
        }, { timeout: 3000 });
      }
    }
    console.log(`[nova push] ${command} → ${cleanBase}`);
    return true;
  } catch (err: any) {
    console.error(`[nova push] failed: ${err.message}`);
    return false;
  }
}

// ═══════════════════════════════════════════════════════════════
// USER-FACING (JWT)
// ═══════════════════════════════════════════════════════════════

router.get('/my-setup', authMiddleware, async (req: AuthRequest, res) => {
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

// ─── MANUAL ACCOUNT OVERRIDE (used when auto-discovery fails) ───
router.post('/set-account', authMiddleware, async (req: AuthRequest, res) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const { login } = req.body || {};
    if (!login || String(login).trim() === '') {
      res.status(400).json({ error: 'login is required' });
      return;
    }
    const cleanLogin = String(login).trim();

    // Upsert user_mt5_accounts.login
    const existing = await query(
      'SELECT id FROM user_mt5_accounts WHERE user_id = $1',
      [userId]
    );
    if (existing.rows.length > 0) {
      await query(
        'UPDATE user_mt5_accounts SET login = $1 WHERE user_id = $2',
        [cleanLogin, userId]
      );
    } else {
      await query(
        'INSERT INTO user_mt5_accounts (user_id, label, login) VALUES ($1, $2, $3)',
        [userId, req.user!.email, cleanLogin]
      );
    }

    // Get or create api key
    const keyRow = await query(
      'SELECT api_key FROM nova_api_keys WHERE user_id = $1 AND mt5_login = $2',
      [userId, cleanLogin]
    );
    let apiKey: string;
    if (keyRow.rows[0]?.api_key) {
      apiKey = keyRow.rows[0].api_key;
    } else {
      apiKey = 'nova-' + crypto.randomBytes(16).toString('hex');
      await query(
        'INSERT INTO nova_api_keys (user_id, mt5_login, api_key) VALUES ($1, $2, $3)',
        [userId, cleanLogin, apiKey]
      );
    }

    res.json({ account: cleanLogin, apiKey });
  } catch (err: any) {
    console.error('[nova set-account]', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.post('/rotate-key', authMiddleware, async (req: AuthRequest, res) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const newKey = 'nova-' + crypto.randomBytes(16).toString('hex');
    const upd = await query(
      'UPDATE nova_api_keys SET api_key = $1, updated_at = NOW() WHERE user_id = $2 RETURNING mt5_login',
      [newKey, userId]
    );
    if (upd.rows[0]) {
      res.json({ ok: true, apiKey: newKey, account: upd.rows[0].mt5_login });
      return;
    }
    const login = await getUserLogin(userId);
    if (!login) { res.status(400).json({ error: 'No MT5 account' }); return; }
    await query(
      'INSERT INTO nova_api_keys (user_id, mt5_login, api_key) VALUES ($1, $2, $3)',
      [userId, login, newKey]
    );
    res.json({ ok: true, apiKey: newKey, account: login });
  } catch (err: any) {
    console.error('[nova rotate-key]', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.post('/command', authMiddleware, async (req: AuthRequest, res) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const { command, params } = req.body;
    if (!['START', 'STOP', 'CLOSE_ALL', 'RESTART', 'UPDATE_PARAMS'].includes(command)) {
      res.status(400).json({ error: 'invalid command' });
      return;
    }
    const login = await getUserLogin(userId);
    if (!login) { res.status(400).json({ error: 'No MT5 account' }); return; }

    // Queue for EA polling (existing pull model)
    novaCommands.set(login, command);

    // ALSO push to VPS via SocketBridgeEA (like NOVA/SMC)
    const vps = await getUserVps(userId);
    const pushed = await pushToVps(vps, command, params);

    res.json({ ok: true, command, account: login, pushed, vps_reachable: !!vps && pushed });
  } catch (err: any) {
    console.error('[nova command]', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.post('/settings', authMiddleware, async (req: AuthRequest, res) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const { params } = req.body;
    const login = await getUserLogin(userId);
    if (!login) { res.status(400).json({ error: 'No MT5 account' }); return; }

    // Push params to VPS if reachable
    const vps = await getUserVps(userId);
    if (vps && params) {
      const cleanBase = vps.replace(/\/$/, '');
      for (const [k, v] of Object.entries(params)) {
        try {
          await axios.post(`${cleanBase}/v1/global/set`,
            { name: `NovaV2_${k}`, value: v }, { timeout: 2000 });
        } catch {}
      }
    }
    res.json({ ok: true });
  } catch (err: any) {
    console.error('[nova settings]', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.get('/whoami', authMiddleware, async (req: AuthRequest, res) => {
  await ensureSchema();
  try {
    const userId = req.user!.id;
    const accounts = await query(
      'SELECT id, login, vps_address, label FROM user_mt5_accounts WHERE user_id = $1',
      [userId]
    );
    const details = await query(
      'SELECT mt5_login FROM user_mt5_details WHERE user_id = $1',
      [userId]
    );
    const keys = await query(
      'SELECT mt5_login, created_at, updated_at FROM nova_api_keys WHERE user_id = $1',
      [userId]
    );
    res.json({ user: req.user, mt5_accounts: accounts.rows, mt5_details: details.rows, nova_keys: keys.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// EA-FACING (apiKey)
// ═══════════════════════════════════════════════════════════════

router.get('/poll', async (req: Request, res: Response) => {
  await ensureSchema();
  const account = String(req.query.account || '');
  const apiKey = String(req.query.apiKey || '');
  const status = req.query.status as string | undefined;
  if (!account || !apiKey) { res.status(400).json({ error: 'account and apiKey required' }); return; }
  if (!(await validateKey(account, apiKey))) { res.status(401).json({ error: 'invalid credentials' }); return; }

  let parsedStatus: any = {};
  try { parsedStatus = JSON.parse(status || '{}'); } catch {}

  // Persist status to DB (survives Render restarts)
  try {
    await query(`
      INSERT INTO nova_status (account, last_status, last_poll_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (account) DO UPDATE SET last_status = $2::jsonb, last_poll_at = NOW()
    `, [account, JSON.stringify(parsedStatus)]);
  } catch (e: any) {
    console.error('[nova poll status persist]', e.message);
  }

  const command = novaCommands.get(account) || 'NONE';
  novaCommands.delete(account);

  const response: any = { command };
  if ((command === 'START' || command === 'RESTART')) {
    response.params = parsedStatus?.params || undefined;
  }
  res.json(response);
});

router.get('/status', async (req: Request, res: Response) => {
  await ensureSchema();
  const account = String(req.query.account || '');
  if (!account) { res.status(400).json({ error: 'account required' }); return; }

  try {
    const r = await query(
      'SELECT last_status, last_poll_at FROM nova_status WHERE account = $1',
      [account]
    );
    if (r.rows.length === 0) { res.json({ active: false }); return; }
    const row = r.rows[0];
    const pollTime = new Date(row.last_poll_at).getTime();
    res.json({
      active: true,
      lastStatus: row.last_status,
      lastPollAt: pollTime,
      secondsSincePoll: Math.floor((Date.now() - pollTime) / 1000),
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
