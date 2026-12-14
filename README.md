# Flow

Live order flow dashboard (BTC by default, coin switcher). Shows spot vs perp CVD, spot premium, OI vs price, funding, liquidations, book depth and a bias summary across Hyperliquid, Blofin, Binance, KuCoin, Coinbase and Bybit.

Open `index.html` in a browser. No API keys needed.

## Saved history

`.github/workflows/record.yml` runs `scripts/record.mjs` every 15 minutes on GitHub, whether or not the page is open, and saves the results to the `data` branch (rewritten as one commit each run, so the repo stays small). The page loads it on open and every 5 minutes: the Top 500 list and signal log (spot bidding and selling over 30m, 1h, 4h, 12h and 1d), Hyperliquid and Bybit open interest and funding, and each watchlist coin's 24h volume profile and lasting walls. Run it by hand from the Actions tab (Record history, Run workflow). If CoinGecko rate-limits the runner, add a free CoinGecko demo key as the repo secret `CG_KEY`.
