/**
 * Benchmark 01 — WebSocket Concurrent Clients + Latency
 *
 * Measures:
 *   • Maximum concurrent WebSocket clients
 *   • Average / P95 / P99 latency (market update → client receives)
 *   • Throughput (updates/sec received across all clients)
 *   • CPU and memory under load
 *   • Connection stability (disconnect/error rate)
 *
 * Methodology:
 *   Ramps through CLIENT_STEPS (50 → 100 → 250 → 500 → 1000).
 *   At each step, connects N socket.io-client instances to the server.
 *   A ticker loop triggers price broadcasts via the benchmark endpoint.
 *   Each client records receipt timestamp vs embedded broadcast timestamp.
 */

const { io: ioClient } = require('socket.io-client');
const {
  WS_URL,
  SERVER_URL,
  CLIENT_STEPS,
  PHASE_DURATION_MS,
  SYMBOLS,
  SYNTHETIC_PRICES,
  percentile,
  formatMs,
  sleep,
  httpPost,
  httpGet,
  getServerMetrics,
  injectSyntheticPrices,
  header,
  subheader,
  metric,
  success,
  warn,
  fail,
  writeResult,
  COLORS,
} = require('./config');

async function runWebSocketBenchmark() {
  header('Benchmark 01 — WebSocket Concurrent Clients');

  // 1. Inject synthetic prices so broadcasts work without Binance
  console.log('  Setting up synthetic price data...');
  const injected = await injectSyntheticPrices();
  if (!injected) {
    fail('Cannot inject prices — ensure server is running with BENCHMARK_MODE=true');
    process.exit(1);
  }
  success('Synthetic prices injected for 8 symbols');

  const phases = [];
  let allLatencies = [];
  let totalDisconnects = 0;
  let totalErrors = 0;
  let totalConnections = 0;

  for (const clientCount of CLIENT_STEPS) {
    subheader(`Phase: ${clientCount} concurrent clients`);

    const clients = [];
    const latencies = [];
    let disconnects = 0;
    let errors = 0;
    let updatesReceived = 0;
    let connectSuccessCount = 0;

    // Capture metrics before phase
    const metricsBefore = await getServerMetrics();
    const cpuBefore = metricsBefore.cpu;

    // Connect N clients
    console.log(`    Connecting ${clientCount} clients...`);
    const connectStart = performance.now();

    const connectPromises = [];
    for (let i = 0; i < clientCount; i++) {
      connectPromises.push(
        new Promise((resolve) => {
          const client = ioClient(WS_URL, {
            transports: ['websocket'],
            forceNew: true,
            reconnection: false,
            timeout: 10000,
          });

          client.on('connect', () => {
            connectSuccessCount++;
            resolve(client);
          });

          client.on('prices:update', (data) => {
            updatesReceived++;
            // Compute latency from the timestamp in the price data
            const now = Date.now();
            const symbols = Object.keys(data);
            if (symbols.length > 0) {
              const firstSymbol = symbols[0];
              const ts = data[firstSymbol]?.timestamp;
              if (ts && ts > 0) {
                const latency = now - ts;
                // Filter out clearly stale timestamps (> 5s) or negative
                if (latency >= 0 && latency < 5000) {
                  latencies.push(latency);
                }
              }
            }
          });

          client.on('disconnect', () => {
            disconnects++;
          });

          client.on('connect_error', () => {
            errors++;
            resolve(null); // Don't block if connection fails
          });

          // Timeout for connection
          setTimeout(() => {
            if (!client.connected) {
              errors++;
              resolve(null);
            }
          }, 10000);

          clients.push(client);
        })
      );
    }

    await Promise.all(connectPromises);
    const connectTime = performance.now() - connectStart;
    console.log(`    Connected ${connectSuccessCount}/${clientCount} in ${formatMs(connectTime)}`);

    if (connectSuccessCount === 0) {
      fail(`No clients connected — skipping phase`);
      clients.forEach((c) => c?.disconnect());
      continue;
    }

    // Run the phase — trigger price broadcasts
    console.log(`    Running for ${PHASE_DURATION_MS / 1000}s...`);
    const phaseStart = Date.now();
    let tickCount = 0;

    while (Date.now() - phaseStart < PHASE_DURATION_MS) {
      // Trigger a broadcast tick via the benchmark endpoint
      try {
        await httpPost(`${SERVER_URL}/api/benchmark/broadcast-tick`, {
          timestamp: Date.now(),
        });
        tickCount++;
      } catch {
        // Server might be under heavy load; continue
      }
      // Tick every 100ms for high throughput testing
      await sleep(100);
    }

    const phaseElapsed = (Date.now() - phaseStart) / 1000;

    // Capture metrics after phase
    const metricsAfter = await getServerMetrics();
    const cpuAfter = metricsAfter.cpu;

    // Calculate CPU percentage
    const cpuUserDelta = cpuAfter.user - cpuBefore.user;
    const cpuSystemDelta = cpuAfter.system - cpuBefore.system;
    const cpuTotalMicros = cpuUserDelta + cpuSystemDelta;
    const cpuElapsedMicros = phaseElapsed * 1_000_000;
    const cpuPercent = Math.round((cpuTotalMicros / cpuElapsedMicros) * 100 * 10) / 10;

    // Compute stats
    const avgLatency = latencies.length > 0
      ? Math.round((latencies.reduce((a, b) => a + b, 0) / latencies.length) * 10) / 10
      : 0;
    const p95 = Math.round(percentile(latencies, 95) * 10) / 10;
    const p99 = Math.round(percentile(latencies, 99) * 10) / 10;
    const upsPerSec = Math.round(updatesReceived / phaseElapsed);
    const disconnectRate = Math.round((disconnects / connectSuccessCount) * 100 * 10) / 10;

    metric('Connected clients', connectSuccessCount);
    metric('Avg latency', avgLatency, 'ms');
    metric('P95 latency', p95, 'ms');
    metric('P99 latency', p99, 'ms');
    metric('Updates received', updatesReceived);
    metric('Throughput', upsPerSec, 'updates/sec');
    metric('Disconnects', disconnects);
    metric('Errors', errors);
    metric('Disconnect rate', `${disconnectRate}%`);
    metric('CPU usage', `${cpuPercent}%`);
    metric('Memory (RSS)', `${metricsAfter.memory.rssMB} MB`);
    metric('Ticks sent', tickCount);

    phases.push({
      clients: clientCount,
      connectedClients: connectSuccessCount,
      avgLatencyMs: avgLatency,
      p95LatencyMs: p95,
      p99LatencyMs: p99,
      updatesReceived,
      updatesPerSec: upsPerSec,
      disconnects,
      errors,
      disconnectRate: `${disconnectRate}%`,
      cpuPercent,
      memoryMB: metricsAfter.memory.rssMB,
      durationSec: Math.round(phaseElapsed * 10) / 10,
      ticksSent: tickCount,
      latencySamples: latencies.length,
    });

    allLatencies = allLatencies.concat(latencies);
    totalDisconnects += disconnects;
    totalErrors += errors;
    totalConnections += connectSuccessCount;

    // Disconnect all clients
    console.log('    Disconnecting clients...');
    clients.forEach((c) => c?.disconnect());
    await sleep(2000); // Allow cleanup
  }

  // ─── Overall summary ────────────────────────────────────────────────────────

  const overallAvg = allLatencies.length > 0
    ? Math.round((allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length) * 10) / 10
    : 0;
  const overallP95 = Math.round(percentile(allLatencies, 95) * 10) / 10;
  const overallP99 = Math.round(percentile(allLatencies, 99) * 10) / 10;
  const connectionStability = totalConnections > 0
    ? Math.round((1 - totalDisconnects / totalConnections) * 100 * 10) / 10
    : 0;

  const maxPhase = phases.length > 0 ? phases[phases.length - 1] : null;

  subheader('Overall Results');
  metric('Max clients handled', maxPhase?.connectedClients || 0);
  metric('Overall avg latency', overallAvg, 'ms');
  metric('Overall P95 latency', overallP95, 'ms');
  metric('Overall P99 latency', overallP99, 'ms');
  metric('Peak throughput', maxPhase?.updatesPerSec || 0, 'updates/sec');
  metric('Connection stability', `${connectionStability}%`);
  metric('Total latency samples', allLatencies.length);

  const result = {
    benchmark: 'websocket_load',
    timestamp: new Date().toISOString(),
    phases,
    summary: {
      maxClientsHandled: maxPhase?.connectedClients || 0,
      overallAvgLatencyMs: overallAvg,
      overallP95Ms: overallP95,
      overallP99Ms: overallP99,
      peakThroughput: maxPhase?.updatesPerSec || 0,
      connectionStabilityPercent: connectionStability,
      totalDisconnects,
      totalErrors,
      totalLatencySamples: allLatencies.length,
      peakCpuPercent: maxPhase?.cpuPercent || 0,
      peakMemoryMB: maxPhase?.memoryMB || 0,
    },
  };

  writeResult('01_websocket.json', result);
  return result;
}

// Allow standalone execution
if (require.main === module) {
  runWebSocketBenchmark()
    .then(() => {
      console.log(`\n${COLORS.green}  Benchmark complete.${COLORS.reset}\n`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Benchmark failed:', err);
      process.exit(1);
    });
}

module.exports = { runWebSocketBenchmark };
