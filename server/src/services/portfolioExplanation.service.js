const { config } = require('../config');
const { formatCurrency, roundToDecimals } = require('../utils/helpers');

// Shared by all accounts on this server. Reserve before awaiting the provider
// so simultaneous clicks cannot consume the last available call twice.
let budgetDate;
let callsToday = 0;

function reserveAiCall(snapshotAt) {
  const utcDate = snapshotAt.slice(0, 10);
  if (utcDate !== budgetDate) {
    budgetDate = utcDate;
    callsToday = 0;
  }
  if (callsToday >= config.openaiDailyLimit) return false;
  callsToday += 1;
  return true;
}

async function explainPortfolio(portfolio) {
  const snapshotAt = new Date().toISOString();
  if (!portfolio.holdings.length) {
    return {
      snapshotAt,
      source: 'calculated',
      explanation: `Your simulated balance of ${formatCurrency(portfolio.cashBalance)} is all in cash. Crypto price changes only affect your account while you hold a coin.`,
    };
  }

  const largest = portfolio.holdings.reduce((largestSoFar, holding) =>
    holding.currentValue > largestSoFar.currentValue ? holding : largestSoFar
  );
  const share = portfolio.totalValue > 0 ? largest.currentValue / portfolio.totalValue : 0;
  const coin = largest.symbol.replace(/USDT$/, '');
  const allocationPct = roundToDecimals(share * 100, 2);
  const accountDropPct = roundToDecimals(share * 5, 2);
  const fallback = {
    snapshotAt,
    source: 'calculated',
    explanation: `${coin} makes up about ${allocationPct}% of your account, and your open holdings have a combined unrealized P&L of ${formatCurrency(portfolio.totalPnl)}. If ${coin} fell 5% and other prices stayed flat, your account value would drop by about ${accountDropPct}%.`,
  };
  if (!config.openaiApiKey || !reserveAiCall(snapshotAt)) return fallback;

  const facts = {
    largestHolding: coin,
    percentOfWholeAccount: allocationPct,
    totalUnrealizedPnlUsd: roundToDecimals(portfolio.totalPnl, 2),
    scenario: { coinPriceDropPct: 5, otherPricesUnchanged: true, wholeAccountDropPct: accountDropPct },
  };
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.openaiApiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        model: config.openaiModel,
        store: false,
        max_completion_tokens: 180,
        messages: [
          { role: 'system', content: 'Explain this paper trading snapshot in two short, plain-English sentences. Use only the supplied figures. Explain the largest crypto position, unrealized P&L across all open holdings, and the hypothetical drop if other prices stay flat. Avoid predictions and buy or sell advice.' },
          { role: 'user', content: JSON.stringify(facts) },
        ],
      }),
    });
    if (!response.ok) {
      console.warn('[Portfolio] OpenAI returned HTTP', response.status);
      return fallback;
    }
    const { choices } = await response.json();
    const choice = choices?.[0];
    const explanation = choice?.message?.content?.trim();
    if (choice?.finish_reason === 'stop' && explanation && !choice.message.refusal) {
      return { snapshotAt, source: 'ai', explanation };
    }
  } catch {
    console.warn('[Portfolio] Could not retrieve an AI explanation');
  }
  return fallback;
}

module.exports = { explainPortfolio };
