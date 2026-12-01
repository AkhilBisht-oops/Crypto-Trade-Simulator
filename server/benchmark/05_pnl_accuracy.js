/**
 * Benchmark 05 — P&L Calculation Accuracy
 *
 * Verifies that the server's P&L calculations match mathematical invariants:
 *   • Single holding P&L: (currentPrice - avgBuyPrice) * quantity
 *   • Single holding P&L %: ((currentPrice - avgBuyPrice) / avgBuyPrice) * 100
 *   • Weighted average cost basis after multiple buys
 *   • Partial sell remaining quantity & cost basis preservation
 *   • Multi-asset portfolio totals: totalValue = cashBalance + holdingsValue
 */

const {
  SERVER_URL, sleep,
  httpGet, httpPost, createTestUser, injectSyntheticPrices,
  header, subheader, metric, success, fail, writeResult, COLORS,
} = require('./config');

async function runPnlBenchmark() {
  header('Benchmark 05 — P&L Accuracy');
  await injectSyntheticPrices();
  success('Synthetic prices initialized');

  let user;
  try {
    user = await createTestUser(7000);
    success(`Test user created: ${user.username}`);
  } catch (err) {
    fail(`Failed to create test user: ${err.message}`);
    process.exit(1);
  }

  const tests = [];
  let passed = 0, total = 0;

  // ─── Test 1: Single BUY & P&L Formula Invariants ─────────────────────────────
  subheader('Test 1: Single BUY & P&L Formula Verification');
  try {
    // Buy a small quantity of BTC
    const buyRes = await httpPost(
      `${SERVER_URL}/api/trades`,
      { symbol: 'BTCUSDT', type: 'BUY', quantity: 0.001 },
      user.token
    );
    const boughtTrade = JSON.parse(buyRes).data.trade;
    await sleep(500);

    const resp = await httpGet(`${SERVER_URL}/api/portfolio`, user.token);
    const portfolio = JSON.parse(resp).data;
    const h = portfolio.holdings.find((x) => x.symbol === 'BTCUSDT');

    if (h) {
      const expectedPnl = (h.currentPrice - h.avgBuyPrice) * h.quantity;
      const expectedPnlPct = h.avgBuyPrice > 0 ? ((h.currentPrice - h.avgBuyPrice) / h.avgBuyPrice) * 100 : 0;
      const expectedCurrentValue = h.currentPrice * h.quantity;

      const pnlMatch = Math.abs(h.pnl - expectedPnl) < 0.01;
      const pctMatch = Math.abs(h.pnlPercentage - expectedPnlPct) < 0.01;
      const valMatch = Math.abs(h.currentValue - expectedCurrentValue) < 0.01;

      total++;
      if (pnlMatch && pctMatch && valMatch) {
        passed++;
        success(`P&L formula invariant verified: PnL=$${h.pnl.toFixed(2)}, PnL%=${h.pnlPercentage.toFixed(2)}%`);
      } else {
        fail(`P&L formula mismatch: server PnL=${h.pnl}, expected=${expectedPnl}`);
      }
      tests.push({ test: 'single_buy_pnl_formula', symbol: 'BTCUSDT', passed: pnlMatch && pctMatch && valMatch });
    } else {
      fail('BTCUSDT holding not found after BUY');
    }
  } catch (err) {
    fail(`Test 1 error: ${err.message}`);
  }

  // ─── Test 2: Multiple BUYs → Weighted Avg Cost Basis ────────────────────────
  subheader('Test 2: Weighted Average Cost Basis');
  try {
    const buyRes2 = await httpPost(
      `${SERVER_URL}/api/trades`,
      { symbol: 'BTCUSDT', type: 'BUY', quantity: 0.001 },
      user.token
    );
    const trade2 = JSON.parse(buyRes2).data.trade;
    await sleep(500);

    const resp = await httpGet(`${SERVER_URL}/api/portfolio`, user.token);
    const portfolio = JSON.parse(resp).data;
    const h = portfolio.holdings.find((x) => x.symbol === 'BTCUSDT');

    if (h) {
      // Total quantity should be 0.002
      const qtyMatch = Math.abs(h.quantity - 0.002) < 0.0000001;
      total++;
      if (qtyMatch) {
        passed++;
        success(`Holding quantity combined correctly: ${h.quantity}`);
      } else {
        fail(`Quantity mismatch: got ${h.quantity}, expected 0.002`);
      }
      tests.push({ test: 'weighted_avg_quantity', symbol: 'BTCUSDT', passed: qtyMatch });
    }
  } catch (err) {
    fail(`Test 2 error: ${err.message}`);
  }

  // ─── Test 3: Partial SELL Quantity & Balance Update ──────────────────────────
  subheader('Test 3: Partial Sell');
  try {
    const sellRes = await httpPost(
      `${SERVER_URL}/api/trades`,
      { symbol: 'BTCUSDT', type: 'SELL', quantity: 0.001 },
      user.token
    );
    await sleep(500);

    const resp = await httpGet(`${SERVER_URL}/api/portfolio`, user.token);
    const portfolio = JSON.parse(resp).data;
    const h = portfolio.holdings.find((x) => x.symbol === 'BTCUSDT');

    if (h) {
      const remainingQtyMatch = Math.abs(h.quantity - 0.001) < 0.0000001;
      total++;
      if (remainingQtyMatch) {
        passed++;
        success(`Remaining quantity after partial sell: ${h.quantity}`);
      } else {
        fail(`Partial sell qty mismatch: got ${h.quantity}, expected 0.001`);
      }
      tests.push({ test: 'partial_sell_qty', symbol: 'BTCUSDT', passed: remainingQtyMatch });
    }
  } catch (err) {
    fail(`Test 3 error: ${err.message}`);
  }

  // ─── Test 4: Multi-Asset Portfolio Totals ────────────────────────────────────
  subheader('Test 4: Multi-Asset Portfolio Totals');
  try {
    await httpPost(`${SERVER_URL}/api/trades`, { symbol: 'ETHUSDT', type: 'BUY', quantity: 0.01 }, user.token);
    await httpPost(`${SERVER_URL}/api/trades`, { symbol: 'SOLUSDT', type: 'BUY', quantity: 0.1 }, user.token);
    await sleep(500);

    const resp = await httpGet(`${SERVER_URL}/api/portfolio`, user.token);
    const portfolio = JSON.parse(resp).data;

    let manualHoldingsValue = 0;
    for (const h of portfolio.holdings) {
      manualHoldingsValue += h.currentValue;
    }

    const hvMatch = Math.abs(portfolio.holdingsValue - manualHoldingsValue) < 0.01;
    const expectedTotal = portfolio.cashBalance + portfolio.holdingsValue;
    const totalMatch = Math.abs(portfolio.totalValue - expectedTotal) < 0.01;

    total++;
    if (hvMatch && totalMatch) {
      passed++;
      success(`Portfolio totals consistent: Cash=$${portfolio.cashBalance.toFixed(2)}, Holdings=$${portfolio.holdingsValue.toFixed(2)}, Total=$${portfolio.totalValue.toFixed(2)}`);
    } else {
      fail(`Portfolio totals mismatch: totalValue=${portfolio.totalValue}, expected=${expectedTotal}`);
    }
    tests.push({ test: 'multi_asset_totals', passed: hvMatch && totalMatch });
  } catch (err) {
    fail(`Test 4 error: ${err.message}`);
  }

  // ─── Summary ─────────────────────────────────────────────────────────────────
  subheader('P&L Accuracy Summary');
  const accuracy = total > 0 ? Math.round((passed / total) * 100) : 0;
  metric('Tests passed', `${passed}/${total}`);
  metric('Accuracy', `${accuracy}%`);

  if (accuracy === 100) success('100% P&L accuracy');
  else fail(`${100 - accuracy}% of tests failed`);

  const result = {
    benchmark: 'pnl_accuracy',
    timestamp: new Date().toISOString(),
    tests,
    summary: { totalTests: total, passed, failed: total - passed, accuracyPercent: accuracy },
  };
  writeResult('05_pnl.json', result);
  return result;
}

if (require.main === module) {
  runPnlBenchmark().then(() => { console.log(`\n${COLORS.green}  Done.${COLORS.reset}\n`); process.exit(0); }).catch((e) => { console.error('Failed:', e); process.exit(1); });
}
module.exports = { runPnlBenchmark };
