import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT || 3000);
const APP_NAME = "CREOVOX AI Trading";
const APP_VERSION = "1.0.0";

const SYMBOLS = {
  BTC: "BTC-USD", BTCUSD: "BTC-USD", "BTC/USD": "BTC-USD",
  ETH: "ETH-USD", ETHUSD: "ETH-USD", "ETH/USD": "ETH-USD",
  GOLD: "GC=F", XAUUSD: "GC=F", "XAU/USD": "GC=F",
  EURUSD: "EURUSD=X", "EUR/USD": "EURUSD=X",
  GBPUSD: "GBPUSD=X", "GBP/USD": "GBPUSD=X",
  USDJPY: "JPY=X", "USD/JPY": "JPY=X",
  SPX: "^GSPC", NAS100: "^NDX"
};

function resolveSymbol(input) {
  const key = input.trim().toUpperCase();
  return SYMBOLS[key] || input.trim().toUpperCase();
}

async function loadChart(symbol, range = "3mo", interval = "1d") {
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  url.searchParams.set("range", range);
  url.searchParams.set("interval", interval);
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 CREOVOX-AI-Trading/1.0" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Market data provider returned HTTP ${response.status}`);
  const json = await response.json();
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error(json?.chart?.error?.description || "No market data returned for this symbol.");
  const q = result.indicators?.quote?.[0] || {};
  const rows = (result.timestamp || []).map((t, i) => ({
    time: new Date(t * 1000).toISOString(),
    open: q.open?.[i], high: q.high?.[i], low: q.low?.[i],
    close: q.close?.[i], volume: q.volume?.[i]
  })).filter(x => Number.isFinite(x.close));
  if (rows.length < 25) throw new Error("Not enough historical candles to calculate indicators.");
  return { rows, currency: result.meta?.currency || "unknown", name: result.meta?.longName || result.meta?.shortName || symbol };
}

function ema(values, period) {
  const k = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const next of values.slice(period)) value = next * k + value * (1 - k);
  return value;
}
function rsi(values, period = 14) {
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gains += d; else losses -= d;
  }
  let avgGain = gains / period, avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}
function round(value, digits = 4) {
  return Number(value.toFixed(digits));
}

