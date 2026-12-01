/**
 * Benchmark Aggregator
 * 
 * Reads all individual benchmark results from results/ and produces
 * a unified summary.json with all key metrics and a resume-ready bullet point.
 */

const fs = require('fs');
const path = require('path');
const { RESULTS_DIR, ensureResultsDir, header, subheader, metric, success, COLORS } = require('./config');

function aggregate() {
  header('Aggregating Benchmark Results');
  ensureResultsDir();

  const ws = readSafe('01_websocket.json');
  const http = readSafe('02_http_throughput.json');
  const redis = readSafe('03_redis.json');
  const consistency = readSafe('04_consistency.json');
  const pnl = readSafe('05_pnl.json');

  const metrics = {
    // WebSocket
    maxConcurrentClients: ws?.summary?.maxClientsHandled || 'N/A',
    avgLatencyMs: ws?.summary?.overallAvgLatencyMs || 'N/A',
    p95LatencyMs: ws?.summary?.overallP95Ms || 'N/A',
    p99LatencyMs: ws?.summary?.overallP99Ms || 'N/A',
    peakWsThroughput: ws?.summary?.peakThroughput || 'N/A',
    connectionStabilityPercent: ws?.summary?.connectionStabilityPercent || 'N/A',
    peakCpuPercent: ws?.summary?.peakCpuPercent || 'N/A',
    peakMemoryMB: ws?.summary?.peakMemoryMB || 'N/A',

    // HTTP
    peakHttpThroughputRps: http?.summary?.peakThroughputRps || 'N/A',
    httpTotalRequests: http?.summary?.totalRequests || 'N/A',

    // Redis
    redisImprovementPercent: redis?.summary?.improvementPercent || 'N/A',
    redisAvgMs: redis?.withRedis?.avgMs || 'N/A',
    noRedisAvgMs: redis?.withoutRedis?.avgMs || 'N/A',

    // Consistency
    inconsistentTransactions: consistency?.summary?.inconsistentTransactions ?? 'N/A',
    totalTradesAttempted: consistency?.summary?.totalTradesAttempted || 'N/A',

    // P&L
    pnlAccuracyPercent: pnl?.summary?.accuracyPercent ?? 'N/A',
  };

  subheader('Key Metrics');
  metric('Max concurrent clients', metrics.maxConcurrentClients);
  metric('Avg WebSocket latency', metrics.avgLatencyMs, 'ms');
  metric('P95 latency', metrics.p95LatencyMs, 'ms');
  metric('P99 latency', metrics.p99LatencyMs, 'ms');
  metric('WS throughput', metrics.peakWsThroughput, 'updates/sec');
  metric('HTTP throughput', metrics.peakHttpThroughputRps, 'req/sec');
  metric('Connection stability', metrics.connectionStabilityPercent, '%');
  metric('CPU at peak', metrics.peakCpuPercent, '%');
  metric('Memory at peak', metrics.peakMemoryMB, 'MB');
  metric('Redis improvement', metrics.redisImprovementPercent, '%');
  metric('P&L accuracy', metrics.pnlAccuracyPercent, '%');
  metric('Inconsistent txns', metrics.inconsistentTransactions);

  // Generate resume line
  const parts = [];
  if (metrics.maxConcurrentClients !== 'N/A') parts.push(`${metrics.maxConcurrentClients.toLocaleString()} concurrent WebSocket clients`);
  if (metrics.avgLatencyMs !== 'N/A') parts.push(`${metrics.avgLatencyMs}ms avg latency`);
  if (metrics.p95LatencyMs !== 'N/A') parts.push(`P95: ${metrics.p95LatencyMs}ms`);
  if (metrics.peakWsThroughput !== 'N/A') parts.push(`${metrics.peakWsThroughput.toLocaleString()} updates/sec`);
  if (metrics.redisImprovementPercent !== 'N/A') parts.push(`${metrics.redisImprovementPercent}% Redis improvement`);
  if (metrics.pnlAccuracyPercent !== 'N/A') parts.push(`${metrics.pnlAccuracyPercent}% P&L accuracy`);
  if (metrics.inconsistentTransactions !== 'N/A') parts.push(`${metrics.inconsistentTransactions} inconsistent DB transactions`);

  const resumeLine = `Load-tested crypto trading engine: ${parts.join(', ')}`;

  subheader('Resume Bullet Point');
  console.log(`    ${COLORS.bright}${COLORS.green}${resumeLine}${COLORS.reset}\n`);

  const summary = {
    timestamp: new Date().toISOString(),
    metrics,
    resumeLine,
    benchmarksRun: {
      websocket: !!ws,
      http: !!http,
      redis: !!redis,
      consistency: !!consistency,
      pnl: !!pnl,
    },
  };

  const filepath = path.join(RESULTS_DIR, 'summary.json');
  fs.writeFileSync(filepath, JSON.stringify(summary, null, 2));
  success(`Summary saved → ${filepath}`);

  return summary;
}

function readSafe(filename) {
  try {
    const filepath = path.join(RESULTS_DIR, filename);
    if (!fs.existsSync(filepath)) return null;
    return JSON.parse(fs.readFileSync(filepath, 'utf-8'));
  } catch { return null; }
}

if (require.main === module) {
  aggregate();
}

module.exports = { aggregate };
