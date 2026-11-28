#!/usr/bin/env python3
"""Fetch PUBLIC Kalshi crypto market data (no auth, no keys) and write a small kalshi.json.
Used by .github/workflows/kalshi.yml. Standard library only."""
import json, sys, time, urllib.request, urllib.parse, datetime

BASE = "https://api.elections.kalshi.com/trade-api/v2"
UA = {"User-Agent": "tapeline-public-data/1.0", "Accept": "application/json"}

# series -> (asset, kind). Discovered via GET /series?category=Crypto (15-min up/down and hourly/daily above-below ladders).
UPDOWN = {"KXBTC15M": "BTC", "KXETH15M": "ETH", "KXSOL15M": "SOL", "KXXRP15M": "XRP",
          "KXDOGE15M": "DOGE", "KXBNB15M": "BNB", "KXHYPE15M": "HYPE"}
LADDER = {"KXBTCD": "BTC", "KXETHD": "ETH", "KXSOLD": "SOL", "KXXRPD": "XRP", "KXDOGED": "DOGE", "KXBNBD": "BNB", "KXHYPED": "HYPE"}
STRIKES_PER_EVENT = 3     # strikes closest to 50c per event
EVENTS_PER_SERIES = 2     # soonest closing events

def get(path, params):
    url = BASE + path + "?" + urllib.parse.urlencode(params)
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
                return json.load(r)
        except Exception as e:
            print("retry", path, e, file=sys.stderr); time.sleep(1.5)
    return {}

def fetch_open(series, max_ts):
    out, cursor = [], ""
    for _ in range(6):
        p = {"series_ticker": series, "status": "open", "limit": 1000, "max_close_ts": max_ts}
        if cursor: p["cursor"] = cursor
        d = get("/markets", p)
        out += d.get("markets", [])
        cursor = d.get("cursor") or ""
        if not cursor: break
    return out

def f(x):
    try: return round(float(x), 4)
    except Exception: return None

def ts(s):
    return int(datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())

def row(m, asset, kind, series):
    return {"t": m["ticker"], "s": series, "a": asset, "k": kind, "n": m.get("title", ""), "sub": m.get("yes_sub_title") or m.get("no_sub_title") or "",
            "strike": m.get("floor_strike"), "ct": ts(m["close_time"]),
            "yb": f(m.get("yes_bid_dollars")), "ya": f(m.get("yes_ask_dollars")), "nb": f(m.get("no_bid_dollars")), "na": f(m.get("no_ask_dollars")),
            "lp": f(m.get("last_price_dollars")), "v": f(m.get("volume_fp"))}

def main():
    now = int(time.time()); max_ts = now + 36 * 3600
    rows = []
    for s, a in UPDOWN.items():
        ms = sorted(fetch_open(s, max_ts), key=lambda m: m["close_time"])
        for m in ms[:1]:
            rows.append(row(m, a, "15m", s))
    for s, a in LADDER.items():
        ms = fetch_open(s, max_ts)
        ev = {}
        for m in ms: ev.setdefault(m["event_ticker"], []).append(m)
        for et in sorted(ev, key=lambda e: ev[e][0]["close_time"])[:EVENTS_PER_SERIES]:
            def dist(m):
                ya, yb = f(m.get("yes_ask_dollars")), f(m.get("yes_bid_dollars"))
                mid = ((ya or 0) + (yb or 0)) / 2 if (ya is not None and yb is not None) else (ya or 0)
                return abs(mid - 0.5)
            for m in sorted(ev[et], key=dist)[:STRIKES_PER_EVENT]:
                rows.append(row(m, a, "above", s))
    out = {"asof": now, "n": len(rows), "markets": rows}
    path = sys.argv[1] if len(sys.argv) > 1 else "kalshi.json"
    with open(path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    print("wrote", path, len(rows), "markets", file=sys.stderr)
    if not rows: sys.exit(1)

main()
