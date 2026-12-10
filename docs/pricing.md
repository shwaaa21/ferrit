# Pricing model — infrastructure in bands

> Status: **Proposed**, 2026-12-10. Decision ADR-020. Figures below are band
> sizes, not prices: prices are set once real run costs are measured (slice J5).

## What Ferrit charges for

Ferrit charges for what it runs, not for AI:

| Charged by Ferrit | Not charged by Ferrit |
| --- | --- |
| **Auto test runs** — a real browser running an auto test (scheduled runs, "Run now", and the replays that check an AI-authored or fixed script) | AI model usage: authoring, recording clean-up and fix suggestions use the team's **own provider key** and appear on the team's provider bill |
| HTTP checks | |
| Stored evidence (screenshots, videos, network logs) beyond the plan's retention | |

Browser runs are by far the biggest cost (CPU and memory for every run), so
**auto test runs per month** is the unit the bands are built on. HTTP checks are
cheap and are included generously in every band.

## Runs per month

An auto test's monthly runs follow from how often it runs:

```
runs per month = 43,200 ÷ interval in minutes      (30 days)

every 5 min  → 8,640       every 15 min → 2,880
every 10 min → 4,320       every hour   →   720
```

A team's total is the sum over its auto tests, plus manual and authoring runs.
The schedule editor shows each auto test's monthly runs and the team's total
against its band as the interval is changed.

## Bands

| Band | Auto test runs / month | Example | Concurrent runs | Results kept | HTTP monitors |
| --- | --- | --- | --- | --- | --- |
| **Free** | 1,000 | 1 auto test every hour (720) | 1 | 7 days | 10 |
| **Starter** | 10,000 | 3 auto tests every 15 min (8,640) | 2 | 30 days | 50 |
| **Growth** | 50,000 | 10 auto tests every 10 min (43,200) | 5 | 90 days | 200 |
| **Scale** | 250,000 | 25 auto tests every 5 min (216,000) | 15 | 180 days | 1,000 |
| **Custom** | above 250,000 | dedicated runners, regions, SSO | agreed | agreed | agreed |

Every band has: unlimited team members, the minimum 5-minute interval,
screenshots on failure, the recorder, and AI authoring with the team's own key.
Videos and full network logs of failed runs are kept for the band's retention.

## Staying within a band

- At **80%** of the month's runs, owners get an email and an in-app notice, with
  the projected end-of-month total.
- At **100%**, scheduled auto test runs **keep running at a reduced rate** (each
  auto test's interval is doubled for the rest of the month), and owners are told
  which auto tests changed. Monitoring never silently stops; HTTP checks are
  unaffected. Teams can instead opt in to paying for extra runs at a per-1,000
  rate, or move up a band at any time (prorated).
- Runs that fail because the **monitored site** is down count as normal runs.
  Runs that fail because of **Ferrit** (a runner crash, an infrastructure fault)
  don't count.

## How prices will be set

Each band's price is the measured cost of its runs (browser-seconds per run ×
runs per month, plus storage and a share of fixed costs), with a margin, rounded
to a simple monthly figure, with a discount for annual billing. The measurement
comes from the production runner (slice J5): median and 95th-percentile run
duration and memory on a representative set of auto tests.

## Later

- **Ferrit-hosted AI** for teams that don't want to manage a key: a metered extra
  priced per authoring session, off by default.
- **Regions:** running auto tests from several locations would count one run per
  location.
