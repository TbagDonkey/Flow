# Backtest: pattern target and stop, divergence entry

61 coins on Binance spot, 730 days, 19974 confirmed patterns on 4h, 12h, 1d. Averages are ± 2 standard errors, after costs. A margin that crosses 0 is not proof of anything.

Skipped: CL, FARTCOIN, GRASS, MON, MOODENG, POPCAT, SILVER, SP500, XYZ100, GOLD. Only coins that still trade are included, which flatters longs. Funding is not included.

## The rule (double and triple tops and bottoms, H&S)

| Group | Trades | Won | Reward:risk | Avg R | Better than chance | Avg R, double costs |
|---|---|---|---|---|---|---|
| Straight in at confirmation | 3837 | 52% | 1.0 | +0.13 ± 0.11 | +0.12 ± 0.11 | +0.11 ± 0.11 |
| Div entry, 4R or more: all | 1371 | 19% | 5.1 | +0.11 ± 0.24 | +0.14 ± 0.24 | +0.06 ± 0.24 |
| First 60% of the period | 810 | 20% | 5.0 | +0.14 ± 0.35 | +0.17 ± 0.35 | +0.10 ± 0.35 |
| **Last 40%** | 561 | 19% | 5.2 | +0.06 ± 0.31 | +0.11 ± 0.32 | +0.01 ± 0.31 |

## Pass mark, on the last 40%

- PASS: 100 trades or more
- FAIL: Average +0.2R or more
- PASS: Profitable with costs doubled
- PASS: Profitable without the best coin (LINK)

**Does not pass.** No paper trading on this version.

## Minimum reward and div timeframe

| Group | Trades | Won | Reward:risk | Avg R | Better than chance | Avg R, double costs |
|---|---|---|---|---|---|---|
| Any div, no minimum | 2635 | 40% | 1.8 | +0.14 ± 0.14 | +0.14 ± 0.14 | +0.11 ± 0.14 |
| Any div, 2 minimum R | 2011 | 30% | 2.7 | +0.14 ± 0.18 | +0.16 ± 0.17 | +0.11 ± 0.18 |
| Any div, 3 minimum R | 1643 | 23% | 3.8 | +0.11 ± 0.20 | +0.13 ± 0.19 | +0.07 ± 0.20 |
| Any div, 4 minimum R | 1371 | 19% | 5.1 | +0.11 ± 0.24 | +0.14 ± 0.24 | +0.06 ± 0.24 |
| 5m div, no minimum | 2489 | 40% | 1.8 | +0.12 ± 0.15 | +0.12 ± 0.14 | +0.10 ± 0.15 |
| 5m div, 2 minimum R | 1866 | 29% | 2.8 | +0.11 ± 0.19 | +0.13 ± 0.18 | +0.08 ± 0.19 |
| 5m div, 3 minimum R | 1501 | 22% | 3.9 | +0.09 ± 0.21 | +0.11 ± 0.20 | +0.05 ± 0.21 |
| 5m div, 4 minimum R | 1241 | 18% | 5.2 | +0.09 ± 0.25 | +0.11 ± 0.25 | +0.04 ± 0.25 |
| 15m div, no minimum | 1921 | 38% | 2.1 | +0.14 ± 0.18 | +0.14 ± 0.17 | +0.11 ± 0.18 |
| 15m div, 2 minimum R | 1437 | 29% | 3.2 | +0.16 ± 0.20 | +0.18 ± 0.19 | +0.13 ± 0.20 |
| 15m div, 3 minimum R | 1106 | 22% | 4.3 | +0.11 ± 0.24 | +0.14 ± 0.23 | +0.07 ± 0.24 |
| 15m div, 4 minimum R | 888 | 19% | 5.6 | +0.16 ± 0.30 | +0.21 ± 0.29 | +0.11 ± 0.30 |
| 30m div, no minimum | 1408 | 37% | 2.4 | +0.18 ± 0.22 | +0.19 ± 0.21 | +0.15 ± 0.21 |
| 30m div, 2 minimum R | 1051 | 28% | 3.3 | +0.17 ± 0.27 | +0.21 ± 0.26 | +0.14 ± 0.27 |
| 30m div, 3 minimum R | 805 | 23% | 4.6 | +0.20 ± 0.33 | +0.25 ± 0.33 | +0.16 ± 0.33 |
| 30m div, 4 minimum R | 620 | 19% | 5.9 | +0.21 ± 0.40 | +0.30 ± 0.40 | +0.17 ± 0.40 |

## Leave when the div fails (version B)

| Group | Trades | Won | Reward:risk | Avg R | Better than chance | Avg R, double costs |
|---|---|---|---|---|---|---|
| Any div, no minimum | 4734 | 6% | 1.9 | +0.01 ± 0.04 | - | -0.02 ± 0.04 |
| Any div, 2 minimum R | 3549 | 5% | 3.0 | +0.02 ± 0.06 | - | -0.01 ± 0.06 |
| Any div, 3 minimum R | 2840 | 5% | 4.2 | +0.00 ± 0.08 | - | -0.04 ± 0.08 |
| Any div, 4 minimum R | 2288 | 5% | 5.5 | +0.02 ± 0.12 | - | -0.03 ± 0.12 |

