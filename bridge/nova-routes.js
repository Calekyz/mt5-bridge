const express = require('express');
const router = express.Router();

const novaState = new Map();    // account -> { apiKey, params, lastStatus, lastPollAt }
const novaCommands = new Map(); // account -> pending command

// EA polls every 5s
router.get('/poll', (req, res) => {
  const { account, apiKey, status } = req.query;
  if (!account || !apiKey) return res.status(400).json({ error: 'account and apiKey required' });

  const state = novaState.get(account);
  if (!state || state.apiKey !== apiKey) return res.status(401).json({ error: 'invalid apiKey' });

  try { state.lastStatus = JSON.parse(status || '{}'); } catch (e) {}
  state.lastPollAt = Date.now();

  const command = novaCommands.get(account) || 'NONE';
  novaCommands.delete(account);

  const response = { command };
  if ((command === 'START' || command === 'RESTART') && state.params) response.params = state.params;
  res.json(response);
});

// Save params
router.post('/settings', (req, res) => {
  const { account, apiKey, params } = req.body;
  if (!account || !apiKey) return res.status(400).json({ error: 'missing fields' });
  const state = novaState.get(account) || {};
  state.apiKey = apiKey;
  state.params = params;
  novaState.set(account, state);
  res.json({ ok: true });
});

// Send command
router.post('/command', (req, res) => {
  const { account, apiKey, command } = req.body;
  if (!['START','STOP','CLOSE_ALL','RESTART'].includes(command))
    return res.status(400).json({ error: 'invalid command' });
  const state = novaState.get(account);
  if (!state || state.apiKey !== apiKey) return res.status(401).json({ error: 'invalid apiKey' });
  novaCommands.set(account, command);
  res.json({ ok: true, command });
});

// Get status
router.get('/status', (req, res) => {
  const { account } = req.query;
  const state = novaState.get(account);
  if (!state) return res.json({ active: false });
  res.json({
    active: true,
    lastStatus: state.lastStatus || null,
    lastPollAt: state.lastPollAt || null,
    secondsSincePoll: state.lastPollAt ? Math.floor((Date.now() - state.lastPollAt) / 1000) : null,
  });
});

// Register
router.post('/register', (req, res) => {
  const { account, apiKey } = req.body;
  if (!account || !apiKey) return res.status(400).json({ error: 'missing fields' });
  novaState.set(account, { apiKey, params: {}, lastPollAt: null });
  res.json({ ok: true });
});

module.exports = router;
