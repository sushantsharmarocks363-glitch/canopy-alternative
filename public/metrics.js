// Risk and return figures, worked out from the NAV series the terminal holds.
// Everything here is derived. Nothing is typed in, and where there is not
// enough history for a figure to mean anything it returns null rather than a number.
(function (g) {
  const DAY = 86400000;
  const d = s => new Date(s + 'T00:00:00Z').getTime();

  // Returns between consecutive observations, with the gap in days, so a series
  // that is monthly in places and daily in others still annualises correctly.
  function steps(series) {
    const out = [];
    for (let i = 1; i < series.length; i++) {
      const [d0, v0] = series[i - 1], [d1, v1] = series[i];
      const days = Math.max((d(d1) - d(d0)) / DAY, 1);
      if (v0 > 0 && v1 > 0) out.push({ date: d1, r: v1 / v0 - 1, days });
    }
    return out;
  }

  const sum = a => a.reduce((x, y) => x + y, 0);
  const mean = a => (a.length ? sum(a) / a.length : null);

  function stdev(a) {
    if (a.length < 2) return null;
    const m = mean(a);
    return Math.sqrt(sum(a.map(x => (x - m) ** 2)) / (a.length - 1));
  }

  // How many observations a year this series runs at.
  function perYear(st) {
    const avg = mean(st.map(s => s.days));
    return avg ? 365 / avg : null;
  }

  function totalReturn(series) {
    if (series.length < 2) return null;
    const a = series[0][1], b = series[series.length - 1][1];
    return a > 0 ? b / a - 1 : null;
  }

  function years(series) {
    if (series.length < 2) return null;
    return (d(series[series.length - 1][0]) - d(series[0][0])) / DAY / 365;
  }

  function cagr(series) {
    const tr = totalReturn(series), y = years(series);
    if (tr == null || !y || y <= 0) return null;
    return y < 1 ? tr : (1 + tr) ** (1 / y) - 1; // no annualising a stub period upward
  }

  const MIN_OBS = 8;   // below this a volatility figure is noise, not information
  const MIN_PAIRS = 12; // below this a beta is not worth quoting

  function vol(series) {
    const st = steps(series);
    if (st.length < MIN_OBS) return null;
    const s = stdev(st.map(x => x.r)), n = perYear(st);
    return s == null || !n ? null : s * Math.sqrt(n);
  }

  function maxDrawdown(series) {
    if (series.length < 2) return null;
    let peak = -Infinity, worst = 0, from = null, to = null, pk = null;
    for (const [dt, v] of series) {
      if (v > peak) { peak = v; pk = dt; }
      const dd = v / peak - 1;
      if (dd < worst) { worst = dd; from = pk; to = dt; }
    }
    return { depth: worst, from, to };
  }

  function sharpe(series, rf) {
    const c = cagr(series), v = vol(series);
    if (c == null || !v) return null;
    return (c - rf) / v;
  }

  function sortino(series, rf) {
    const st = steps(series);
    if (st.length < MIN_OBS) return null;
    const n = perYear(st);
    const target = (1 + rf) ** (1 / n) - 1;
    const down = st.map(x => Math.min(x.r - target, 0));
    const dd = Math.sqrt(sum(down.map(x => x * x)) / down.length) * Math.sqrt(n);
    const c = cagr(series);
    return !dd || c == null ? null : (c - rf) / dd;
  }

  // Lines up the fund and the benchmark on the dates they share.
  function align(series, bench) {
    const m = new Map(bench);
    const pairs = series.filter(([dt]) => m.has(dt)).map(([dt, v]) => [dt, v, m.get(dt)]);
    if (pairs.length < MIN_PAIRS) return null;
    const a = steps(pairs.map(p => [p[0], p[1]]));
    const b = steps(pairs.map(p => [p[0], p[2]]));
    const n = Math.min(a.length, b.length);
    return { fund: a.slice(-n).map(x => x.r), mkt: b.slice(-n).map(x => x.r), perYear: perYear(a.slice(-n)), pairs };
  }

  function betaAlpha(series, bench, rf) {
    const al = align(series, bench);
    if (!al) return { beta: null, alpha: null, correlation: null, r2: null, trackingError: null, informationRatio: null, upCapture: null, downCapture: null };
    const { fund, mkt, perYear: n } = al;
    const mf = mean(fund), mm = mean(mkt);
    const cov = sum(fund.map((x, i) => (x - mf) * (mkt[i] - mm))) / (fund.length - 1);
    const varM = sum(mkt.map(x => (x - mm) ** 2)) / (mkt.length - 1);
    const beta = varM ? cov / varM : null;
    const sf = stdev(fund), sm = stdev(mkt);
    const corr = sf && sm ? cov / (sf * sm) : null;
    // Annualised Jensen's alpha
    const fundAnn = (1 + mf) ** n - 1, mktAnn = (1 + mm) ** n - 1;
    const alpha = beta == null ? null : fundAnn - (rf + beta * (mktAnn - rf));
    const diff = fund.map((x, i) => x - mkt[i]);
    const te = stdev(diff) == null ? null : stdev(diff) * Math.sqrt(n);
    const ir = te ? (fundAnn - mktAnn) / te : null;
    const ups = mkt.map((m2, i) => (m2 > 0 ? [fund[i], m2] : null)).filter(Boolean);
    const dns = mkt.map((m2, i) => (m2 < 0 ? [fund[i], m2] : null)).filter(Boolean);
    const cap = arr => (arr.length ? mean(arr.map(x => x[0])) / mean(arr.map(x => x[1])) : null);
    return { beta, alpha, correlation: corr, r2: corr == null ? null : corr * corr, trackingError: te, informationRatio: ir, upCapture: cap(ups), downCapture: cap(dns) };
  }

  function all(series, bench, rf) {
    rf = rf == null ? 0.04 : rf;
    const st = steps(series);
    const rs = st.map(x => x.r);
    const md = maxDrawdown(series);
    const c = cagr(series), v = vol(series);
    const base = {
      observations: series.length,
      from: series[0] ? series[0][0] : null,
      to: series.length ? series[series.length - 1][0] : null,
      years: years(series),
      totalReturn: totalReturn(series),
      cagr: c,
      volatility: v,
      sharpe: sharpe(series, rf),
      sortino: sortino(series, rf),
      maxDrawdown: md ? md.depth : null,
      drawdownFrom: md ? md.from : null,
      drawdownTo: md ? md.to : null,
      calmar: c != null && md && md.depth < 0 ? c / Math.abs(md.depth) : null,
      var95: rs.length >= 20 ? [...rs].sort((a, b) => a - b)[Math.floor(rs.length * 0.05)] : null,
      best: rs.length >= 3 ? Math.max(...rs) : null,
      worst: rs.length >= 3 ? Math.min(...rs) : null,
      positiveShare: rs.length >= MIN_OBS ? rs.filter(x => x > 0).length / rs.length : null,
      riskFree: rf,
      perYear: perYear(st),
    };
    return Object.assign(base, betaAlpha(series, bench || [], rf));
  }

  g.Metrics = { all, steps, vol, cagr, sharpe, sortino, maxDrawdown, betaAlpha, totalReturn };
})(typeof window === 'undefined' ? globalThis : window);
