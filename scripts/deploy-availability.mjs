export function classify(error) {
  const msg = error.code + " " + error.message;
  return /timeout|timedout|aborted by timeout/i.test(msg)
    ? "timeout"
    : /tls|ssl|cert|self.signed|issuer/i.test(msg)
      ? "tls"
      : "connection";
}
export function summarize(samples, end, witness = []) {
  const groups = new Map(),
    codes = {},
    points = new Map(),
    bad = new Set();
  const latency = [],
    success = [];
  let failed = 0,
    longestStreak = 0,
    firstBad = Number.MAX_SAFE_INTEGER;
  const point = (t, d) => points.set(t, (points.get(t) ?? 0) + d);
  function intervals(rows) {
    let streak = 0,
      out;
    for (const r of rows.sort((a, b) => a.end - b.end)) {
      latency.push(r.end - r.start);
      codes[r.code] = (codes[r.code] ?? 0) + 1;
      if (r.ok) success.push(r.end);
      else {
        failed++;
        bad.add(r.id);
        firstBad = Math.min(firstBad, r.start);
      }
      if (!r.ok) {
        longestStreak = Math.max(longestStreak, ++streak);
        out ??= r.start;
      } else {
        streak = 0;
        if (out !== undefined) {
          point(out, 1);
          point(r.end, -1);
          out = undefined;
        }
      }
    }
    if (out !== undefined) {
      point(out, 1);
      point(end, -1);
    }
  }
  for (const r of samples) {
    if (!groups.has(r.id)) groups.set(r.id, []);
    groups.get(r.id).push(r);
  }
  for (const rows of groups.values()) intervals(rows);
  // A full outage needs overlapping evidence from every client AND the independent probe.
  const witnessPoints = new Map();
  if (witness.length) {
    let down = false;
    for (const r of [...witness].sort((a, b) => a.end - b.end)) {
      down = !r.ok;
      witnessPoints.set(r.end, down);
      point(r.end, 0);
    }
  }
  let count = 0,
    last = 0,
    all = 0,
    any = 0,
    maxObserved = 0,
    continuous = 0,
    maxFull = 0,
    run = 0,
    observed = false,
    finalFailure = null;
  for (const t of [...points.keys()].sort((a, b) => a - b)) {
    const dt = t - last;
    if (count > 0) {
      any += dt;
      finalFailure = t;
      continuous += dt;
      maxObserved = Math.max(maxObserved, continuous);
    } else continuous = 0;
    if (count === groups.size && count > 0 && observed) {
      all += dt;
      run += dt;
      maxFull = Math.max(maxFull, run);
    } else run = 0;
    count += points.get(t);
    last = t;
    if (witnessPoints.has(t)) observed = witnessPoints.get(t);
  }
  latency.sort((a, b) => a - b);
  success.sort((a, b) => a - b);
  const q = (p) => latency[Math.ceil(latency.length * p) - 1] ?? null;
  const stable =
    finalFailure === null
      ? null
      : (success.find((t) => t >= finalFailure && end - t >= 1000) ?? null);
  const round = (x) => (x == null ? null : +x.toFixed(2));
  return {
    requests: samples.length,
    success: samples.length - failed,
    failed,
    errorPct: round(samples.length ? (100 * failed) / samples.length : 0),
    affected: bad.size,
    timeout: codes.timeout ?? 0,
    connection: codes.connection ?? 0,
    tls: codes.tls ?? 0,
    invalid: samples.filter((r) => !r.ok && r.code === 200).length,
    codes: Object.entries(codes)
      .map(([k, v]) => k + ":" + v)
      .join("|"),
    maxObservedMs: round(maxObserved),
    maxFullMs: round(maxFull),
    fullMs: round(all),
    observedMs: round(any),
    partialMs: round(any - all),
    firstSuccessMs: round(success[0]),
    afterFaultMs: round(success.find((t) => t >= firstBad)),
    stableMs: round(stable),
    p50: round(q(0.5)),
    p95: round(q(0.95)),
    p99: round(q(0.99)),
    streak: longestStreak,
  };
}
export function schedule(period, read, clock) {
  let missed = 0,
    index = 0,
    timer,
    failure,
    stopped = false;
  const pending = new Set(),
    rows = [];
  const tick = () => {
    if (stopped) return;
    const now = clock();
    if (now < index * period) {
      timer = setTimeout(tick, Math.ceil(index * period - now));
      return;
    }
    const target = Math.floor(now / period);
    if (target > index) {
      missed += target - index;
      index = target;
    }
    if (pending.size < 32) {
      const p = read(index)
        .then((r) => rows.push(r))
        .catch((e) => {
          failure ??= e;
        })
        .finally(() => pending.delete(p));
      pending.add(p);
    } else missed++;
    index++;
    timer = setTimeout(tick, Math.max(1, index * period - clock()));
  };
  tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await Promise.all(pending);
    if (failure) throw failure;
    return { rows, missed };
  };
}
