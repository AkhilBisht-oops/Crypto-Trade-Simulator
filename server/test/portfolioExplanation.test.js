const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const { config } = require('../src/config');
const { explainPortfolio } = require('../src/services/portfolioExplanation.service');
const { portfolioService } = require('../src/services/portfolio.service');
const portfolioRoutes = require('../src/routes/portfolio.routes');
const { generateToken } = require('../src/utils/jwt');

const portfolio = {
  totalValue: 10000,
  cashBalance: 3000,
  totalPnl: -150,
  holdings: [
    { symbol: 'ETHUSDT', currentValue: 1000 },
    { symbol: 'BTCUSDT', currentValue: 6000 },
  ],
};

function useKey(t, key) {
  const previous = config.openaiApiKey;
  config.openaiApiKey = key;
  t.after(() => { config.openaiApiKey = previous; });
}

test('cash-only accounts bypass the provider even with AI enabled', async (t) => {
  useKey(t, 'test');
  const fetch = t.mock.method(global, 'fetch');
  const result = await explainPortfolio({ cashBalance: 7250, holdings: [] });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(result.source, 'calculated');
  assert.match(result.explanation, /\$7,250\.00 is all in cash/);
});

test('AI receives a cash-inclusive allocation and a precomputed whole-account drop', async (t) => {
  useKey(t, 'test');
  const message = 'Your simulated portfolio holds BTC.';
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: message } }],
  }));
  const result = await explainPortfolio(portfolio);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/chat/completions');
  const facts = JSON.parse(JSON.parse(options.body).messages[1].content);
  assert.deepEqual(facts, {
    largestHolding: 'BTC', percentOfWholeAccount: 60, totalUnrealizedPnlUsd: -150,
    scenario: { coinPriceDropPct: 5, otherPricesUnchanged: true, wholeAccountDropPct: 3 },
  });
  assert.equal(result.source, 'ai');
  assert.equal(result.explanation, message);
  assert.ok(Number.isFinite(Date.parse(result.snapshotAt)));
});

test('missing keys and unavailable AI return the same calculated snapshot', async (t) => {
  useKey(t, '');
  const fetch = t.mock.method(global, 'fetch', async () => new Response(null, { status: 503 }));
  const local = await explainPortfolio(portfolio);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(local.source, 'calculated');
  assert.match(local.explanation, /BTC makes up about 60%/);
  assert.match(local.explanation, /-\$150\.00/);
  assert.match(local.explanation, /drop by about 3%/);
  config.openaiApiKey = 'test';
  const unavailable = await explainPortfolio(portfolio);
  assert.equal(unavailable.source, 'calculated');
  assert.equal(unavailable.explanation, local.explanation);
});

test('exhausting the shared provider budget keeps calculated summaries available', async (t) => {
  useKey(t, 'test');
  const previousLimit = config.openaiDailyLimit;
  config.openaiDailyLimit = 0;
  t.after(() => { config.openaiDailyLimit = previousLimit; });
  const fetch = t.mock.method(global, 'fetch');
  const result = await explainPortfolio(portfolio);
  assert.equal(result.source, 'calculated');
  assert.equal(fetch.mock.callCount(), 0);
});

test('the explanation route uses the signed-in account and ignores client-supplied portfolio data', async (t) => {
  const lookup = t.mock.method(portfolioService, 'getPortfolio', async () => ({ holdings: [], cashBalance: 42 }));
  const app = express();
  app.use(express.json(), portfolioRoutes);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/explain`;
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal(lookup.mock.callCount(), 0);

  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${generateToken({ userId: 'owner' })}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'other', cashBalance: 100000 }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(lookup.mock.calls[0].arguments, ['owner']);
  assert.match((await response.json()).data.explanation, /\$42\.00/);
});
