/**
 * Benchmark Suite — Shared Configuration & Helpers
 * 
 * Provides constants, utility functions, and test-user lifecycle helpers
 * used by all benchmark scripts.
 */

const http = require('http');
const https = require('https');
const os = require('os');

// ─── Constants ───────────────────────────────────────────────────────────────

const SERVER_URL = process.env.BENCHMARK_SERVER_URL || 'http://localhost:4000';
const WS_URL = process.env.BENCHMARK_WS_URL || SERVER_URL;
const RESULTS_DIR = __dirname + '/results';

const CLIENT_STEPS = [50, 100, 250, 500, 1000];
const PHASE_DURATION_MS = 30_000; // 30 seconds per phase
const HTTP_CONCURRENCY_STEPS = [50, 100, 200];
const REDIS_REQUESTS = 200;
const CONSISTENCY_CONCURRENT_TRADES = 100;

const SYMBOLS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT',
  'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'DOTUSDT',
];

// Synthetic prices for benchmarking (avoids Binance dependency)
const SYNTHETIC_PRICES = {
  BTCUSDT: 67432.50,
  ETHUSDT: 3521.80,
  SOLUSDT: 178.25,
  BNBUSDT: 612.40,
  XRPUSDT: 0.6234,
  ADAUSDT: 0.4512,
  DOGEUSDT: 0.1523,
  DOTUSDT: 7.82,
};

// ─── Utility Helpers ─────────────────────────────────────────────────────────

/**
 * Compute a percentile from a sorted (or unsorted) numeric array.
 */
function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

/**
 * Format milliseconds for display.
 */
function formatMs(ms) {
  if (ms < 1) return `${(ms * 1000).toFixed(0)} µs`;
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

/**
 * Format bytes to human-readable.
 */
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Get current process metrics (CPU + memory) from the benchmark server.
 */
async function getServerMetrics() {
  try {
    const data = await httpGet(`${SERVER_URL}/api/benchmark/metrics`);
    return JSON.parse(data);
  } catch {
    // Fallback: return local process metrics
    const mem = process.memoryUsage();
    return {
      memory: {
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        heapTotal: mem.heapTotal,
      },
      cpu: process.cpuUsage(),
      uptime: process.uptime(),
    };
  }
}

/**
 * Sleep for a given number of milliseconds.
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── HTTP Request Helpers ────────────────────────────────────────────────────

/**
 * Make an HTTP GET request and return the response body.
 */
function httpGet(url, token = null) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === 'https:' ? https : http;
    const options = {
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: {},
    };
    if (token) options.headers['Authorization'] = `Bearer ${token}`;

    const req = lib.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body);
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error('Request timeout'));
    });
    req.end();
  });
}

/**
 * Make an HTTP POST request with a JSON body.
 */
function httpPost(url, data, token = null) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(data);
    const options = {
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    };
    if (token) options.headers['Authorization'] = `Bearer ${token}`;

    const req = lib.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
          resolve(body);
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error('Request timeout'));
    });
    req.end(payload);
  });
}

/**
 * Timed HTTP GET — returns { responseTime, data }.
 */
async function timedGet(url, token = null) {
  const start = performance.now();
  try {
    const data = await httpGet(url, token);
    return { responseTime: performance.now() - start, data, success: true };
  } catch (err) {
    return { responseTime: performance.now() - start, error: err.message, success: false };
  }
}

/**
 * Timed HTTP POST — returns { responseTime, data }.
 */
async function timedPost(url, body, token = null) {
  const start = performance.now();
  try {
    const data = await httpPost(url, body, token);
    return { responseTime: performance.now() - start, data, success: true };
  } catch (err) {
    return { responseTime: performance.now() - start, error: err.message, success: false };
  }
}

// ─── Test User Lifecycle ─────────────────────────────────────────────────────

/**
 * Register a test user. Returns { token, userId, username, email }.
 */
