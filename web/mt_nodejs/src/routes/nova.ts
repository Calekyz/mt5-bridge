import { Router, Request, Response } from 'express';

const router = Router();

interface NovaState {
  apiKey: string;
  params: any;
  lastStatus: any;
  lastPollAt: number | null;
}

const novaState = new Map<string, NovaState>();
const novaCommands = new Map<string, string>();

// ─── EA polls this every 5s ───
router.get('/poll', (req: Request, res: Response) => {
  const { account, apiKey, status } = req.query as {
    account?: string;
    apiKey?: string;
    status?: string;
  };

  if (!account || !apiKey) {
    return res.status(400).json({ error: 'account and apiKey required' });
  }

  const state = novaState.get(account);
  if (!state || state.apiKey !== apiKey) {
    return res.status(401).json({ error: 'invalid apiKey' });
  }

  try {
    state.lastStatus = JSON.parse(status || '{}');
  } catch (e) {
    // ignore malformed status
  }
  state.lastPollAt = Date.now();

  const command = novaCommands.get(account) || 'NONE';
  novaCommands.delete(account);

  const response: any = { command };
  if ((command === 'START' || command === 'RESTART') && state.params) {
    response.params = state.params;
  }
  res.json(response);
});

// ─── Save params ───
router.post('/settings', (req: Request, res: Response) => {
  const { account, apiKey, params } = req.body;
  if (!account || !apiKey) {
    return res.status(400).json({ error: 'missing fields' });
  }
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
  if (!state || state.apiKey !== apiKey) {
    return res.status(401).json({ error: 'invalid apiKey' });
  }
  novaCommands.set(account, command);
  res.json({ ok: true, command });
});

// ─── Read live status ───
router.get('/status', (req: Request, res: Response) => {
  const { account } = req.query as { account?: string };
  if (!account) {
    return res.status(400).json({ error: 'account required' });
  }
  const state = novaState.get(account);
  if (!state) {
    return res.json({ active: false });
  }
  res.json({
    active: true,
    lastStatus: state.lastStatus || null,
    lastPollAt: state.lastPollAt || null,
    secondsSincePoll: state.lastPollAt ? Math.floor((Date.now() - state.lastPollAt) / 1000) : null,
  });
});

// ─── Register account + apiKey (first-time setup) ───
router.post('/register', (req: Request, res: Response) => {
  const { account, apiKey } = req.body;
  if (!account || !apiKey) {
    return res.status(400).json({ error: 'missing fields' });
  }
  novaState.set(account, {
    apiKey,
    params: {},
    lastStatus: null,
    lastPollAt: null,
  });
  res.json({ ok: true });
});

export default router;
