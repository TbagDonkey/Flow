# Flow

Live order flow dashboard (BTC by default, coin switcher). Shows spot vs perp CVD, spot premium, OI vs price, funding, liquidations, book depth and a bias summary across Hyperliquid, Blofin, Binance, KuCoin, Coinbase and Bybit, with spot flow also from Bybit, OKX, Bitget and Gate spot. Watchlist, Pre-move and Top 500 read spot flow from every spot venue too (recent trades for venues without taker volume), and divergence and pattern flow fall back to OKX spot taker volume for coins Binance spot does not list.

Open `index.html` in a browser. No API keys needed.

## Timeframes

The timeframe picker at the top drives the whole Coin tab, the Market tab and Top 25. On Scanner, 3 drives, Patterns (with its results log) and Indexes it shows All or one timeframe, offers only the ones that tab reads, and each tab keeps its own choice. On Indexes it also sets the window of the risk on / off read: All reads 24h, 1d 24h, 1w 7d and 1M 30d. It filters what is shown; scans, logs and alerts always cover every timeframe. Columns that do not follow the picker show 30m, 4h, 12h, 24h and 7d.

## Filters

Every list has the same coin groups (Watchlist, Top 500, Stocks, Indexes), a search, a direction, and one shared "Only where I trade" tick (`FQ`, `mineOk`, `keepC`). They change what is shown and shared, never alerts or logs. 1h on Scanner and 3 drives is read by the page only (`DVT`), so it is not in the GitHub scanner, its logs, Discord or browser alerts. Not offered, because there is no data for it: spot sections and flow for stocks and indexes, volume and POCs for indexes, and Strength for indexes.

## Market tab

Two rows of buttons. The first picks the coins: Watchlist, Top 500, Stocks or Indexes. The second picks the section, which then shows that group: All coins, Most bullish, Most bearish, Pre-move, Signals (spot bidding, spot selling, short squeezes) and Signal log (24 hours). Stocks and indexes have no spot market, so they only have the first three (All, Rising most and Falling most for indexes). `#watchlist`, `#top500`, `#stocks` and `#market-indexes` link to each group. Indexes use the Scanner's index candles (`ixRows`, `ixTable`, shared with Top 25); 1m reads as 5m.

Top 500 coins off the watchlist are read lightly (`liteCoin`): perps on the picked timeframe's own candles, spot and positions from the shared reading (`fx`), no 3 minute absorption check, and walls and volume profiles only for the rows on screen. This, and the order things load in, keeps the page inside the exchanges' request limits.

## Top 25 tab

The 25 coins (Top 500 plus the watchlist) trading furthest above their own normal volume on the last closed candle of the picked timeframe, spot and perps added together (`TP` code, `#top25`). Normal is the last 24 hours for timeframes up to 1h and the last 7 days above that; 1w reads as 1d. Coins that traded under $150K times the square root of the candle's hours are left out. Coins already up or down 25% in 24 hours are listed apart under the table. It ranks activity, not direction: beside the volume it shows spot flow, the same volume reading on 5m, 15m, 30m and 1h, any live divergence or pattern, positions, perp flow and funding.

Spot comes from the Top 500's candle reading (`scCandle`). Perps are read per coin from Binance, or Bybit where Binance has no market, and held under 1,200 Binance requests a minute. If one half does not load, the page says so and ranks on the other.

Pick the Watchlist, Top 500, Stocks or Indexes. Stocks are ranked on Hyperliquid perp candles (`tpStk`), indexes by the size of the last candle against their average one.

## Coin sheet

On the Coin tab, under the bias, a sheet for the picked coin with four sections to browse, each with its own chart: **Divergences** (candles with RSI 14, the divergence lines, trigger level and past triggers, plus every timeframe's state), **Patterns** (one pattern at a time on the chart with its entry, stop, half and full target), **Levels** (every POC per exchange, Monday high and low and the opens, nearest ones labelled) and **History** (this coin's divergence triggers, pattern results and Top 500 signals). It follows the coin and the timeframe picker, and uses the Scanner's and Patterns tab's code and settings. Patterns run on 2h and up only.

## Saved history

`.github/workflows/record.yml` runs `scripts/record.mjs` every 15 minutes on GitHub, whether or not the page is open, and saves the results to the `data` branch (rewritten as one commit each run, so the repo stays small). The page loads it on open and every 5 minutes: index history (30 days), the Top 500 list and signal log (spot bidding and selling over 30m, 1h, 4h, 12h and 1d), Hyperliquid and Bybit open interest and funding, and each watchlist coin's 24h volume profile and lasting walls. Run it by hand from the Actions tab (Record history, Run workflow). If CoinGecko rate-limits the runner, add a free CoinGecko demo key as the repo secret `CG_KEY`.

