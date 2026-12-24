# Flow

Live order flow dashboard (BTC by default, coin switcher). Shows spot vs perp CVD, spot premium, OI vs price, funding, liquidations, book depth and a bias summary across Hyperliquid, Blofin, Binance, KuCoin, Coinbase and Bybit.

Open `index.html` in a browser. No API keys needed.

## Saved history

`.github/workflows/record.yml` runs `scripts/record.mjs` every 15 minutes on GitHub, whether or not the page is open, and saves the results to the `data` branch (rewritten as one commit each run, so the repo stays small). The page loads it on open and every 5 minutes: the Top 500 list and signal log (spot bidding and selling over 30m, 1h, 4h, 12h and 1d), Hyperliquid and Bybit open interest and funding, and each watchlist coin's 24h volume profile and lasting walls. Run it by hand from the Actions tab (Record history, Run workflow). If CoinGecko rate-limits the runner, add a free CoinGecko demo key as the repo secret `CG_KEY`.

## Scanner tab

RSI divergences (5m to 1M) into POCs and key levels, as a live list of the watchlist (or the Top 500 with $5M+ volume) plus TOTAL, TOTAL2, TOTAL3, OTHERS, USDT.D and USDC.D. POCs per exchange (Binance, Bybit, OKX, Coinbase, Hyperliquid) on the dashboard's settings: new and naked 1D to 1M, tapped 2D to 1M (nearest, gone after 2 taps), 24 rows from daily candles since 2023-09-01. Each setup at a level gets a flow reading, and every trigger is logged with its result.

`.github/workflows/scan.yml` runs `scripts/scan.mjs` every 5 minutes (GitHub often runs it later), saving to the `scan` branch, and posts to Discord when a coin has a divergence at a level. Add a Discord webhook URL as the repo secret `DISCORD_WEBHOOK` to turn that on. The divergence, POC and flow code lives once, in the `DVCORE` block of `index.html`, and the script reads it from there.
