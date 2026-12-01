/**
 * Benchmark Report Generator
 * 
 * Reads summary.json and individual results to produce a polished
 * HTML report with charts, metrics tables, and a copy-paste resume line.
 */

const fs = require('fs');
const path = require('path');
const { RESULTS_DIR, ensureResultsDir, header, success, COLORS } = require('./config');

function generateReport() {
  header('Generating HTML Report');
  ensureResultsDir();

  const summaryPath = path.join(RESULTS_DIR, 'summary.json');
  if (!fs.existsSync(summaryPath)) {
    console.error('  No summary.json found — run aggregate.js first');
    return;
  }

  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
  const ws = readSafe('01_websocket.json');
  const http = readSafe('02_http_throughput.json');
  const redis = readSafe('03_redis.json');
  const consistency = readSafe('04_consistency.json');
  const pnl = readSafe('05_pnl.json');
  const m = summary.metrics;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Crypto Trading Simulator — Benchmark Report</title>
<style>
  :root { --bg: #0f1117; --card: #1a1d27; --border: #2a2d3a; --text: #e4e4e7; --dim: #71717a; --accent: #6366f1; --green: #22c55e; --red: #ef4444; --yellow: #eab308; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Inter', 'Segoe UI', system-ui, sans-serif; background: var(--bg); color: var(--text); line-height: 1.6; padding: 2rem; max-width: 1200px; margin: 0 auto; }
  h1 { font-size: 2rem; font-weight: 700; background: linear-gradient(135deg, #6366f1, #8b5cf6); -webkit-background-clip: text; -webkit-text-fill-color: transparent; margin-bottom: 0.5rem; }
  .subtitle { color: var(--dim); font-size: 0.9rem; margin-bottom: 2rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem; margin-bottom: 2rem; }
  .stat-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 1.25rem; }
  .stat-card .label { font-size: 0.75rem; color: var(--dim); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.25rem; }
  .stat-card .value { font-size: 1.75rem; font-weight: 700; color: var(--accent); }
  .stat-card .unit { font-size: 0.8rem; color: var(--dim); margin-left: 4px; }
  h2 { font-size: 1.3rem; font-weight: 600; margin: 2rem 0 1rem; padding-bottom: 0.5rem; border-bottom: 1px solid var(--border); }
  table { width: 100%; border-collapse: collapse; background: var(--card); border-radius: 12px; overflow: hidden; margin-bottom: 1.5rem; }
  th { background: #1e2130; text-align: left; padding: 0.75rem 1rem; font-size: 0.75rem; text-transform: uppercase; color: var(--dim); letter-spacing: 0.05em; }
  td { padding: 0.75rem 1rem; border-top: 1px solid var(--border); font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  tr:hover td { background: rgba(99,102,241,0.05); }
  .bar-chart { display: flex; align-items: flex-end; gap: 8px; height: 200px; padding: 1rem; background: var(--card); border-radius: 12px; border: 1px solid var(--border); margin-bottom: 1.5rem; }
  .bar-group { display: flex; flex-direction: column; align-items: center; flex: 1; height: 100%; justify-content: flex-end; }
  .bar { width: 100%; border-radius: 6px 6px 0 0; min-height: 4px; transition: height 0.3s; position: relative; }
  .bar.primary { background: linear-gradient(180deg, #6366f1, #4f46e5); }
  .bar.secondary { background: linear-gradient(180deg, #22c55e, #16a34a); }
  .bar.tertiary { background: linear-gradient(180deg, #f59e0b, #d97706); }
  .bar-label { font-size: 0.7rem; color: var(--dim); margin-top: 6px; text-align: center; }
  .bar-value { font-size: 0.7rem; color: var(--text); margin-bottom: 4px; font-weight: 600; }
  .resume-box { background: linear-gradient(135deg, rgba(99,102,241,0.1), rgba(139,92,246,0.1)); border: 1px solid var(--accent); border-radius: 12px; padding: 1.5rem; margin: 2rem 0; }
  .resume-box h3 { color: var(--accent); margin-bottom: 0.5rem; font-size: 0.9rem; }
  .resume-box p { font-size: 0.95rem; line-height: 1.7; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; }
  .badge.pass { background: rgba(34,197,94,0.15); color: var(--green); }
  .badge.fail { background: rgba(239,68,68,0.15); color: var(--red); }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; }
  @media (max-width: 768px) { .two-col { grid-template-columns: 1fr; } }
  .footer { text-align: center; color: var(--dim); font-size: 0.8rem; margin-top: 3rem; padding-top: 1.5rem; border-top: 1px solid var(--border); }
</style>
</head>
<body>

<h1>⚡ Benchmark Report</h1>
<p class="subtitle">Crypto Trading Simulator — Generated ${new Date(summary.timestamp).toLocaleString()}</p>

<div class="grid">
  ${statCard('Concurrent Clients', m.maxConcurrentClients, '')}
  ${statCard('Avg Latency', m.avgLatencyMs, 'ms')}
  ${statCard('P95 Latency', m.p95LatencyMs, 'ms')}
  ${statCard('Throughput', m.peakWsThroughput, 'upd/s')}
  ${statCard('Redis Boost', m.redisImprovementPercent, '%')}
  ${statCard('P&L Accuracy', m.pnlAccuracyPercent, '%')}
  ${statCard('DB Consistency', m.inconsistentTransactions === 0 ? '✓ Perfect' : m.inconsistentTransactions + ' issues', '')}
  ${statCard('Stability', m.connectionStabilityPercent, '%')}
</div>

<div class="resume-box">
  <h3>📋 Resume Bullet Point</h3>
  <p>${summary.resumeLine}</p>
</div>

${ws ? generateWsSection(ws) : ''}
${redis ? generateRedisSection(redis) : ''}
${consistency ? generateConsistencySection(consistency) : ''}
${pnl ? generatePnlSection(pnl) : ''}

<div class="footer">
  Benchmark Suite v1.0 — 8 crypto symbols, WebSocket + REST + Redis + Prisma/PostgreSQL
</div>

</body>
</html>`;

  const reportPath = path.join(RESULTS_DIR, 'report.html');
  fs.writeFileSync(reportPath, html);
  success(`Report saved → ${reportPath}`);
  return reportPath;
}

function statCard(label, value, unit) {
  const v = value === 'N/A' ? '—' : value;
  return `<div class="stat-card"><div class="label">${label}</div><div class="value">${typeof v === 'number' ? v.toLocaleString() : v}<span class="unit">${unit}</span></div></div>`;
}

function generateWsSection(ws) {
  if (!ws.phases || ws.phases.length === 0) return '';
  const maxLat = Math.max(...ws.phases.map(p => p.p95LatencyMs || 1), 1);
  const bars = ws.phases.map(p => {
    const h = Math.max(4, Math.round((p.avgLatencyMs / maxLat) * 160));
    const h95 = Math.max(4, Math.round((p.p95LatencyMs / maxLat) * 160));
    return `<div class="bar-group">
      <div class="bar-value">${p.avgLatencyMs}</div>
      <div class="bar primary" style="height:${h}px" title="Avg: ${p.avgLatencyMs}ms"></div>
      <div class="bar-label">${p.clients}</div>
    </div>`;
  }).join('');

  const rows = ws.phases.map(p => `<tr>
    <td>${p.clients}</td><td>${p.connectedClients}</td>
    <td>${p.avgLatencyMs} ms</td><td>${p.p95LatencyMs} ms</td><td>${p.p99LatencyMs} ms</td>
    <td>${(p.updatesPerSec || 0).toLocaleString()}</td>
    <td>${p.disconnectRate}</td><td>${p.cpuPercent}%</td><td>${p.memoryMB} MB</td>
  </tr>`).join('');

  return `<h2>WebSocket Load Test</h2>
  <p style="color:var(--dim);margin-bottom:1rem;">Average latency by client count (ms)</p>
  <div class="bar-chart">${bars}</div>
  <table><thead><tr><th>Target</th><th>Connected</th><th>Avg</th><th>P95</th><th>P99</th><th>Throughput</th><th>Disconnects</th><th>CPU</th><th>Memory</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function generateRedisSection(redis) {
  const w = redis.withRedis, wo = redis.withoutRedis;
  const maxVal = Math.max(w.avgMs, wo.avgMs, 1);
  const wH = Math.max(4, Math.round((w.avgMs / maxVal) * 160));
  const woH = Math.max(4, Math.round((wo.avgMs / maxVal) * 160));

  return `<h2>Redis Caching Comparison</h2>
  <div class="two-col">
    <div class="bar-chart" style="max-width:300px;">
      <div class="bar-group"><div class="bar-value">${w.avgMs}ms</div><div class="bar secondary" style="height:${wH}px"></div><div class="bar-label">With Redis</div></div>
      <div class="bar-group"><div class="bar-value">${wo.avgMs}ms</div><div class="bar tertiary" style="height:${woH}px"></div><div class="bar-label">Without Redis</div></div>
    </div>
    <table><thead><tr><th>Metric</th><th>With Redis</th><th>Without Redis</th></tr></thead><tbody>
      <tr><td>Avg Response</td><td>${w.avgMs} ms</td><td>${wo.avgMs} ms</td></tr>
      <tr><td>P95</td><td>${w.p95Ms} ms</td><td>${wo.p95Ms} ms</td></tr>
      <tr><td>P99</td><td>${w.p99Ms} ms</td><td>${wo.p99Ms} ms</td></tr>
      <tr><td>Improvement</td><td colspan="2" style="color:var(--green);font-weight:600">${redis.summary.improvementPercent}% faster</td></tr>
    </tbody></table>
  </div>`;
}

function generateConsistencySection(c) {
  const v = c.verification;
  return `<h2>DB Transaction Consistency</h2>
  <table><thead><tr><th>Check</th><th>Result</th></tr></thead><tbody>
    <tr><td>Balance consistency</td><td><span class="badge ${v.balanceConsistent ? 'pass' : 'fail'}">${v.balanceConsistent ? 'PASS' : 'FAIL'}</span></td></tr>
    <tr><td>Holdings consistency</td><td><span class="badge ${v.holdingsConsistent ? 'pass' : 'fail'}">${v.holdingsConsistent ? 'PASS' : 'FAIL'}</span></td></tr>
    <tr><td>No negative balance</td><td><span class="badge ${!v.balanceNegative ? 'pass' : 'fail'}">${!v.balanceNegative ? 'PASS' : 'FAIL'}</span></td></tr>
    <tr><td>No duplicate trades</td><td><span class="badge ${v.duplicatesDetected === 0 ? 'pass' : 'fail'}">${v.duplicatesDetected === 0 ? 'PASS' : 'FAIL'}</span></td></tr>
    <tr><td>Trade count match</td><td><span class="badge ${v.tradeCountMatch ? 'pass' : 'fail'}">${v.tradeCountMatch ? 'PASS' : 'FAIL'}</span></td></tr>
    <tr><td>Concurrent trades attempted</td><td>${c.buys.attempted}</td></tr>
    <tr><td>Successful</td><td>${c.buys.succeeded}</td></tr>
    <tr><td>Inconsistent transactions</td><td><strong>${c.summary.inconsistentTransactions}</strong></td></tr>
  </tbody></table>`;
}

function generatePnlSection(pnl) {
  const rows = (pnl.tests || []).map(t => `<tr>
    <td>${t.test}</td><td>${t.symbol || '—'}</td>
    <td><span class="badge ${t.passed ? 'pass' : 'fail'}">${t.passed ? 'PASS' : 'FAIL'}</span></td>
  </tr>`).join('');
  return `<h2>P&L Accuracy</h2>
  <table><thead><tr><th>Test</th><th>Symbol</th><th>Result</th></tr></thead><tbody>${rows}
    <tr><td colspan="2"><strong>Overall Accuracy</strong></td><td><strong>${pnl.summary.accuracyPercent}%</strong></td></tr>
  </tbody></table>`;
}

function readSafe(filename) {
  try {
    const filepath = path.join(RESULTS_DIR, filename);
    if (!fs.existsSync(filepath)) return null;
    return JSON.parse(fs.readFileSync(filepath, 'utf-8'));
  } catch { return null; }
}

if (require.main === module) {
  generateReport();
}

module.exports = { generateReport };
