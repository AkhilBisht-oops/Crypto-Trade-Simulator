/**
 * Benchmark 02 — HTTP API Throughput + P95/P99 Latency
 *
 * Measures:
 *   • Requests per second across multiple endpoints
 *   • P95 / P99 response time
 *   • CPU and memory under HTTP load
 *
 * Methodology:
 *   Creates test users, then fires concurrent batches of HTTP requests
 *   against price, portfolio, trade, and history endpoints.
 *   Concurrency ramps through HTTP_CONCURRENCY_STEPS (50, 100, 200).
 */

const {
  SERVER_URL,
  HTTP_CONCURRENCY_STEPS,
  SYMBOLS,
  percentile,
  formatMs,
  sleep,
  httpGet,
  httpPost,
  timedGet,
  timedPost,
  createTestUser,
  injectSyntheticPrices,
  getServerMetrics,
  header,
  subheader,
  metric,
  success,
  warn,
  fail,
  writeResult,
  COLORS,
} = require('./config');

async function runHttpBenchmark() {
  header('Benchmark 02 — HTTP API Throughput');

  // 1. Setup: inject prices, create test users
  await injectSyntheticPrices();
  success('Synthetic prices injected');

  const NUM_USERS = 10;
  console.log(`  Creating ${NUM_USERS} test users...`);
  const users = [];
  for (let i = 0; i < NUM_USERS; i++) {
    try {
      const user = await createTestUser(i);
      users.push(user);
    } catch (err) {
      warn(`Failed to create user ${i}: ${err.message}`);
    }
  }
  success(`Created ${users.length} test users`);

  if (users.length === 0) {
    fail('No test users created — aborting');
    process.exit(1);
  }

  // Buy some crypto for portfolio/trade testing
  console.log('  Seeding initial trades...');
  for (const user of users) {
    try {
      await httpPost(
        `${SERVER_URL}/api/trades`,
        { symbol: 'BTCUSDT', type: 'BUY', quantity: 0.001 },
        user.token
      );
      await httpPost(
        `${SERVER_URL}/api/trades`,
        { symbol: 'ETHUSDT', type: 'BUY', quantity: 0.01 },
        user.token
      );
    } catch {
      // Some may fail due to price not available; continue
    }
  }
  success('Initial trades seeded');

  // ─── Define endpoint test configs ────────────────────────────────────────────

  const endpoints = [
    {
      name: 'GET /api/prices',
      fn: () => timedGet(`${SERVER_URL}/api/prices`),
      auth: false,
    },
    {
      name: 'GET /api/prices/:symbol',
      fn: () => {
        const sym = SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)];
        return timedGet(`${SERVER_URL}/api/prices/${sym}`);
      },
      auth: false,
    },
    {
      name: 'GET /api/portfolio',
      fn: (user) => timedGet(`${SERVER_URL}/api/portfolio`, user.token),
      auth: true,
    },
    {
      name: 'GET /api/trades/history',
      fn: (user) => timedGet(`${SERVER_URL}/api/trades/history`, user.token),
      auth: true,
    },
    {
      name: 'POST /api/trades (BUY)',
      fn: (user) => {
        const sym = SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)];
        return timedPost(
          `${SERVER_URL}/api/trades`,
          { symbol: sym, type: 'BUY', quantity: 0.0001 },
          user.token
        );
      },
      auth: true,
    },
  ];

  const allPhases = [];

  for (const concurrency of HTTP_CONCURRENCY_STEPS) {
    subheader(`Concurrency: ${concurrency} parallel requests`);
    const endpointResults = [];

    for (const endpoint of endpoints) {
      const latencies = [];
      let successCount = 0;
      let failCount = 0;

      // Fire `concurrency` requests in parallel
      const promises = [];
      for (let i = 0; i < concurrency; i++) {
        const user = users[i % users.length];
        promises.push(
          endpoint.fn(user).then((result) => {
            latencies.push(result.responseTime);
            if (result.success) successCount++;
            else failCount++;
          })
        );
      }

      const batchStart = performance.now();
      await Promise.allSettled(promises);
      const batchElapsed = (performance.now() - batchStart) / 1000; // seconds

      const avg = latencies.length > 0
        ? Math.round((latencies.reduce((a, b) => a + b, 0) / latencies.length) * 100) / 100
        : 0;
      const p95 = Math.round(percentile(latencies, 95) * 100) / 100;
      const p99 = Math.round(percentile(latencies, 99) * 100) / 100;
      const rps = Math.round(concurrency / batchElapsed);

      metric(endpoint.name, '');
      metric('  Avg latency', avg, 'ms');
      metric('  P95 latency', p95, 'ms');
      metric('  P99 latency', p99, 'ms');
      metric('  Throughput', rps, 'req/sec');
      metric('  Success/Fail', `${successCount}/${failCount}`);

      endpointResults.push({
        endpoint: endpoint.name,
        concurrency,
        avgLatencyMs: avg,
        p95LatencyMs: p95,
        p99LatencyMs: p99,
        throughputRps: rps,
        successCount,
        failCount,
        totalRequests: concurrency,
      });
    }

    // Capture server metrics at this concurrency level
    const metrics = await getServerMetrics();

    allPhases.push({
      concurrency,
      endpoints: endpointResults,
      serverMetrics: {
        cpuUser: metrics.cpu.user,
        cpuSystem: metrics.cpu.system,
        memoryRssMB: metrics.memory.rssMB,
        heapUsedMB: metrics.memory.heapUsedMB,
      },
    });

    await sleep(1000); // Cooldown between phases
  }

  // ─── Aggregate across all phases ─────────────────────────────────────────────

  const allLatencies = allPhases.flatMap((p) =>
    p.endpoints.flatMap((e) => Array(e.totalRequests).fill(e.avgLatencyMs))
  );
  const totalRequests = allPhases.reduce(
    (sum, p) => sum + p.endpoints.reduce((s, e) => s + e.totalRequests, 0), 0
  );
  const totalSuccess = allPhases.reduce(
    (sum, p) => sum + p.endpoints.reduce((s, e) => s + e.successCount, 0), 0
  );

  // Find peak throughput
  const peakRps = Math.max(...allPhases.flatMap((p) => p.endpoints.map((e) => e.throughputRps)));
  const peakPhase = allPhases[allPhases.length - 1];

  subheader('Overall HTTP Results');
  metric('Total requests', totalRequests);
  metric('Successful', totalSuccess);
  metric('Peak throughput', peakRps, 'req/sec');
  metric('Peak CPU', `${peakPhase?.serverMetrics?.cpuUser || 0} µs (user)`);
  metric('Peak Memory', `${peakPhase?.serverMetrics?.memoryRssMB || 0} MB`);

  const result = {
    benchmark: 'http_throughput',
    timestamp: new Date().toISOString(),
    phases: allPhases,
    summary: {
      totalRequests,
      totalSuccess,
      totalFailed: totalRequests - totalSuccess,
      peakThroughputRps: peakRps,
      peakMemoryMB: peakPhase?.serverMetrics?.memoryRssMB || 0,
    },
  };

  writeResult('02_http_throughput.json', result);

  // Cleanup
  console.log('\n  Cleaning up test users...');
  try {
    const resp = await httpPost(`${SERVER_URL}/api/benchmark/cleanup`, {});
    // Use DELETE method for cleanup (our helper only has POST, so we'll rely on the orchestrator cleanup)
  } catch {}
  success('Cleanup requested');

  return result;
}

if (require.main === module) {
  runHttpBenchmark()
    .then(() => {
      console.log(`\n${COLORS.green}  Benchmark complete.${COLORS.reset}\n`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Benchmark failed:', err);
      process.exit(1);
    });
}

module.exports = { runHttpBenchmark };
