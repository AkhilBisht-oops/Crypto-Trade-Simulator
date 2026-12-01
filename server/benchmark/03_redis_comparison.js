/**
 * Benchmark 03 — Redis Caching Performance Comparison
 */

const {
  SERVER_URL, REDIS_REQUESTS, percentile, sleep,
  httpPost, timedGet, createTestUser, injectSyntheticPrices,
  flushCache, header, subheader, metric, success, warn, fail,
  writeResult, COLORS,
} = require('./config');

async function runRedisBenchmark() {
  header('Benchmark 03 — Redis Caching Comparison');
  await injectSyntheticPrices();
  success('Synthetic prices injected');

  let user;
  try {
    user = await createTestUser(9000);
    success(`Test user created: ${user.username}`);
  } catch (err) {
    fail(`Failed to create test user: ${err.message}`);
    process.exit(1);
  }

  // Seed portfolio
  for (const sym of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']) {
    try {
      await httpPost(`${SERVER_URL}/api/trades`, { symbol: sym, type: 'BUY', quantity: 0.01 }, user.token);
    } catch {}
  }
  success('Portfolio seeded');

  // Phase 1: WITH Redis
  subheader(`WITH Redis Cache (${REDIS_REQUESTS} requests)`);
  await timedGet(`${SERVER_URL}/api/portfolio`, user.token); // prime
  const withLats = [];
  let withOk = 0;
  for (let i = 0; i < REDIS_REQUESTS; i++) {
    const r = await timedGet(`${SERVER_URL}/api/portfolio`, user.token);
    withLats.push(r.responseTime);
    if (r.success) withOk++;
  }
  const wAvg = +(withLats.reduce((a, b) => a + b, 0) / withLats.length).toFixed(2);
  const wP95 = +percentile(withLats, 95).toFixed(2);
  const wP99 = +percentile(withLats, 99).toFixed(2);
  metric('Avg', wAvg, 'ms'); metric('P95', wP95, 'ms'); metric('P99', wP99, 'ms');

  // Phase 2: WITHOUT Redis
  subheader(`WITHOUT Redis Cache (${REDIS_REQUESTS} requests)`);
  const woLats = [];
  let woOk = 0, flushFails = 0;
  for (let i = 0; i < REDIS_REQUESTS; i++) {
    if (!(await flushCache(user.userId))) flushFails++;
    const r = await timedGet(`${SERVER_URL}/api/portfolio`, user.token);
    woLats.push(r.responseTime);
    if (r.success) woOk++;
  }
  const woAvg = +(woLats.reduce((a, b) => a + b, 0) / woLats.length).toFixed(2);
  const woP95 = +percentile(woLats, 95).toFixed(2);
  const woP99 = +percentile(woLats, 99).toFixed(2);
  metric('Avg', woAvg, 'ms'); metric('P95', woP95, 'ms'); metric('P99', woP99, 'ms');

  // Comparison
  subheader('Redis Improvement');
  const imp = woAvg > 0 ? +((woAvg - wAvg) / woAvg * 100).toFixed(1) : 0;
  const p95Imp = woP95 > 0 ? +((woP95 - wP95) / woP95 * 100).toFixed(1) : 0;
  metric('Avg improvement', `${imp}%`, 'faster');
  metric('P95 improvement', `${p95Imp}%`, 'faster');
  if (imp > 0) success(`Redis provides ${imp}% faster responses`);
  else warn('Redis did not show improvement');

  const result = {
    benchmark: 'redis_comparison', timestamp: new Date().toISOString(),
    withRedis: { avgMs: wAvg, p95Ms: wP95, p99Ms: wP99, totalRequests: REDIS_REQUESTS, successCount: withOk },
    withoutRedis: { avgMs: woAvg, p95Ms: woP95, p99Ms: woP99, totalRequests: REDIS_REQUESTS, successCount: woOk, flushFailures: flushFails },
    summary: { improvementPercent: imp, p95ImprovementPercent: p95Imp, redisAvailable: flushFails < REDIS_REQUESTS * 0.5 },
  };
  writeResult('03_redis.json', result);
  return result;
}

if (require.main === module) {
  runRedisBenchmark().then(() => { console.log(`\n${COLORS.green}  Done.${COLORS.reset}\n`); process.exit(0); }).catch((e) => { console.error('Failed:', e); process.exit(1); });
}
module.exports = { runRedisBenchmark };