## What waiting for the div costs (all patterns)

| Minimum | Entered | Missed: went to target | Avoided: went to stop | No entry, other |
|---|---|---|---|---|
| none | 14245 | 1938 | 1933 | 1843 |
| 2 | 13096 | 2351 | 1983 | 2529 |
| 3 | 12229 | 2556 | 2085 | 3089 |
| 4 | 11427 | 2692 | 2241 | 3599 |

## By setup (any div, 4R or more)

| Group | Trades | Won | Reward:risk | Avg R | Better than chance | Avg R, double costs |
|---|---|---|---|---|---|---|
| Double Top | 84 | 20% | 4.8 | -0.00 ± 0.77 | -0.13 ± 0.76 | -0.05 ± 0.78 |
| Double Bottom | 176 | 17% | 5.0 | -0.11 ± 0.62 | +0.09 ± 0.63 | -0.15 ± 0.62 |
| Triple Top | 46 | 24% | 5.8 | +0.41 ± 1.03 | +0.20 ± 1.08 | +0.36 ± 1.03 |
| Triple Bottom | 98 | 11% | 4.7 | -0.36 ± 0.51 | -0.16 ± 0.50 | -0.39 ± 0.51 |
| Head & Shoulders | 534 | 23% | 5.1 | +0.26 ± 0.43 | +0.11 ± 0.43 | +0.21 ± 0.43 |
| Inverse Head & Shoulders | 433 | 17% | 5.2 | +0.11 ± 0.55 | +0.32 ± 0.55 | +0.06 ± 0.55 |
| Bull Flag | 152 | 15% | 6.7 | -0.01 ± 0.52 | +0.09 ± 0.52 | -0.07 ± 0.51 |
| Bear Flag | 308 | 24% | 6.5 | +0.38 ± 0.51 | +0.20 ± 0.53 | +0.33 ± 0.51 |
| Bull Pennant | 210 | 7% | 7.6 | -0.60 ± 0.36 | -0.38 ± 0.37 | -0.65 ± 0.34 |
| Bear Pennant | 476 | 17% | 7.9 | -0.05 ± 0.45 | -0.22 ± 0.45 | -0.11 ± 0.45 |
| Rising Wedge | 678 | 18% | 5.4 | +0.13 ± 0.32 | +0.12 ± 0.32 | +0.08 ± 0.32 |
| Falling Wedge | 2509 | 12% | 7.9 | -0.11 ± 0.25 | +0.11 ± 0.26 | -0.15 ± 0.25 |
| Ascending Triangle | 670 | 21% | 5.5 | +0.23 ± 0.29 | +0.10 ± 0.28 | +0.19 ± 0.29 |
| Descending Triangle | 1551 | 13% | 7.8 | +0.08 ± 0.31 | +0.19 ± 0.32 | +0.05 ± 0.31 |
| Symmetrical Triangle | 3036 | 15% | 7.8 | +0.05 ± 0.22 | +0.05 ± 0.22 | +0.01 ± 0.22 |
| Rectangle Top | 87 | 9% | 4.6 | -0.59 ± 0.43 | -0.54 ± 0.45 | -0.61 ± 0.44 |
| Rectangle Bottom | 92 | 18% | 4.7 | +0.02 ± 0.65 | +0.09 ± 0.67 | -0.01 ± 0.65 |
| Cup with Handle | 49 | 8% | 5.7 | -0.56 ± 0.56 | -0.49 ± 0.57 | -0.60 ± 0.56 |
| Inverted Cup with Handle | 20 | 20% | 5.8 | +0.40 ± 2.13 | +0.25 ± 2.33 | +0.36 ± 2.13 |

## By timeframe and side

| Group | Trades | Won | Reward:risk | Avg R | Better than chance | Avg R, double costs |
|---|---|---|---|---|---|---|
| 4h | 869 | 19% | 5.3 | +0.11 ± 0.28 | +0.13 ± 0.28 | +0.05 ± 0.28 |
| 12h | 357 | 21% | 4.8 | +0.11 ± 0.36 | +0.14 ± 0.35 | +0.08 ± 0.36 |
| 1d | 145 | 20% | 4.5 | +0.09 ± 0.44 | +0.24 ± 0.42 | +0.07 ± 0.44 |
| Longs | 707 | 16% | 5.1 | -0.01 ± 0.42 | +0.20 ± 0.42 | -0.06 ± 0.42 |
| Shorts | 664 | 22% | 5.1 | +0.23 ± 0.41 | +0.09 ± 0.41 | +0.19 ± 0.41 |

## Spot flow between the two div points

| Group | Trades | Won | Reward:risk | Avg R | Better than chance | Avg R, double costs |
|---|---|---|---|---|---|---|
| With the trade | 365 | 21% | 4.9 | +0.25 ± 0.37 | +0.26 ± 0.38 | +0.20 ± 0.37 |
| Flat | 246 | 18% | 5.0 | +0.08 ± 0.40 | +0.03 ± 0.43 | +0.04 ± 0.40 |
| Against the trade | 760 | 19% | 5.1 | +0.05 ± 0.27 | +0.13 ± 0.27 | +0.00 ± 0.27 |
