/**
 * Benchmark Routes
 * 
 * These routes are ONLY mounted when the server is started with BENCHMARK_MODE=true.
 * They provide utilities needed by the benchmark scripts:
 *   - Inject synthetic price data (avoid Binance dependency)
 *   - Flush portfolio cache per user
 *   - Get server process metrics (CPU/memory)
 *   - Clean up benchmark test users
 */

const { Router } = require('express');
const { binanceService } = require('../services/binance.service');
const { portfolioService } = require('../services/portfolio.service');
const prisma = require('../config/database');

const router = Router();

/**
 * POST /api/benchmark/inject-prices
 * Inject synthetic prices into the BinanceService price map.
 * Body: { prices: { BTCUSDT: 67432.50, ETHUSDT: 3521.80, ... } }
 */
router.post('/inject-prices', (req, res) => {
  try {
    const { prices } = req.body;
    if (!prices || typeof prices !== 'object') {
      return res.status(400).json({ error: 'prices object required' });
    }

    let count = 0;
    for (const [symbol, price] of Object.entries(prices)) {
      const priceData = {
        symbol,
        price: parseFloat(price),
        change24h: (Math.random() * 10 - 5), // random -5% to +5%
        timestamp: Date.now(),
      };
      binanceService.prices.set(symbol, priceData);

      // Also add to price history
      const history = binanceService.priceHistory.get(symbol) || [];
      history.push(priceData.price);
      if (history.length > 100) history.shift();
      binanceService.priceHistory.set(symbol, history);
      count++;
    }

    // Trigger the onPriceUpdate callback to broadcast to WebSocket clients
    if (binanceService.onPriceUpdate) {
      binanceService.onPriceUpdate(binanceService.prices);
    }

    res.json({ success: true, injected: count });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/benchmark/flush-cache/:userId
 * Flush the portfolio cache for a specific user.
 */
router.post('/flush-cache/:userId', async (req, res) => {
  try {
    await portfolioService.invalidateCache(req.params.userId);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/benchmark/metrics
 * Return server CPU, memory, and uptime metrics.
 */
router.get('/metrics', (_req, res) => {
  const mem = process.memoryUsage();
  const cpu = process.cpuUsage();

  res.json({
    memory: {
      rss: mem.rss,
      heapUsed: mem.heapUsed,
      heapTotal: mem.heapTotal,
      external: mem.external,
      rssMB: Math.round(mem.rss / 1024 / 1024 * 10) / 10,
      heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024 * 10) / 10,
    },
    cpu: {
      user: cpu.user,
      system: cpu.system,
    },
    uptime: process.uptime(),
    pid: process.pid,
    platform: process.platform,
    nodeVersion: process.version,
  });
});

/**
 * DELETE /api/benchmark/cleanup
 * Remove all benchmark test users (username starts with 'bench_user_').
 */
router.delete('/cleanup', async (_req, res) => {
  try {
    const result = await prisma.user.deleteMany({
      where: {
        OR: [
          { username: { startsWith: 'b_' } },
          { username: { startsWith: 'bench_' } },
        ],
      },
    });
    res.json({ success: true, deletedCount: result.count });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/benchmark/broadcast-tick
 * Trigger a synthetic price broadcast to all WebSocket clients.
 * Used to test WebSocket latency without depending on Binance.
 */
router.post('/broadcast-tick', (req, res) => {
  try {
    const { timestamp } = req.body;
    const ts = timestamp || Date.now();

    // Update all prices with new timestamp
    for (const [symbol, data] of binanceService.prices.entries()) {
      // Slight random fluctuation to simulate real ticks
      const jitter = 1 + (Math.random() * 0.002 - 0.001); // ±0.1%
      binanceService.prices.set(symbol, {
        ...data,
        price: data.price * jitter,
        timestamp: ts,
      });
    }

    if (binanceService.onPriceUpdate) {
      binanceService.onPriceUpdate(binanceService.prices);
    }

    res.json({ success: true, timestamp: ts });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
