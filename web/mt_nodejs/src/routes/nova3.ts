// @ts-nocheck
import { Router, Response } from 'express';
import axios from 'axios';
import { query } from '../db';
import { authMiddleware, AuthRequest } from '../auth';
import { requireEmailVerified } from '../middleware/requireEmailVerified';
import { fetchAccount } from '../services/SocketBridgeApi';

const router = Router();

// ─── Get user's VPS address ───
async function getUserVps(userId: number): Promise<string | null> {
  try {
    const r = await query(
      'SELECT vps_address FROM user_mt5_accounts WHERE user_id = $1 AND vps_address IS NOT NULL ORDER BY id DESC LIMIT 1',
      [userId]
    );
    return r.rows[0]?.vps_address || null;
  } catch { return null; }
}

// ─── Push one global to SocketBridgeEA ───
async function pushGlobal(baseUrl: string, name: string, value: any): Promise<boolean> {
  const clean = baseUrl.replace(/\/$/, '');
  try {
    await axios.post(
      `${clean}/v1/global/set`,
      { name, value: typeof value === 'boolean' ? (value ? 1 : 0) : value },
      { timeout: 5000, headers: { 'Content-Type': 'application/json' } }
    );
    return true;
  } catch (err: any) {
    console.error(`[nova push] ${name} → ${clean} failed: ${err.message}`);
    return false;
  }
}

// ─── PascalCase for global names (EA expects NovaV3_NumberOfOrders, not numberOfOrders) ───
function toPascalCase(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

// ─── Push all params in parallel ───
async function pushAllParams(baseUrl: string, params: Record<string, any>): Promise<number> {
  if (!params) return 0;
  const results = await Promise.all(
    Object.entries(params).map(([k, v]) => pushGlobal(baseUrl, `NovaV3_${toPascalCase(k)}`, v))
  );
  return results.filter(Boolean).length;
}

// ═══════════════════════════════════════════════════════════════
// USER-FACING
// ═══════════════════════════════════════════════════════════════

// ─── Get VPS info (used by frontend to show connection status) ───
router.get('/my-setup', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const vps = await getUserVps(userId);
    if (!vps) {
      res.status(400).json({ error: 'No VPS assigned to your account. Contact admin.' });
      return;
    }
    res.json({ vps });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Send command (START / STOP / CLOSE_ALL) ───
router.post('/command', authMiddleware, requireEmailVerified, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const { command, params } = req.body;

    if (!['START', 'STOP', 'CLOSE_ALL', 'RESTART'].includes(command)) {
      res.status(400).json({ error: 'invalid command' });
      return;
    }

    const vps = await getUserVps(userId);
    if (!vps) {
      res.status(400).json({ error: 'No VPS assigned to your account' });
      return;
    }

    if (command === 'START' || command === 'RESTART') {
      // Push params first
      if (params) await pushAllParams(vps, params);
      // Then enable
      const ok = await pushGlobal(vps, 'NovaV3_Enable', 1);
      if (!ok) {
        res.status(502).json({ error: 'VPS unreachable — check EA is running on VPS' });
        return;
      }
      res.json({ ok: true, command });
      return;
    }

    if (command === 'STOP') {
      const ok = await pushGlobal(vps, 'NovaV3_Enable', 0);
      if (!ok) {
        res.status(502).json({ error: 'VPS unreachable' });
        return;
      }
      res.json({ ok: true, command });
      return;
    }

    if (command === 'CLOSE_ALL') {
      const ok = await pushGlobal(vps, 'NovaV3_CloseAll', 1);
      if (!ok) {
        res.status(502).json({ error: 'VPS unreachable' });
        return;
      }
      res.json({ ok: true, command });
      return;
    }
  } catch (err: any) {
    console.error('[nova command]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Save settings (push params only, no enable) ───
router.post('/settings', authMiddleware, requireEmailVerified, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const { params } = req.body;
    if (!params) {
      res.status(400).json({ error: 'params required' });
      return;
    }
    const vps = await getUserVps(userId);
    if (!vps) {
      res.status(400).json({ error: 'No VPS assigned' });
      return;
    }
    const pushed = await pushAllParams(vps, params);
    res.json({ ok: true, pushed });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Live status (account data from VPS) ───
router.get('/status', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const vps = await getUserVps(userId);
    if (!vps) {
      res.json({ active: false, vps: null, error: 'No VPS assigned' });
      return;
    }

    try {
      const account: any = await fetchAccount(vps);
      res.json({
        active: true,
        vps,
        secondsSincePoll: 2,
        account: {
          login: account.login,
          balance: account.balance,
          equity: account.equity,
          profit: (account.equity || 0) - (account.balance || 0),
          margin: account.margin,
          freeMargin: account.free_margin,
          currency: account.currency,
        },
      });
    } catch (err: any) {
      res.json({ active: false, vps, error: 'VPS unreachable: ' + err.message });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
