/**
 * Benchmark 04 — Database Transaction Consistency
 *
 * Verifies atomic DB transactions under concurrent load:
 *   • No duplicate trades
 *   • Balance never goes negative
 *   • Holdings match sum of successful trades
 *   • Conservation of value (balance + sum(trade.total) = initial balance)
 */

const {
  SERVER_URL, CONSISTENCY_CONCURRENT_TRADES,
  percentile, sleep, httpGet, timedPost,
  createTestUser, injectSyntheticPrices,
  header, subheader, metric, success, warn, fail,
  writeResult, COLORS,
} = require('./config');

async function runConsistencyBenchmark() {
  header('Benchmark 04 — DB Transaction Consistency');
  await injectSyntheticPrices();
  success('Synthetic prices initialized');

  let user;
  try {
    user = await createTestUser(8000);
    success(`Test user created: ${user.username} ($10,000 balance)`);
  } catch (err) {
    fail(`Failed to create test user: ${err.message}`);
    process.exit(1);
  }

  const INITIAL_BALANCE = 10000;
  const symbol = 'SOLUSDT'; // SOL price ~$170 -> 0.1 SOL = ~$17.00 per trade
  const quantity = 0.1;
  const N = CONSISTENCY_CONCURRENT_TRADES;

  // ─── Phase 1: Concurrent BUY trades ──────────────────────────────────────────
  subheader(`Phase 1: ${N} Concurrent BUY Trades`);

  const buyPromises = [];
  const buyLatencies = [];
  let buySuccess = 0, buyFail = 0;
  const buyErrors = [];
  const successfulTrades = [];

  for (let i = 0; i < N; i++) {
    buyPromises.push(
      timedPost(`${SERVER_URL}/api/trades`, { symbol, type: 'BUY', quantity }, user.token)
        .then((r) => {
          buyLatencies.push(r.responseTime);
          if (r.success) {
            buySuccess++;
            try {
              const data = JSON.parse(r.data);
              if (data.data && data.data.trade) {
                successfulTrades.push(data.data.trade);
              }
            } catch {}
          } else {
            buyFail++;
            buyErrors.push(r.error);
          }
        })
    );
  }
  await Promise.allSettled(buyPromises);

  metric('Attempted', N);
  metric('Succeeded', buySuccess);
  metric('Failed', buyFail);
  if (buyLatencies.length > 0) {
    metric('Avg latency', +(buyLatencies.reduce((a, b) => a + b, 0) / buyLatencies.length).toFixed(2), 'ms');
    metric('P95 latency', +percentile(buyLatencies, 95).toFixed(2), 'ms');
  }

  // ─── Phase 2: Verify state after buys ────────────────────────────────────────
  subheader('Verification After Buys');
  await sleep(1000);

  let portfolio;
  try {
    const resp = await httpGet(`${SERVER_URL}/api/portfolio`, user.token);
    portfolio = JSON.parse(resp).data;
  } catch (err) {
    fail(`Failed to fetch portfolio: ${err.message}`);
    process.exit(1);
  }

  // Sum actual total deducted from all returned trades
  const totalDeducted = successfulTrades.reduce((sum, t) => sum + (t.total || 0), 0);
  const expectedBalance = INITIAL_BALANCE - totalDeducted;
  const actualBalance = portfolio.cashBalance;
  const balanceDiff = Math.abs(actualBalance - expectedBalance);
  const balanceConsistent = balanceDiff < 0.01; // exact match within 1 cent

  const holding = portfolio.holdings.find((h) => h.symbol === symbol);
  const expectedQty = buySuccess * quantity;
  const actualQty = holding ? holding.quantity : 0;
  const qtyDiff = Math.abs(actualQty - expectedQty);
  const holdingsConsistent = qtyDiff < 0.00000002;

  metric('Total deducted by server', `$${totalDeducted.toFixed(2)}`);
  metric('Expected balance', `$${expectedBalance.toFixed(2)}`);
  metric('Actual balance', `$${actualBalance.toFixed(2)}`);
  metric('Balance diff', `$${balanceDiff.toFixed(4)}`);
  metric('Expected quantity', expectedQty);
  metric('Actual quantity', actualQty);
  metric('Quantity diff', qtyDiff.toFixed(8));

  if (balanceConsistent) success('Balance is consistent');
  else fail(`Balance mismatch: diff = $${balanceDiff.toFixed(4)}`);
  if (holdingsConsistent) success('Holdings are consistent');
  else fail(`Holdings mismatch: diff = ${qtyDiff}`);

  // Check for balance going negative
  const balanceNegative = actualBalance < -0.01;
  if (balanceNegative) fail('Balance went negative!');
  else success('Balance never went negative');

  // ─── Phase 3: Check trade history for duplicates ─────────────────────────────
  subheader('Duplicate Detection');
  let trades;
  try {
    const resp = await httpGet(`${SERVER_URL}/api/trades/history?limit=1000`, user.token);
    trades = JSON.parse(resp).data.trades;
  } catch (err) {
    fail(`Failed to fetch trade history: ${err.message}`);
    trades = [];
  }

  const tradeIds = trades.map((t) => t.id);
  const uniqueIds = new Set(tradeIds);
  const duplicates = tradeIds.length - uniqueIds.size;

  metric('Total trades recorded', trades.length);
  metric('Unique trade IDs', uniqueIds.size);
  metric('Duplicates detected', duplicates);

  if (duplicates === 0) success('No duplicate trades');
  else fail(`${duplicates} duplicate trades detected!`);

  // Trade count should match successful buys
  const tradeCountMatch = trades.length === buySuccess;
  metric('Expected trades', buySuccess);
  if (tradeCountMatch) success('Trade count matches successes');
  else warn(`Trade count mismatch: ${trades.length} vs ${buySuccess} expected`);

  // ─── Summary ─────────────────────────────────────────────────────────────────
  subheader('Consistency Summary');

  const inconsistencies =
    (balanceConsistent ? 0 : 1) +
    (holdingsConsistent ? 0 : 1) +
    duplicates +
    (balanceNegative ? 1 : 0) +
    (tradeCountMatch ? 0 : 1);

  metric('Inconsistent transactions', inconsistencies);
  if (inconsistencies === 0) success('All transactions are consistent');
  else fail(`${inconsistencies} inconsistencies found`);

  const result = {
    benchmark: 'trade_consistency', timestamp: new Date().toISOString(),
    config: { concurrentTrades: N, symbol, quantity, initialBalance: INITIAL_BALANCE },
    buys: { attempted: N, succeeded: buySuccess, failed: buyFail, errors: buyErrors.slice(0, 5) },
    verification: {
      balanceConsistent, holdingsConsistent, balanceNegative,
      duplicatesDetected: duplicates, tradeCountMatch,
      expectedBalance, actualBalance, balanceDiff,
      expectedQuantity: expectedQty, actualQuantity: actualQty,
    },
    summary: { inconsistentTransactions: inconsistencies, totalTradesAttempted: N, successfulTrades: buySuccess },
  };
  writeResult('04_consistency.json', result);
  return result;
}

if (require.main === module) {
  runConsistencyBenchmark().then(() => { console.log(`\n${COLORS.green}  Done.${COLORS.reset}\n`); process.exit(0); }).catch((e) => { console.error('Failed:', e); process.exit(1); });
}
module.exports = { runConsistencyBenchmark };