async function createTestUser(index) {
  const rand = Math.floor(1000 + Math.random() * 9000);
  const username = `b_${index}_${rand}`;
  const email = `b_${index}_${rand}@bench.test`;
  const password = 'BenchmarkPass123!';

  const body = await httpPost(`${SERVER_URL}/api/auth/register`, {
    email,
    username,
    password,
  });

  const parsed = JSON.parse(body);
  if (!parsed.success) {
    throw new Error(`Failed to create test user: ${JSON.stringify(parsed)}`);
  }

  return {
    token: parsed.data.token,
    userId: parsed.data.user.id,
    username: parsed.data.user.username,
    email: parsed.data.user.email,
  };
}

/**
 * Inject synthetic prices into the server (requires BENCHMARK_MODE=true).
 */
async function injectSyntheticPrices() {
  try {
    await httpPost(`${SERVER_URL}/api/benchmark/inject-prices`, {
      prices: SYNTHETIC_PRICES,
    });
    return true;
  } catch {
    console.warn('⚠  Could not inject synthetic prices — server may need BENCHMARK_MODE=true');
    return false;
  }
}

/**
 * Flush the portfolio cache for a user.
 */
async function flushCache(userId) {
  try {
    await httpPost(`${SERVER_URL}/api/benchmark/flush-cache/${userId}`, {});
    return true;
  } catch {
    return false;
  }
}

// ─── Console Formatting ──────────────────────────────────────────────────────

const COLORS = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  red: '\x1b[31m',
  white: '\x1b[37m',
  bgBlue: '\x1b[44m',
  bgGreen: '\x1b[42m',
};

function header(text) {
  const line = '═'.repeat(60);
  console.log(`\n${COLORS.cyan}${line}${COLORS.reset}`);
  console.log(`${COLORS.bright}${COLORS.cyan}  ${text}${COLORS.reset}`);
  console.log(`${COLORS.cyan}${line}${COLORS.reset}\n`);
}

function subheader(text) {
  console.log(`\n${COLORS.yellow}  ── ${text} ──${COLORS.reset}\n`);
}

function metric(label, value, unit = '') {
  const formattedValue = typeof value === 'number' ? value.toLocaleString() : value;
  console.log(`    ${COLORS.dim}${label.padEnd(28)}${COLORS.reset}${COLORS.bright}${formattedValue}${COLORS.reset} ${COLORS.dim}${unit}${COLORS.reset}`);
}

function success(text) {
  console.log(`  ${COLORS.green}✓${COLORS.reset} ${text}`);
}

function warn(text) {
  console.log(`  ${COLORS.yellow}⚠${COLORS.reset} ${text}`);
}

function fail(text) {
  console.log(`  ${COLORS.red}✗${COLORS.reset} ${text}`);
}

// ─── File I/O ────────────────────────────────────────────────────────────────

const fs = require('fs');
const path = require('path');

function ensureResultsDir() {
  if (!fs.existsSync(RESULTS_DIR)) {
    fs.mkdirSync(RESULTS_DIR, { recursive: true });
  }
}

function writeResult(filename, data) {
  ensureResultsDir();
  const filepath = path.join(RESULTS_DIR, filename);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2));
  console.log(`\n  ${COLORS.dim}Results saved → ${filepath}${COLORS.reset}`);
}

function readResult(filename) {
  const filepath = path.join(RESULTS_DIR, filename);
  if (!fs.existsSync(filepath)) return null;
  return JSON.parse(fs.readFileSync(filepath, 'utf-8'));
}

// ─── Exports ─────────────────────────────────────────────────────────────────

module.exports = {
  SERVER_URL,
  WS_URL,
  RESULTS_DIR,
  CLIENT_STEPS,
  PHASE_DURATION_MS,
  HTTP_CONCURRENCY_STEPS,
  REDIS_REQUESTS,
  CONSISTENCY_CONCURRENT_TRADES,
  SYMBOLS,
  SYNTHETIC_PRICES,
  percentile,
  formatMs,
  formatBytes,
  getServerMetrics,
  sleep,
  httpGet,
  httpPost,
  timedGet,
  timedPost,
  createTestUser,
  injectSyntheticPrices,
  flushCache,
  COLORS,
  header,
  subheader,
  metric,
  success,
  warn,
  fail,
  ensureResultsDir,
  writeResult,
  readResult,
};
