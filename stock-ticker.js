'use strict';

// The optional stock badge: each user's own symbol setting, its quotes and its line in the AI prompt.
// There is no default symbol, so until a user saves one nothing is shown or requested.

// Exchange tickers, including suffixes and indexes (BRK-B, VOD.L, ^GSPC, CL=F). The symbol reaches the AI prompt.
const SYMBOL_PATTERN = /^[A-Z0-9^][A-Z0-9.=^-]{0,14}$/;

// Returns '' for "no symbol" and null for text that is not a symbol.
function normalizeSymbol(value) {
  if (typeof value !== 'string') return null;
  const symbol = value.trim().toUpperCase();
  return symbol === '' || SYMBOL_PATTERN.test(symbol) ? symbol : null;
}

function createStockTicker({ getDb, save, cacheGet, cacheSet, httpsGet, log }) {
  function symbolFor(userId) {
    const [result] = getDb().exec('SELECT stock_symbol FROM user_settings WHERE user_id = ?', [userId]);
    return result?.values[0]?.[0] || '';
  }

  function setSymbol(userId, symbol) {
    getDb().run('UPDATE user_settings SET stock_symbol = ? WHERE user_id = ?', [symbol || null, userId]);
    save();
  }

  // Yahoo Finance's unofficial chart endpoint needs no API key, so the badge works with only a symbol,
  // but it is undocumented and can change or rate-limit without notice.
  async function fetchQuote(symbol) {
    const { status, body } = await httpsGet(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`,
      { 'User-Agent': 'Mozilla/5.0' }
    );
    if (status !== 200) throw new Error('Yahoo Finance HTTP ' + status);
    const meta = JSON.parse(body)?.chart?.result?.[0]?.meta;
    if (!meta || meta.regularMarketPrice == null) throw new Error('No quote data for ' + symbol);
    const price = meta.regularMarketPrice;
    const prevClose = meta.previousClose ?? meta.chartPreviousClose ?? null;
    const change = prevClose != null ? price - prevClose : null;
    const changePercent = (prevClose) ? (change / prevClose) * 100 : null;
    return { symbol, price, change, changePercent, asOf: new Date().toISOString() };
  }

  async function fetchAndCache(symbol) {
    const quote = await fetchQuote(symbol);
    cacheSet('global', 'stock', symbol, quote, 'yahoo_unofficial', null);
    return quote;
  }

  async function quoteFor(userId) {
    const symbol = symbolFor(userId);
    if (!symbol) return { symbol: '', price: null };
    return cacheGet('global', 'stock', symbol) || fetchAndCache(symbol);
  }

  // Cache-only; null when no symbol is saved or no quote has arrived yet.
  function snapshotLine(userId) {
    const symbol = symbolFor(userId);
    const quote = symbol ? cacheGet('global', 'stock', symbol) : null;
    if (!quote || quote.price == null) return null;
    const pct = quote.changePercent;
    const change = pct != null ? ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%)' : '';
    return `${symbol} stock $${quote.price.toFixed(2)}${change}`;
  }

  async function refreshConfigured() {
    const [result] = getDb().exec('SELECT DISTINCT stock_symbol FROM user_settings WHERE stock_symbol IS NOT NULL');
    for (const [symbol] of result?.values || []) {
      try {
        const quote = await fetchAndCache(symbol);
        log(`Stock price refreshed: ${symbol} $${quote.price}`);
      } catch (e) {
        log(`Stock price fetch failed for ${symbol}:`, e.message);
      }
    }
  }

  return { symbolFor, setSymbol, quoteFor, snapshotLine, refreshConfigured };
}

module.exports = { createStockTicker, normalizeSymbol };