## Stocks

The stocks (NVDA, META, GOOGL, AAPL, MSFT, AMZN, TSLA, SPCX, MU, SKHY, SNDK, INTC, NBIS, AMD, CRWV, CRCL) come from Hyperliquid's builder-dex perps only, using the dex with the most open interest (volume in the scanners). They are in the `WATCH` list, so the recorder, scanner and pattern scripts pick them up, and get their own Stocks list in Market, Top 25, Scanner, 3 drives and Patterns. The list lives twice: `STOCKS` near `WATCH`, and `STK` in the `DVCORE` block; keep them the same.

## Indexes tab

TOTAL, TOTAL2, TOTAL3, OTHERS, dominance, stablecoin share and ratios from CoinGecko, plus the S&P 500 and XYZ100 perps from Hyperliquid, with a risk on / off read and the same RSI divergence and POC table as the Scanner. They are also a list of their own in Market, Top 25, Scanner, 3 drives and Patterns, and are left out of browser alerts. They have no flow data, so on Discord they ping by their own rule: a divergence at a level on 30m and up, once when it forms and once when a close confirms it. The list is TOTAL, TOTAL2, TOTAL3, OTHERS, BTC.D, ETH.D, SOL.D, OTHERS.D, USDT.D, USDC.D, USDT.D+USDC.D, OTHERS/BTC, BTC/GOLD (Bitcoin's market cap over PAXG), DXY, the S&P 500 and XYZ100. DXY is worked out from Hyperliquid's euro, yen and pound perps, 83% of the index, with the rest held at its latest daily rate. USDT.D and USDC.D each use their own supply over time (CoinGecko, with Coin Metrics' public archive for older weeks) and the USDC/USDT price. The total counts the top 125 coins without wrapped, staked or tokenised-asset entries.

## Scanner tab

One card per coin, with its divergences and chart patterns stacked. Each signal is marked with flow, against flow or mixed: a divergence by its flow reading, a pattern by its flow colour now if it is being followed, else the reading behind its break. Coins with an A setup come first, then those with the most signals with flow. **Mixed** means flow backs strong signals (a divergence at a level, or a pattern) both ways. Only patterns that broke or confirmed within their last 20 candles count; forming and older ones are listed inside the card. Each div says which one fired, forming or confirmed, or that it broke. A broken div is listed but not counted, until a new div forms on that timeframe or 20 of its candles pass. Once RSI closes back through 50 on its timeframe a div is finished, whatever its status: it leaves the card, stops counting and cannot be an A setup or ping. The log still follows it to its result. The log keeps how many other signals agreed at each trigger (`sk`), to test whether stacked setups win more. The Indexes tab stacks the same way without flow, as indexes have none.

Each card also shows the coin's daily trend colour and the date it last changed, worked out in the page from closed daily candles: green or red when the Hull average, EMA 13/34 and Supertrend 10 x 2.5 agree, yellow when they do not. A list above the cards shows the changes of the last 7 days. The Indexes tab has the same. It does not affect the order, A setups or alerts.

RSI divergences (5m to 1M) into POCs and key levels, as a live list of the watchlist (or the Top 500 with $5M+ volume, the stocks or the indexes). POCs per exchange (Binance, Bybit, OKX, Coinbase, Hyperliquid). Each setup at a level gets a flow reading, and every confirmed divergence is logged with its result, as is every forming one at a level.

- **Forming or confirmed**: a forming divergence fires as soon as the second low (or high) makes it, even while that candle is open, so it can still vanish before the candle closes. It is confirmed when a later candle closes past the div candle's body. Both can be A setups and alert under the same rules, once each, and the message names which one fired. A forming one alerts only while new (its candle open, or closed within the last 3). The log scores them separately: confirmed ones in `log`, forming ones at a level in `rlog`, from the div candle's close, or from the price when first seen inside an open candle (`o`).
- **Results**: each logged div has its % move from entry, before fees, at two points: the first candle close with RSI back at 50, and the close with RSI at 70 (30 for bearish). It is stopped if price goes past its low (high) first, a wick is enough. Until then it is running, at its move now. Same on the Coin tab. The code is `score` in the `DVCORE` block.
- **A setup**: at a level with flow backing it. Listed first, and the only kind that alerts. Browser alerts cover every A setup; Discord only those on 30m and up with a target at least as far away as the stop. Stocks have no spot flow to read, so they do not become A setups. 5m and 15m setups sit below 30m and up.
- **Reward / risk**: distance to the target (next POC the other way) over distance to the divergence's low or high, from the trigger close, or from the price now while the divergence is still forming. Under 1 is amber.
- **Stretched**: a third list beside By coin and Active divs. Coins with RSI 14 past 80 or under 20 on one timeframe, or past 70 / under 30 on two or more from 30m up, those with a divergence against the stretch first. It counts for 20 candles or while the divergence runs, and ends when RSI closes back through 50. Beside each is the nearest POC, Monday level or open within the Scanner's ATR distance, and a count of six signs of a turn (absorption, spot flip, funding, flush, failed break, volume climax), out of those the coin has data for. Flush is open interest only, as no exchange offers past liquidations per coin. No alerts. The GitHub scanner logs each divergence on a stretched coin with its signs as `tlog` in `scan.json` (watchlist on every timeframe, other coins on 2h and up), and the page shows the results per sign. Rules: `ST`, `TS`, `stretchOf` and `turnSigns` in the `DVCORE` block.
- **Strength**: a fourth list, the coins that beat BTC (stocks: the S&P 500) the most and the least over 24h, 7 days and 30 days on closed 4h candles, ranked three parts on 30 days and one part on 7. The Stretched list shows the same reading per coin, and the scanner logs it with each divergence. Code: `strength` in the `DVCORE` block.
- **Weekly Risk Regime tier**: the Risk-Regime page's six weekly inputs, read by the GitHub scanner once at each weekly close (Monday 00:00 UTC), with Hyperliquid's XYZ100 perp standing in for QQQ. Crypto setups that go against it are marked. It is a warning, not a filter.

`.github/workflows/scan.yml` runs `scripts/scan.mjs` every 5 minutes (GitHub often runs it later), saving to the `scan` branch, and posts to Discord when a coin has an A setup on 30m or up with reward at least equal to risk. Add a Discord webhook URL as the repo secret `DISCORD_WEBHOOK` to turn that on. The divergence, POC and flow code lives once, in the `DVCORE` block of `index.html`, and the script reads it from there.

## 3 drives tab

Three pushes to a new price high on three lower RSI peaks (lows and rising RSI for bullish), with no RSI close through 50 from the first to the third, on every timeframe from 5m to 1M. **Forming** fires as soon as the third peak shows, **Confirmed** when a candle close confirms it. Shows both as a list, one row per setup with its stop past the third peak and a chart that opens on tap, coins with two in, and recently finished ones. Covers the watchlist, the Top 500 with $5M+ volume, stocks and indexes. Coins and indexes are read live, and so are stocks when Stocks is picked; on All, stocks come from the GitHub scanner, which saves them as `d3` in `scan.json`, with the other coins on 2h and up so the list fills quickly. The scanner also posts watchlist coins and indexes to Discord, every timeframe, once as forming and once as confirmed. The code is `drives` in the `DVCORE` block, with its settings in `D3`.

## Highlights tab

A one-page brief that updates itself while open, for the timeframe picked (15m, 30m, 1h, 2h, 4h, 12h, 1d or 1w, set up in `HIP`): the market read from Indexes, most bought and most sold on spot, setups to watch (confirmed divergences and 3 drives), and daily trend flips. Share draws it as an image and opens the device's share menu; where pictures cannot be shared it offers save and copy. Sections still loading or out of date are left out of the image. The page and the image are both made from one object (`hiModel`). It reads only the candles it shows (`hiNeeds`), unless browser alerts are on.

## Coin overview image

Share on the Coin tab (or on a Scanner card) draws the coin as one image on the picked timeframe: flow, chart, signals, levels, divergences, patterns and positioning, numbers and short labels only. It waits for the coin's other timeframes and levels to load, and names anything it had to leave out (`ovWait`, `ovModel`, `ovDraw`).

Every Market section (Signal log included), Top 25, the Scanner, 3 drives, Patterns and Indexes tabs each have a Share button that draws the list on screen, with its filters, sort and timeframe, as one image in the same look (`SRB` holds a builder per list, `srDraw` draws them all). Long lists stop at 15 to 25 rows and say how many more there are. If candles are still loading after 30 seconds the image says so. All shared images leave out stops, targets and results, and carry no name, date, source or footer.

## Patterns tab

Chart patterns on 2h, 4h, 12h, 1D and 1W for the watchlist, the Top 500 ($5M+ volume), the stocks or the indexes, from the TradingView script "All Chart Patterns": breaking now, confirmed and forming, each with its break level, stop, half target, full target and reward for risk.

A shape has to stand up on the candles. Triangles, wedges and rectangles need price to travel between both lines (at least 4 turns and 5 separate touches, both lines touched early and late, no long stretch without a touch, wicks inside). Tops need evenly spaced swings and nothing higher just before them, and bottoms the same the other way up. A forming head and shoulders is dropped once price passes its right shoulder, and a forming flag or pennant once a candle closes out of the wrong side. Forming patterns show, and alert, once price is within 2 ATR of the level. When these rules change, the results log starts again from a replay, and the old one stays under `log/rules-N`.

The page, the coin cards' counts, the results log totals and Discord use double and triple tops and bottoms, head and shoulders both ways, rectangles, and rising and falling wedges. The other types are still detected and logged. Tick them in the tab's Settings to see them on this device, or add them to `ON` in the `PTCORE` block to bring them back everywhere, Discord included.

One card per coin; open it for every pattern with its levels. Coins breaking or confirmed within their last 2 candles come first (highest timeframe, then most patterns agreeing), then the rest still in play (most agreeing first), then coins with only forming patterns, nearest to breaking first. The card says when a coin's patterns point both ways, including on a timeframe or side the filters hide. The timeframe picker works here (see Timeframes).

- **Break**: a lower-timeframe candle closes past the level (30m for 2h, 1h for 4h, 2h for 12h, 4h for 1D, 1D for 1W). **Confirmed**: the pattern's own candle closes past it. **Fakeout**: the lower timeframe closed past it but the pattern's own candle closed back inside.
- **Early warning** (head and shoulders, both ways): the first time price pokes through the neckline of one that is still forming, wicks included, before the lower timeframe closes past it. One Discord ping per pattern, in the forming channel, on the next scanner run. The page shows it live.
- Flow behind a break: Binance spot taker flow and volume, perp flow, open interest and funding. It is logged, not used as a filter, until the results show whether it helps.
- **Flow colours (testing)**: after a pattern confirms, spot and perp flow and open interest are re-read on every lower-timeframe close (`flowStep` in `PTCORE`). Shown as green (with it), red (against) or grey (mixed); logged in more detail as with it, fading, turning, against (turned and back through the break level) and back with it. Spot is Binance, perps and open interest OKX. Colours stay off Discord by default; the repo variable `FLOW_ALERTS` = `all` sends them all, marked testing. Finished trades go to `flow/YYYY-MM.csv` with every reading. `scripts/replay.mjs` (`replay.yml`, monthly or by hand) runs the same rules over the whole results log with Binance's archive of spot and perp flow and saves to the `replay` branch.
- Results log: every confirmed pattern with how far it got, half and full target, whether price reversed at the target or carried on, and how it did against random entries around the same time.

`.github/workflows/patterns.yml` runs `scripts/patterns.mjs` every 15 minutes (GitHub often runs it later) and saves to the `patterns` branch: `patterns.json` for the page, and `log/YYYY-MM.csv` with one row per finished pattern. Nothing in the log is deleted. The first run of each chart replays its last 1000 candles so the log starts with history. Discord gets watchlist breaks, confirmations and fakeouts on 4h and up: add a webhook as the repo secret `DISCORD_PATTERNS_WEBHOOK`, or it uses `DISCORD_WEBHOOK`. A pattern whose shape only became complete more than a candle after its level broke is shown and logged but not alerted.

The pattern code lives once, in the `PTCORE` block of `index.html`, and the script reads it from there. It is the TradingView script converted line by line, so change both together.

## Opening the page

What each coin is called on each exchange is kept in the browser, so a return visit starts straight away and checks the lists in the background. A first visit waits for the lists, 3 seconds at most. Each tab loads its own data when it is opened: the Watchlist fills while it is on screen, and the saved scanner and pattern results follow the coin's own data on the Coin tab.

## In the background

On a phone or tablet the page closes its feeds and stops its timers 10 seconds after it leaves the screen. When it comes back it reconnects, loads only the time it missed, and shows a small note at the bottom until that is done. On a computer it keeps running in a background tab, so browser alerts still arrive. A feed that goes silent without closing is reconnected on its own.