function createServer() {
  const server = new McpServer({ name: APP_NAME, version: APP_VERSION });

  server.registerTool("get_market_quote", {
    title: "Get live market quote",
    description: "Fetch the latest available public market price for Bitcoin, Ethereum, gold futures, selected forex pairs or indices. Returns provider timestamp and currency. Data may be delayed.",
    inputSchema: { symbol: z.string().min(1).describe("Examples: BTCUSD, ETHUSD, XAUUSD, EURUSD, GBPUSD, USDJPY") }
  }, async ({ symbol }) => {
    try {
      const ticker = resolveSymbol(symbol);
      const { rows, currency, name } = await loadChart(ticker, "5d", "15m");
      const latest = rows.at(-1);
      const previous = rows.at(-2);
      const change = previous ? latest.close - previous.close : 0;
      const pct = previous ? change / previous.close * 100 : 0;
      return { content: [{ type: "text", text: JSON.stringify({
        symbol: symbol.toUpperCase(), provider_symbol: ticker, name,
        price: latest.close, currency, candle_time: latest.time,
        change: round(change, 6), change_percent: round(pct, 3),
        source: "Yahoo Finance chart feed", delayed_or_incomplete: true
      }, null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: `Quote unavailable: ${error.message}` }] };
    }
  });

  server.registerTool("analyze_market", {
    title: "Analyse a market",
    description: "Calculate EMA20, EMA50, RSI14, recent momentum and ATR-like average true range from public daily candles. Gives an educational technical bias, not a guaranteed prediction or an executable order.",
    inputSchema: {
      symbol: z.string().min(1).describe("BTCUSD, ETHUSD, XAUUSD, EURUSD, GBPUSD, USDJPY or a Yahoo Finance ticker"),
      horizon: z.enum(["short", "swing"]).default("short").describe("short uses hourly candles; swing uses daily candles")
    }
  }, async ({ symbol, horizon }) => {
    try {
      const ticker = resolveSymbol(symbol);
      const interval = horizon === "short" ? "1h" : "1d";
      const range = horizon === "short" ? "3mo" : "1y";
      const { rows, currency, name } = await loadChart(ticker, range, interval);
      const closes = rows.map(x => x.close);
      const highs = rows.map(x => x.high ?? x.close);
      const lows = rows.map(x => x.low ?? x.close);
      const last = rows.at(-1);
      const e20 = ema(closes, 20), e50 = ema(closes, 50);
      const r = rsi(closes, 14);
      const tr = rows.slice(-14).map((x, i, arr) => {
        const prev = rows[rows.length - 14 + i - 1]?.close ?? x.close;
        return Math.max((x.high ?? x.close) - (x.low ?? x.close), Math.abs((x.high ?? x.close) - prev), Math.abs((x.low ?? x.close) - prev));
      });
      const atr = tr.reduce((a,b)=>a+b,0)/tr.length;
      const momentum = (last.close / closes[Math.max(0, closes.length - 6)] - 1) * 100;
      const bullish = last.close > e20 && e20 > e50 && r >= 50 && momentum > 0;
      const bearish = last.close < e20 && e20 < e50 && r <= 50 && momentum < 0;
      const bias = bullish ? "BULLISH" : bearish ? "BEARISH" : "MIXED / WAIT";
      const confidence = bullish || bearish ? "conditions aligned; confirmation still required" : "indicators are mixed; avoid forcing a trade";
      return { content: [{ type: "text", text: JSON.stringify({
        symbol: symbol.toUpperCase(), provider_symbol: ticker, name, horizon, interval,
        last_price: last.close, currency, candle_time: last.time,
        indicators: { EMA20: round(e20), EMA50: round(e50), RSI14: round(r, 2), ATR14: round(atr), momentum_percent: round(momentum, 2) },
        technical_bias: bias, interpretation: confidence,
        risk_note: "Wait for price-action confirmation. This is technical analysis, not financial advice or a guaranteed signal.",
        data_source: "Yahoo Finance chart feed"
      }, null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: `Analysis unavailable: ${error.message}` }] };
    }
  });

  server.registerTool("calculate_demo_position_size", {
    title: "Calculate demo position size",
    description: "Calculate risk budget and units from account balance, risk percentage, entry and stop-loss prices. This tool only calculates; it never places orders.",
    inputSchema: {
      account_balance: z.number().positive(),
      risk_percent: z.number().positive().max(5).default(1),
      entry_price: z.number().positive(),
      stop_loss: z.number().positive()
    }
  }, async ({ account_balance, risk_percent, entry_price, stop_loss }) => {
    if (entry_price === stop_loss) return { isError: true, content: [{ type: "text", text: "Entry and stop-loss must be different." }] };
    const riskAmount = account_balance * risk_percent / 100;
    const distance = Math.abs(entry_price - stop_loss);
    const units = riskAmount / distance;
    const direction = stop_loss < entry_price ? "BUY" : "SELL";
    return { content: [{ type: "text", text: JSON.stringify({
      mode: "DEMO CALCULATION ONLY", direction, account_balance,
      risk_percent, maximum_risk_amount: round(riskAmount, 2),
      entry_price, stop_loss, price_distance: round(distance, 8),
      theoretical_units: round(units, 8),
      note: "Units are a simplified price-risk calculation. Convert to broker-specific lots/contracts using the instrument's contract size, tick value and account currency before placing any demo trade. No order was sent."
    }, null, 2) }] };
  });

  return server;
}

const httpServer = http.createServer(async (req, res) => {
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, service: APP_NAME, version: APP_VERSION, mode: "analysis-only" }));
  }
  if (req.url !== "/mcp") {
    res.writeHead(404, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "Not found" }));
  }
  if (req.method === "GET" || req.method === "DELETE") {
    res.writeHead(405, { Allow: "POST", "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "This stateless MCP endpoint accepts POST requests." }));
  }
  try {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const mcp = createServer();
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
    res.on("close", () => { transport.close(); mcp.close(); });
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid MCP request", message: error.message }));
    }
  }
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`${APP_NAME} MCP listening on port ${PORT}`);
});
