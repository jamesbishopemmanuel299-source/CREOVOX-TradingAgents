# CREOVOX AI Trading — ChatGPT MCP

A read-only market research MCP server for ChatGPT. It exposes public market quotes, technical analysis and a demo position-size calculator.

## Tools

- `get_market_quote`: latest available Yahoo Finance chart quote for supported symbols.
- `analyze_market`: EMA20, EMA50, RSI14, ATR14 and momentum-based technical bias.
- `calculate_demo_position_size`: simplified risk-budget and units calculation.

Supported aliases include BTCUSD, ETHUSD, XAUUSD (gold futures proxy), EURUSD, GBPUSD and USDJPY. Other Yahoo Finance tickers may also work.

## Safety

- Analysis and calculations only. There is no broker connection and no order-placement tool.
- Market data may be delayed, incomplete or unavailable.
- XAUUSD maps to the GC=F gold-futures ticker, not a broker's exact spot-gold feed.
- The position-size calculator returns theoretical units only. Broker lot size, contract size, tick value, leverage and account currency must be checked separately.
- Never treat a model-generated bias as a guaranteed signal.

## Deploy on Render

1. Create a new **Web Service** from this repository.
2. Set **Root Directory** to `chatgpt-mcp`.
3. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
4. No API key or broker secret is required for this read-only version.
5. After deployment, check `https://YOUR-SERVICE.onrender.com/health`.
6. Your ChatGPT MCP endpoint is `https://YOUR-SERVICE.onrender.com/mcp`.

## Connect to ChatGPT

If your ChatGPT account/workspace supports custom MCP apps, open ChatGPT on the web, go to Plugins / Apps, choose **Add custom MCP server**, enter the public HTTPS endpoint ending in `/mcp`, and follow the security confirmation and tool-discovery steps. Availability depends on plan, workspace permissions and ChatGPT surface. A public deployment does not automatically install or publish the app in ChatGPT.
