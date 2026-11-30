/* Options Desk — view-only. Never places orders. */
(() => {
  const API = "https://api.github.com/repos/juliansbizness02-hub/btc-tape/contents/options-desk.json?ref=data";
  const RAW = "https://raw.githubusercontent.com/juliansbizness02-hub/btc-tape/data/options-desk.json";
  const PT = "America/Los_Angeles";
  const POLL_MS = 60_000;

  const $ = (id) => document.getElementById(id);
  const els = {
    botPill: $("botPill"),
    clock: $("clock"),
    wlMeta: $("wlMeta"),
    watch: $("watch"),
    selSym: $("selSym"),
    selName: $("selName"),
    selPx: $("selPx"),
    selChg: $("selChg"),
    selNote: $("selNote"),
    chart: $("chart"),
    chartMsg: $("chartMsg"),
    orderBody: $("orderBody"),
    buyBox: $("buyBox"),
    sellBox: $("sellBox"),
    cursors: $("cursors"),
    equity: $("equity"),
    dayPnl: $("dayPnl"),
    dayPnlV: $("dayPnlV"),
    bp: $("bp"),
    cap: $("cap"),
    trades: $("trades"),
    wl: $("wl"),
    tabBody: $("tabBody"),
    roles: $("roles"),
    feed: $("feed"),
    footMeta: $("footMeta"),
  };

  let data = null;
  let selected = null;
  let chart = null;
  let series = null;
  let tab = "trade";
  let lastFreshEvent = null;
  let cursorTimer = null;

  const fmtMoney = (n, dash = "—") => {
    if (n == null || Number.isNaN(Number(n))) return dash;
    const v = Number(n);
    const sign = v < 0 ? "-" : "";
    return sign + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const fmtPx = (n) => {
    if (n == null || Number.isNaN(Number(n))) return "—";
    const v = Number(n);
    const digits = Math.abs(v) >= 100 ? 2 : Math.abs(v) >= 10 ? 2 : 4;
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  };
  const fmtPct = (n) => {
    if (n == null || Number.isNaN(Number(n))) return "—";
    const v = Number(n);
    const sign = v > 0 ? "+" : "";
    return sign + v.toFixed(2) + "%";
  };
  const clsChg = (n) => (n == null ? "" : Number(n) > 0 ? "up" : Number(n) < 0 ? "dn" : "");

  const parseTs = (s) => {
    if (s == null) return null;
    if (typeof s === "number") return new Date(s < 1e12 ? s * 1000 : s);
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const fmtTime = (d, opts) => {
    if (!d) return "—";
    return new Intl.DateTimeFormat("en-US", { timeZone: PT, ...opts }).format(d);
  };
  const fmtClock = (d) => fmtTime(d, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }) + " PT";
  const fmtShort = (d) => fmtTime(d, { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

  async function loadData() {
    try {
      const r = await fetch(API, { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        const text = atob(String(j.content || "").replace(/\n/g, ""));
        return JSON.parse(text);
      }
    } catch (_) { /* fall through */ }
    const r2 = await fetch(RAW + "?t=" + Date.now(), { cache: "no-store" });
    if (!r2.ok) throw new Error("data " + r2.status);
    return r2.json();
  }

  function tickerBy(sym) {
    return (data?.watchlist || []).find((t) => t.symbol === sym) || null;
  }

  function renderClock() {
    els.clock.textContent = fmtClock(new Date());
  }

  function renderPill() {
    const on = !!(data && data.bots_active);
    els.botPill.className = "pill " + (on ? "on" : "off");
    const label = on
      ? "BOTS ACTIVE"
      : (data?.session?.label || "MARKET CLOSED");
    els.botPill.innerHTML = "<i></i><span>" + escapeHtml(on ? "BOTS ACTIVE" : (data?.session?.phase === "weekend" ? "MARKET CLOSED" : (data?.session?.phase === "pre" ? "STANDBY" : (data?.session?.phase === "after" ? "SESSION OVER" : "MARKET CLOSED")))) + "</span>";
    els.botPill.title = label || "";
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function renderWatch() {
    const list = data?.watchlist || [];
    els.wlMeta.textContent = list.length ? list.length + " names" : "—";
    els.watch.innerHTML = list.map((t) => {
      const on = t.symbol === selected ? " on" : "";
      const grp = t.group && t.group !== "trader" ? `<span class="wgrp ${escapeHtml(t.group)}">${escapeHtml(t.group)}</span>` : "";
      return `<div class="wrow${on}" role="listitem" data-sym="${escapeHtml(t.symbol)}" tabindex="0">
        <div><div class="wsym">${escapeHtml(t.symbol)}${grp}</div><div class="wname">${escapeHtml(t.name || "")}</div></div>
        <div class="wr"><div>${escapeHtml(fmtPx(t.price))}</div><div class="wpct ${clsChg(t.change_pct)}">${escapeHtml(fmtPct(t.change_pct))}</div></div>
      </div>`;
    }).join("") || `<div class="empty">Watchlist is empty.</div>`;
  }

  function renderSelected() {
    const t = tickerBy(selected);
    if (!t) {
      els.selSym.textContent = "—";
      els.selName.textContent = "Pick a ticker";
      els.selPx.textContent = "—";
      els.selChg.textContent = "—";
      els.selChg.className = "selChg";
      els.selNote.textContent = "";
      return;
    }
    els.selSym.textContent = t.symbol;
    els.selName.textContent = t.name || t.symbol;
    els.selPx.textContent = fmtPx(t.price);
    const chgTxt = t.change != null ? `${t.change > 0 ? "+" : ""}${fmtPx(t.change).replace("$", "$") }  ${fmtPct(t.change_pct)}` : fmtPct(t.change_pct);
    // change already includes $ via fmtPx which adds $ — for signed dollar use custom
    let dollar = "—";
    if (t.change != null) {
      const sign = t.change > 0 ? "+" : t.change < 0 ? "-" : "";
      dollar = sign + fmtPx(Math.abs(t.change));
    }
    els.selChg.textContent = dollar + "  " + fmtPct(t.change_pct);
    els.selChg.className = "selChg " + clsChg(t.change_pct);
    const bits = [];
    if (t.note) bits.push(t.note);
    if (data?.session?.phase && data.session.phase !== "window") bits.push("Last session close (market is shut)");
    if (t.prev_close != null) bits.push("Prev close " + fmtPx(t.prev_close));
    els.selNote.textContent = bits.join(" · ");
    drawChart(t);
  }

  function drawChart(t) {
    const pts = (t.points || []).filter((p) => p && p.length >= 2 && p[1] != null);
    if (!pts.length) {
      if (series) series.setData([]);
      els.chartMsg.textContent = "No chart points yet.";
      els.chartMsg.classList.remove("hide");
      return;
    }
    els.chartMsg.classList.add("hide");
    const up = (t.change_pct == null) || Number(t.change_pct) >= 0;
    const top = up ? "rgba(34,240,160,0.35)" : "rgba(255,77,154,0.35)";
    const bot = up ? "rgba(34,240,160,0.02)" : "rgba(255,77,154,0.02)";
    const line = up ? "#22f0a0" : "#ff4d9a";
    const rows = pts.map(([ts, px]) => ({ time: Number(ts), value: Number(px) }));
    if (!chart) {
      chart = LightweightCharts.createChart(els.chart, chartOpts());
      series = chart.addAreaSeries({
        lineWidth: 2,
        topColor: top,
        bottomColor: bot,
        lineColor: line,
        priceLineVisible: false,
        crosshairMarkerVisible: true,
      });
      const ro = new ResizeObserver(() => {
        if (!chart) return;
        const { width, height } = els.chart.getBoundingClientRect();
        if (width > 0 && height > 0) chart.applyOptions({ width, height });
      });
      ro.observe(els.chart);
    } else {
      series.applyOptions({ topColor: top, bottomColor: bot, lineColor: line });
    }
    series.setData(rows);
    chart.timeScale().fitContent();
  }

  function chartOpts() {
    const { width, height } = els.chart.getBoundingClientRect();
    return {
      width: Math.max(1, width),
      height: Math.max(1, height),
      layout: { background: { type: "solid", color: "transparent" }, textColor: "#8b93ad", fontFamily: "IBM Plex Mono, ui-monospace, monospace" },
      grid: { vertLines: { color: "rgba(90,140,220,0.08)" }, horzLines: { color: "rgba(90,140,220,0.08)" } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: "rgba(62,224,255,0.35)", width: 1, style: 0, labelBackgroundColor: "#171d33" }, horzLine: { color: "rgba(62,224,255,0.35)", width: 1, style: 0, labelBackgroundColor: "#171d33" } },
      handleScroll: { mouseWheel: false, pressedMouseMove: true },
      handleScale: { mouseWheel: false, pinch: true },
    };
  }

  function orderFromData() {
    return data?.pending_order || data?.last_order || null;
  }

  function renderOrder() {
    const o = orderFromData();
    const pending = !!data?.pending_order;
    if (!o) {
      const when = data?.session?.next_window_label || "Mon 11/30, 6:00 AM PT";
      els.orderBody.innerHTML = `<div class="orderEmpty">No working order. The desk is watching the tape until ${escapeHtml(when)}. BUY and SELL below are indicators only — this page cannot place a trade.</div>`;
      els.buyBox.classList.remove("lit");
      els.sellBox.classList.remove("lit");
      return;
    }
    const side = String(o.side || o.action || "").toLowerCase();
    const contract = o.contract || [o.underlying, o.right, o.strike, o.expiry].filter(Boolean).join(" ");
    const qty = o.qty != null ? o.qty : 1;
    const px = o.price != null ? fmtPx(o.price) : "—";
    const status = o.status || (pending ? "working" : "last");
    els.orderBody.innerHTML = `<div class="orderRow">
      <div><span class="badge ${side === "sell" ? "sell" : "buy"}">${escapeHtml((side || "order").toUpperCase())}</span></div>
      <div class="ocon">${escapeHtml(contract || "—")}</div>
      <div class="ometa">${escapeHtml(String(qty))} × ${escapeHtml(px)} · ${escapeHtml(status)}</div>
    </div>`;
    els.buyBox.classList.toggle("lit", side === "buy");
    els.sellBox.classList.toggle("lit", side === "sell");
  }

  function renderBalances() {
    const b = data?.balances || {};
    els.equity.textContent = b.equity_pending && b.equity == null ? "—" : fmtMoney(b.equity);
    els.bp.textContent = b.buying_power == null ? "—" : fmtMoney(b.buying_power);
    els.cap.textContent = fmtMoney(b.options_cap ?? 10);
    els.trades.textContent = String(b.trades_today ?? 0);
    els.wl.textContent = `${b.wins_today ?? 0} / ${b.losses_today ?? 0}`;
    const pnl = b.realized_pnl_today ?? 0;
    els.dayPnlV.textContent = (pnl > 0 ? "+" : "") + fmtMoney(pnl);
    els.dayPnlV.className = clsChg(pnl) || "";
    if (b.equity_pending && b.equity == null) {
      els.equity.title = "Equity pending Max's first session — not guessed";
    }
  }

  function renderTab() {
    const body = els.tabBody;
    if (tab === "trade") {
      const pos = data?.open_positions || [];
      if (!pos.length) {
        const when = data?.session?.next_window_label || "Mon 11/30, 6:35 AM PT";
        body.innerHTML = `<div class="empty">No open options yet. Max's first session is ${escapeHtml(when)}. The auto-trader stays flat until a contract fits the $10 rules.</div>`;
        return;
      }
      body.innerHTML = pos.map((p) => {
        const pnlC = clsChg(p.pnl_dollar ?? p.pnl_pct);
        return `<div class="pos">
          <div><b>${escapeHtml(p.contract || p.underlying || "—")}</b><div class="meta">${escapeHtml(String(p.qty ?? 1))} @ ${escapeHtml(fmtPx(p.entry))} · mark ${escapeHtml(fmtPx(p.mark))}</div></div>
          <div class="${pnlC}" style="text-align:right;font-family:var(--mono)"><b>${escapeHtml((p.pnl_dollar != null && p.pnl_dollar > 0 ? "+" : "") + fmtMoney(p.pnl_dollar))}</b><div class="meta ${pnlC}">${escapeHtml(fmtPct(p.pnl_pct))}</div></div>
        </div>`;
      }).join("");
      return;
    }
    if (tab === "history") {
      const tape = (data?.tape || []).slice().reverse();
      const fills = tape.filter((e) => ["buy", "sell", "cancel"].includes(String(e.action || "").toLowerCase()) || e.price != null);
      const rows = fills.length ? fills : tape;
      if (!rows.length) {
        body.innerHTML = `<div class="empty">No fills yet. History will list Max's real entries and exits once trading starts Monday.</div>`;
        return;
      }
      body.innerHTML = `<div class="hist">${rows.map(rowHtml).join("")}</div>`;
      return;
    }
    // bot
    const r = data?.rules || {};
    body.innerHTML = `<div class="rules">
      <b>How Max trades.</b> One contract, one position, $${escapeHtml(String(r.cap_per_trade ?? 10))} cap, stop after ${escapeHtml(String(r.max_losses_per_day ?? 2))} losses in a day.
      Window: ${escapeHtml(r.window || "weekdays 6:00 AM–12:55 PM PT")}.
      Entry: ${escapeHtml(r.entry || "")}.
      Exit: ${escapeHtml(r.exit || "")}.
      Scanner, Analyst, Risk and Executor are roles inside that one routine — not four separate traders.
    </div>`;
  }

  function rowHtml(e) {
    const side = String(e.side || e.action || "").toLowerCase();
    const when = fmtShort(parseTs(e.ts || e.time));
    const contract = e.contract || e.underlying || "—";
    const px = e.price != null ? fmtPx(e.price) : "";
    const pnl = e.pnl != null ? ((e.pnl > 0 ? "+" : "") + fmtMoney(e.pnl)) : "";
    return `<div class="hrow">
      <span class="badge ${side === "sell" ? "sell" : "buy"}">${escapeHtml((side || e.action || "evt").toUpperCase())}</span>
      <span>${escapeHtml(contract)}${px ? " · " + escapeHtml(px) : ""}</span>
      <span class="ometa">${escapeHtml(when)}${pnl ? " · " + escapeHtml(pnl) : ""}</span>
    </div>`;
  }

  function renderRoles() {
    const roles = data?.roles || {};
    const order = ["scanner", "analyst", "risk", "executor"];
    const label = { scanner: "Scanner", analyst: "Analyst", risk: "Risk", executor: "Executor" };
    els.roles.innerHTML = order.map((k) => {
      const r = roles[k] || { status: "idle", detail: "—" };
      return `<div class="role">
        <div class="rdot ${escapeHtml(r.status || "idle")}"></div>
        <div><div class="rname">${label[k]}</div><div class="rdet">${escapeHtml(r.detail || "")}</div></div>
      </div>`;
    }).join("");
  }

  function renderFeed() {
    const tape = (data?.tape || []).slice().reverse();
    if (!tape.length) {
      els.feed.innerHTML = `<div class="empty">No buys or sells yet. Fresh fills will show up here during Max's session.</div>`;
      return;
    }
    els.feed.innerHTML = tape.slice(0, 20).map((e) => {
      const side = String(e.side || e.action || "").toLowerCase();
      return `<div class="frow">
        <span class="ftime">${escapeHtml(fmtShort(parseTs(e.ts || e.time)))}</span>
        <span class="${side === "sell" ? "dn" : side === "buy" ? "up" : ""}">${escapeHtml((side || e.action || "").toUpperCase())} ${escapeHtml(e.contract || e.underlying || "")}</span>
        <span class="ometa">${e.price != null ? escapeHtml(fmtPx(e.price)) : ""}</span>
      </div>`;
    }).join("");
  }

  function renderFooter() {
    const asOf = parseTs(data?.as_of);
    const src = data?.quote_source ? "Quotes: Yahoo Finance (public)." : "";
    els.footMeta.innerHTML = `${src} Ledger: Max's sanitized state. As of ${escapeHtml(asOf ? fmtClock(asOf) : "—")}. <a href="../">Tapeline</a>`;
  }

  function maybeAnimateCursors() {
    const tape = data?.tape || [];
    const fresh = [...tape].reverse().find((e) => {
      const act = String(e.action || e.side || "").toLowerCase();
      if (act !== "buy" && act !== "sell") return false;
      const t = parseTs(e.ts || e.time);
      if (!t) return false;
      const asOf = parseTs(data?.as_of) || new Date();
      return Math.abs(asOf.getTime() - t.getTime()) <= 3 * 60 * 1000;
    });
    const key = fresh ? JSON.stringify([fresh.ts, fresh.action, fresh.side, fresh.contract]) : null;
    if (!key || key === lastFreshEvent) return;
    lastFreshEvent = key;
    const side = String(fresh.side || fresh.action).toLowerCase();
    animateCursorsTo(side === "sell" ? els.sellBox : els.buyBox);
  }

  function cursorSvg(color) {
    return `<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 3l14 9-6.2 1.4L14 21 10 13.2 4 3z" fill="${color}" stroke="#0B0E17" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
  }

  function ensureCursors() {
    if (els.cursors.childElementCount) return;
    const colors = ["#3ee0ff", "#22f0a0", "#ffc857", "#ff4d9a"];
    colors.forEach((c, i) => {
      const d = document.createElement("div");
      d.className = "cursor";
      d.dataset.i = String(i);
      d.innerHTML = cursorSvg(c);
      d.style.opacity = "0";
      els.cursors.appendChild(d);
    });
  }

  function animateCursorsTo(target) {
    ensureCursors();
    const card = document.getElementById("orderCard");
    const cr = card.getBoundingClientRect();
    const tr = target.getBoundingClientRect();
    const tx = tr.left - cr.left + tr.width * 0.55;
    const ty = tr.top - cr.top + tr.height * 0.45;
    const kids = [...els.cursors.children];
    kids.forEach((el, i) => {
      el.style.opacity = "1";
      el.style.left = 24 + i * 22 + "px";
      el.style.top = 16 + i * 8 + "px";
      setTimeout(() => {
        el.style.left = tx + i * 10 - 16 + "px";
        el.style.top = ty + i * 6 - 8 + "px";
      }, 40 + i * 90);
    });
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => {
      kids.forEach((el) => { el.style.opacity = "0"; });
    }, 2600);
  }

  function renderAll() {
    renderClock();
    renderPill();
    renderWatch();
    renderSelected();
    renderOrder();
    renderBalances();
    renderTab();
    renderRoles();
    renderFeed();
    renderFooter();
    maybeAnimateCursors();
  }

  els.watch.addEventListener("click", (e) => {
    const row = e.target.closest(".wrow");
    if (!row) return;
    selected = row.dataset.sym;
    renderWatch();
    renderSelected();
  });
  els.watch.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const row = e.target.closest(".wrow");
    if (!row) return;
    e.preventDefault();
    selected = row.dataset.sym;
    renderWatch();
    renderSelected();
  });
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      tab = btn.dataset.tab;
      document.querySelectorAll(".tab").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("on", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      renderTab();
    });
  });

  async function refresh() {
    try {
      const next = await loadData();
      data = next;
      if (!selected) {
        selected = (data.watchlist && data.watchlist[0] && data.watchlist[0].symbol) || "MRVL";
      }
      renderAll();
    } catch (err) {
      els.chartMsg.textContent = "Waiting for desk data…";
      els.chartMsg.classList.remove("hide");
      if (!data) {
        els.orderBody.innerHTML = `<div class="orderEmpty">Could not load the live snapshot yet. This page is view-only and will show Max's watchlist once data is published.</div>`;
      }
      console.warn(err);
    }
  }

  renderClock();
  setInterval(renderClock, 15_000);
  refresh();
  setInterval(refresh, POLL_MS);
})();
