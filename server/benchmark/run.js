/**
 * Benchmark Orchestrator
 * 
 * Runs all 5 benchmarks in sequence, then aggregates results
 * and generates the HTML report.
 * 
 * Usage:
 *   1. Start server: BENCHMARK_MODE=true node src/index.js
 *   2. Run benchmarks: node benchmark/run.js
 */

const { exec } = require('child_process');
const {
  SERVER_URL, httpGet, httpPost, sleep,
  header, subheader, success, warn, fail, COLORS,
} = require('./config');

const BENCHMARKS = [
  { name: 'WebSocket Load',        file: '01_websocket_load.js',    fn: () => require('./01_websocket_load').runWebSocketBenchmark() },
  { name: 'HTTP Throughput',        file: '02_http_throughput.js',   fn: () => require('./02_http_throughput').runHttpBenchmark() },
  { name: 'Redis Comparison',       file: '03_redis_comparison.js',  fn: () => require('./03_redis_comparison').runRedisBenchmark() },
  { name: 'DB Consistency',         file: '04_trade_consistency.js', fn: () => require('./04_trade_consistency').runConsistencyBenchmark() },
  { name: 'P&L Accuracy',           file: '05_pnl_accuracy.js',     fn: () => require('./05_pnl_accuracy').runPnlBenchmark() },
];

async function run() {
  const startTime = Date.now();

  header('Crypto Trading Simulator — Benchmark Suite');
  console.log(`  ${COLORS.dim}Started at ${new Date().toLocaleString()}${COLORS.reset}`);
  console.log(`  ${COLORS.dim}Server: ${SERVER_URL}${COLORS.reset}\n`);

  // ─── Pre-flight checks ────────────────────────────────────────────────────

  subheader('Pre-flight Checks');

  // 1. Server health
  try {
    const resp = await httpGet(`${SERVER_URL}/api/health`);
    const data = JSON.parse(resp);
    if (data.status === 'ok') {
      success(`Server is healthy (uptime: ${Math.round(data.uptime)}s)`);
    } else {
      fail('Server health check returned non-ok status');
      process.exit(1);
    }
  } catch (err) {
    fail(`Server not reachable at ${SERVER_URL}`);
    console.log(`\n  ${COLORS.yellow}Make sure the server is running with:${COLORS.reset}`);
    console.log(`  ${COLORS.bright}  BENCHMARK_MODE=true node src/index.js${COLORS.reset}\n`);
    process.exit(1);
  }

  // 2. Benchmark mode
  try {
    await httpGet(`${SERVER_URL}/api/benchmark/metrics`);
    success('Benchmark mode is enabled');
  } catch {
    fail('Benchmark routes not available');
    console.log(`\n  ${COLORS.yellow}Start server with BENCHMARK_MODE=true:${COLORS.reset}`);
    console.log(`  ${COLORS.bright}  $env:BENCHMARK_MODE="true"; node src/index.js${COLORS.reset}\n`);
    process.exit(1);
  }

  // ─── Run benchmarks ───────────────────────────────────────────────────────

  const results = {};
  let passedCount = 0;

  for (const bench of BENCHMARKS) {
    const benchStart = Date.now();
    try {
      results[bench.name] = await bench.fn();
      passedCount++;
      const elapsed = ((Date.now() - benchStart) / 1000).toFixed(1);
      success(`${bench.name} completed (${elapsed}s)`);
    } catch (err) {
      fail(`${bench.name} failed: ${err.message}`);
      results[bench.name] = { error: err.message };
    }

    // Cooldown between benchmarks
    await sleep(2000);
  }

  // ─── Cleanup test users ─────────────────────────────────────────────────────

  subheader('Cleanup');
  try {
    // Use a raw http request with DELETE method
    const parsed = new URL(`${SERVER_URL}/api/benchmark/cleanup`);
    const http = require('http');
    await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname,
        method: 'DELETE',
      }, (res) => {
        let body = '';
        res.on('data', (c) => body += c);
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            success(`Cleaned up ${data.deletedCount || 0} test users`);
          } catch {
            success('Cleanup completed');
          }
          resolve();
        });
      });
      req.on('error', () => { warn('Cleanup request failed'); resolve(); });
      req.end();
    });
  } catch {
    warn('Could not clean up test users');
  }

  // ─── Aggregate & Report ──────────────────────────────────────────────────────

  const { aggregate } = require('./aggregate');
  const summary = aggregate();

  const { generateReport } = require('./report');
  const reportPath = generateReport();

  // ─── Final summary ──────────────────────────────────────────────────────────

  const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);

  header('Benchmark Suite Complete');
  console.log(`  ${COLORS.dim}Benchmarks run:  ${passedCount}/${BENCHMARKS.length}${COLORS.reset}`);
  console.log(`  ${COLORS.dim}Total time:      ${totalTime}s${COLORS.reset}`);
  console.log(`  ${COLORS.dim}Results dir:     benchmark/results/${COLORS.reset}`);
  if (reportPath) {
    console.log(`  ${COLORS.dim}HTML report:     ${reportPath}${COLORS.reset}`);
  }

  if (summary?.resumeLine) {
    console.log(`\n  ${COLORS.bgGreen}${COLORS.bright} RESUME ${COLORS.reset}`);
    console.log(`  ${COLORS.green}${summary.resumeLine}${COLORS.reset}\n`);
  }

  // Try to open the report
  if (reportPath) {
    try {
      const openCmd = process.platform === 'win32' ? 'start' : process.platform === 'darwin' ? 'open' : 'xdg-open';
      exec(`${openCmd} "${reportPath}"`);
    } catch {}
  }
}

run().catch((err) => {
  console.error('\nFatal error:', err);
  process.exit(1);
});
