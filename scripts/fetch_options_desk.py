#!/usr/bin/env python3
"""Build a sanitized public JSON snapshot for Options Desk.

Reads /workspace/options/{watchlist,state,trade_log} and public Yahoo Finance
quotes. Never includes account numbers, order IDs, tokens or keys.
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

PT = ZoneInfo("America/Los_Angeles")
UTC = ZoneInfo("UTC")
OPTIONS_DIR = Path("/workspace/options")
UA = "Mozilla/5.0 (compatible; OptionsDesk/1.0; +https://juliansbizness02-hub.github.io/btc-tape/desk/)"
BLOCK_KEY = re.compile(
    r"(account[_-]?number|account[_-]?id|account[_-]?no|order[_-]?id|orderid|access[_-]?token|refresh[_-]?token|secret|password|authorization|routing|ssn|private[_-]?key|api[_-]?key|bearer|email|phone)",
    re.I,
)
WINDOW_START = (6, 0)   # Max's weekday window (PT)
WINDOW_END = (12, 55)


def now_pt() -> datetime:
    return datetime.now(PT)


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.isoformat(timespec="seconds")


def sanitize(obj, depth=0):
    if depth > 8:
        return None
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if BLOCK_KEY.search(str(k)):
                continue
            out[k] = sanitize(v, depth + 1)
        return out
    if isinstance(obj, list):
        return [sanitize(x, depth + 1) for x in obj]
    if isinstance(obj, str) and len(obj) >= 32 and re.fullmatch(r"[0-9a-fA-F-]{32,}", obj):
        return None  # drop raw UUIDs
    return obj


def load_json(path: Path, default):
    try:
        if not path.exists() or path.stat().st_size == 0:
            return default
        with path.open() as f:
            return json.load(f)
    except Exception:
        return default


def load_jsonl(path: Path) -> list:
    rows = []
    if not path.exists():
        return rows
    try:
        with path.open() as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except Exception:
                    continue
    except Exception:
        return rows
    return rows


def session_info(now: datetime) -> dict:
    mins = now.hour * 60 + now.minute
    start = WINDOW_START[0] * 60 + WINDOW_START[1]
    end = WINDOW_END[0] * 60 + WINDOW_END[1]
    weekday = now.weekday() < 5
    in_window = weekday and start <= mins <= end
    # Regular US equity hours (options follow regular hours, not 23/5)
    rth = weekday and (6 * 60 + 30) <= mins <= (13 * 60)
    if not weekday:
        phase = "weekend"
        label = "Market closed · weekend"
    elif mins < start:
        phase = "pre"
        label = "Before Max's window · 6:00 AM PT"
    elif mins <= end:
        phase = "window"
        label = "Max's session · 6:00 AM–12:55 PM PT"
    else:
        phase = "after"
        label = "Session ended · 12:55 PM PT"
    return {
        "phase": phase,
        "in_window": in_window,
        "regular_hours": rth,
        "label": label,
        "weekday": weekday,
    }


def next_window_start(now: datetime) -> datetime:
    start_today = now.replace(hour=WINDOW_START[0], minute=WINDOW_START[1], second=0, microsecond=0)
    t = start_today
    if now >= t:
        t = t + timedelta(days=1)
    while t.weekday() >= 5:
        t += timedelta(days=1)
    return t


def default_roles(sess: dict, state: dict) -> dict:
    pos = state.get("open_positions") or []
    pending = state.get("pending_order")
    losses = int(state.get("losses_today") or 0)
    if sess["phase"] == "weekend":
        nxt = next_window_start(now_pt())
        when = nxt.strftime("%a %-m/%-d %-I:%M %p PT")
        return {
            "scanner": {"status": "idle", "detail": f"Market closed · next window {when}"},
            "analyst": {"status": "idle", "detail": "Waiting for Monday's 5-minute tape"},
            "risk": {"status": "idle", "detail": f"Flat · {losses}/2 losses · $10 cap"},
            "executor": {"status": "idle", "detail": "No working order"},
        }
    if sess["phase"] == "pre":
        return {
            "scanner": {"status": "idle", "detail": "Standing by for the 6:00 AM PT window"},
            "analyst": {"status": "idle", "detail": "Waiting for regular-hours 5-minute tape"},
            "risk": {"status": "idle", "detail": f"Flat · {losses}/2 losses · $10 cap"},
            "executor": {"status": "idle", "detail": "No working order"},
        }
    if sess["phase"] == "after":
        return {
            "scanner": {"status": "idle", "detail": "Window closed for today"},
            "analyst": {"status": "idle", "detail": "Session review only"},
            "risk": {"status": "idle", "detail": f"{losses}/2 losses today · $10 cap"},
            "executor": {"status": "idle", "detail": "No working order"},
        }
    # in window
    scan_detail = "Scanning the $10 universe and the Monday watchlist"
    if pos:
        scan_detail = f"Managing {pos[0].get('contract') or 'open position'}"
    analyst = "Reading 5-minute VWAP and EMA9/EMA21"
    risk = f"{'Open position' if pos else 'Flat'} · {losses}/2 losses · $10 cap · 1 contract"
    if pending:
        exe = f"{(pending.get('side') or '').upper()} {pending.get('qty') or 1} {pending.get('contract') or ''} working"
        exe_status = "working"
    elif pos:
        exe = "In a position · no working order"
        exe_status = "in-position"
    else:
        exe = "Flat · waiting for a setup that fits the rules"
        exe_status = "watching"
    return {
        "scanner": {"status": "scan" if not pos else "manage", "detail": scan_detail},
        "analyst": {"status": "read", "detail": analyst},
        "risk": {"status": "ok", "detail": risk},
        "executor": {"status": exe_status, "detail": exe},
    }


def http_get(url: str, timeout: int = 12) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def yahoo_chart(symbol: str) -> dict | None:
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range=5d&interval=15m&includePrePost=false"
    try:
        data = json.loads(http_get(url))
        res = (data.get("chart") or {}).get("result") or []
        if not res:
            return None
        r0 = res[0]
        meta = r0.get("meta") or {}
        ts = r0.get("timestamp") or []
        quote = ((r0.get("indicators") or {}).get("quote") or [{}])[0]
        closes = quote.get("close") or []
        points = []
        for t, c in zip(ts, closes):
            if c is None:
                continue
            points.append([int(t), round(float(c), 4)])
        # keep the chart light: at most ~80 points
        if len(points) > 80:
            step = max(2, (len(points) + 79) // 80)
            trimmed = points[::step]
            if trimmed[-1][0] != points[-1][0]:
                trimmed.append(points[-1])
            points = trimmed
        price = meta.get("regularMarketPrice")
        prev = meta.get("previousClose") or meta.get("chartPreviousClose")
        if price is None and points:
            price = points[-1][1]
        chg = None
        chg_pct = None
        if price is not None and prev not in (None, 0):
            chg = round(float(price) - float(prev), 4)
            chg_pct = round(chg / float(prev) * 100.0, 3)
        return {
            "price": round(float(price), 4) if price is not None else None,
            "prev_close": round(float(prev), 4) if prev is not None else None,
            "change": chg,
            "change_pct": chg_pct,
            "exchange": meta.get("exchangeName"),
            "currency": meta.get("currency") or "USD",
            "market_time": meta.get("regularMarketTime"),
            "points": points,
        }
    except Exception as e:
        return {"error": type(e).__name__}


def downsample_ok(points):
    return points


def build() -> dict:
    now = now_pt()
    sess = session_info(now)
    watch = load_json(OPTIONS_DIR / "watchlist.json", {"tickers": []})
    state = sanitize(load_json(OPTIONS_DIR / "state.json", {})) or {}
    raw_log = [sanitize(x) for x in load_jsonl(OPTIONS_DIR / "trade_log.jsonl")]
    raw_log = [x for x in raw_log if x]

    def ts_key(ev):
        t = ev.get("ts") or ev.get("time") or ""
        return str(t)

    ledger = sorted(raw_log, key=ts_key)

    tickers = watch.get("tickers") or []
    quotes = {}
    for row in tickers:
        sym = (row.get("symbol") or "").upper().strip()
        if not sym or not re.fullmatch(r"[A-Z][A-Z0-9.]{0,9}", sym):
            continue
        quotes[sym] = yahoo_chart(sym)
        time.sleep(0.12)

    roles = state.get("roles") if isinstance(state.get("roles"), dict) else None
    if not roles:
        roles = default_roles(sess, state)

    bots_active = bool(state.get("bots_active")) if state.get("bots_active") is not None and sess["in_window"] else sess["in_window"]
    # On the weekend / off hours, never claim bots are active just because state is stale
    if not sess["in_window"]:
        bots_active = False

    last_order = state.get("last_order") or state.get("pending_order")
    if not last_order:
        fills = [e for e in reversed(ledger) if (e.get("action") in ("buy", "sell") or e.get("side") in ("buy", "sell"))]
        last_order = fills[0] if fills else None

    nxt = next_window_start(now)
    payload = {
        "as_of": iso(now),
        "as_of_utc": iso(now.astimezone(UTC)),
        "timezone": "America/Los_Angeles",
        "view_only": True,
        "trader": "Max",
        "venue": "Robinhood options",
        "session": {
            **sess,
            "next_window": iso(nxt),
            "next_window_label": nxt.strftime("%a %-m/%-d, %-I:%M %p PT"),
        },
        "bots_active": bots_active,
        "rules": {
            "cap_per_trade": 10,
            "contracts": 1,
            "max_positions": 1,
            "max_losses_per_day": 2,
            "window": "weekdays 6:00 AM–12:55 PM PT",
            "entry": "ask ≤ $0.10, OI ≥ 1000, spread ≤ $0.03, nearest weekly ≥ 2 trading days out, ATM or 1 OTM",
            "exit": "sell at bid if ≥2× entry, ≤0.5× entry, the trading day before expiry, or after 12:45 PM PT on expiry day",
        },
        "balances": {
            "equity": state.get("equity"),
            "buying_power": state.get("buying_power"),
            "cash": state.get("cash"),
            "options_cap": state.get("options_cap") if state.get("options_cap") is not None else 10,
            "realized_pnl_today": state.get("realized_pnl_today") if state.get("realized_pnl_today") is not None else 0,
            "realized_pnl_total": state.get("realized_pnl_total") if state.get("realized_pnl_total") is not None else 0,
            "trades_today": int(state.get("trades_today") or 0),
            "wins_today": int(state.get("wins_today") or 0),
            "losses_today": int(state.get("losses_today") or 0),
            "equity_pending": state.get("equity") is None and state.get("buying_power") is None,
        },
        "watchlist": [
            {
                "symbol": (row.get("symbol") or "").upper(),
                "name": row.get("name") or (row.get("symbol") or "").upper(),
                "group": row.get("group") or "trader",
                "note": row.get("note"),
                **(quotes.get((row.get("symbol") or "").upper()) or {}),
            }
            for row in tickers
            if (row.get("symbol") or "").upper() in quotes
        ],
        "open_positions": state.get("open_positions") or [],
        "pending_order": state.get("pending_order"),
        "last_order": last_order,
        "roles": roles,
        "tape": ledger[-40:],
        "cap_note": watch.get("cap_note"),
        "quote_source": "Yahoo Finance public chart API (delayed / last session close when the market is shut)",
    }
    return sanitize(payload)


def main():
    dest = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/tmp/options-desk.json")
    data = build()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(data, indent=2, allow_nan=False) + "\n")
    print(f"wrote {dest}  tickers={len(data.get('watchlist') or [])}  as_of={data.get('as_of')}", file=sys.stderr)


if __name__ == "__main__":
    main()
