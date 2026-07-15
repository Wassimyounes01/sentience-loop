#!/usr/bin/env node
'use strict';
/*
 * sentience-loop.cjs — a predictive-processing cognitive loop.
 *
 * One idea from predictive processing: a system that models itself should PREDICT, then CHECK.
 * Each tick:
 *   PERCEIVE  — run the sensors you registered → a flat list of {type, severity, detail} signals
 *   PREDICT   — emit a few FALSIFIABLE predictions, each with a confidence + a test-after horizon,
 *               deduped so the same claim isn't relogged every tick
 *   SCORE     — grade past predictions whose horizon has passed, against ground truth from a scorer
 *               you supply (never self-judged)
 *   SURPRISE  — a confident prediction that missed writes a belief-update (the highest-signal event)
 *   REFLECT   — surface the recent contradiction count
 *   RECORD    — append an honest cycle summary to a ledger
 *
 * A calibration layer reads the scored history and (a) reports a per-domain hit-rate + Brier score,
 * (b) nudges each domain's stated confidence toward its OBSERVED accuracy — so a domain that keeps
 * being wrong stops asserting high confidence.
 *
 * Pure Node, zero dependencies, fail-open: a throwing sensor or scorer is logged and skipped, never
 * fatal. Bring your own sensors + scorer; a deterministic built-in demo runs the whole loop $0.
 */
const fs = require('fs');
const path = require('path');

const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const nowISO = () => new Date().toISOString();

// ── JSONL helpers ───────────────────────────────────────────────────────────────────────────────
function appendJSONL(file, obj) { return safe(() => { fs.appendFileSync(file, JSON.stringify(obj) + '\n'); return true; }, false); }
function readJSONL(file, limit = 500) {
  return safe(() => {
    if (!fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).map(l => safe(() => JSON.parse(l), null)).filter(Boolean);
  }, []);
}

/**
 * A default set of predictors. Each maps the current signals → zero or more falsifiable predictions.
 * A predictor returns { domain, prediction, confidence, horizonMs, meta? } or null. These are generic
 * and self-referential (they predict the loop's own near-future state) so the loop is useful with no
 * sensors at all; add your own via loop.addPredictor(fn).
 */
const DEFAULT_PREDICTORS = [
  // Signal-count stability over the next tick.
  (signals) => ({
    domain: 'signal-stability',
    prediction: `Signal count stays ${signals.length} next tick`,
    confidence: 0.6,
    horizonMs: 0, // scored on the very next tick
    meta: { baseline_signal_count: signals.length },
  }),
  // If a high-severity signal is present, predict it persists a short while.
  (signals) => {
    const high = signals.find(s => s.severity === 'high');
    if (!high) return null;
    return {
      domain: 'persistence',
      prediction: `A high-severity "${high.type}" signal is still present next tick`,
      confidence: 0.65,
      horizonMs: 0,
      meta: { watch_type: high.type },
    };
  },
];

class CognitiveLoop {
  /**
   * @param {object} opts
   * @param {string} [opts.dataDir]  where the JSONL ledgers live (default ./data or $SENTIENCE_DATA_DIR)
   * @param {number} [opts.dedupWindowMs]  don't relog an identical (domain,prediction) within this window
   * @param {number} [opts.surpriseConfidence]  a wrong prediction at/above this confidence is a "surprise"
   */
  constructor(opts = {}) {
    const envDir = process.env.SENTIENCE_DATA_DIR;
    this.dataDir = opts.dataDir ? path.resolve(opts.dataDir) : (envDir ? path.resolve(envDir) : path.join(__dirname, '..', 'data'));
    this.dedupWindowMs = opts.dedupWindowMs != null ? opts.dedupWindowMs : 24 * 60 * 60 * 1000;
    this.surpriseConfidence = opts.surpriseConfidence != null ? opts.surpriseConfidence : 0.7;
    this.sensors = [];      // [{ name, fn }]
    this.predictors = DEFAULT_PREDICTORS.slice();
    this.scorers = {};      // domain -> (pred) => { actual, correct } | null-if-not-ready
    this._tick = 0;
    this._lastSignals = [];
    safe(() => fs.mkdirSync(this.dataDir, { recursive: true }));
  }

  get _predFile() { return path.join(this.dataDir, 'predictions.jsonl'); }
  get _beliefFile() { return path.join(this.dataDir, 'belief-updates.jsonl'); }
  get _cycleFile() { return path.join(this.dataDir, 'cycles.jsonl'); }
  get _softFile() { return path.join(this.dataDir, 'soft-failures.jsonl'); }

  _softFail(where, e) { appendJSONL(this._softFile, { ts: nowISO(), where, error: String(e && e.message || e) }); }

  /** Register a sensor: () => [{ type, severity, detail }] (a bare object or single item is fine). */
  addSensor(name, fn) { this.sensors.push({ name, fn }); return this; }
  /** Register an extra predictor: (signals) => { domain, prediction, confidence, horizonMs, meta? } | null. */
  addPredictor(fn) { this.predictors.push(fn); return this; }
  /** Register a scorer for a domain: (pred) => { actual, correct } — return null if ground truth isn't ready yet. */
  addScorer(domain, fn) { this.scorers[domain] = fn; return this; }

  // ── Step 1: PERCEIVE ──────────────────────────────────────────────────────────────────────────
  perceive() {
    const signals = [];
    for (const { name, fn } of this.sensors) {
      try {
        let out = fn();
        if (!out) continue;
        if (!Array.isArray(out)) out = [out];
        for (const s of out) {
          if (!s || typeof s !== 'object') continue;
          signals.push({ type: s.type || name, severity: s.severity || 'medium', detail: s.detail != null ? s.detail : '' });
        }
      } catch (e) { this._softFail(`perceive.${name}`, e); }
    }
    this._lastSignals = signals;
    return signals;
  }

  // ── Step 2: PREDICT (calibrated) ──────────────────────────────────────────────────────────────
  predict(signals) {
    const cal = safe(() => this.calibration(), { overall: {}, byDomain: {} });
    const recent = readJSONL(this._predFile, 400).filter(p => p.type === 'start');
    const cutoff = this._tick; // dedup is by window; we approximate "recent" via the persisted ts below
    const alreadyLogged = (domain, text) => recent.some(p =>
      p.domain === domain && p.prediction === text &&
      (this._tick - (p._tick != null ? p._tick : -Infinity)) < 1 // same-run guard
    );

    const out = [];
    for (const fn of this.predictors) {
      let p = null;
      try { p = fn(signals, this); } catch (e) { this._softFail('predict.predictor', e); continue; }
      if (!p || !p.prediction) continue;
      if (alreadyLogged(p.domain, p.prediction) || this._recentlyLogged(p.domain, p.prediction)) continue;
      const prior = typeof p.confidence === 'number' ? p.confidence : 0.5;
      const confidence = this.calibrateConfidence(p.domain, prior, cal);
      const rec = {
        ts: nowISO(), type: 'start', domain: p.domain || 'general',
        prediction: p.prediction, confidence, prior_confidence: prior,
        test_after: new Date(Date.now() + (p.horizonMs || 0)).toISOString(),
        _tick: this._tick,
        ...(p.meta ? { meta: p.meta } : {}),
      };
      appendJSONL(this._predFile, rec);
      out.push(rec);
    }
    return out;
  }

  _recentlyLogged(domain, prediction) {
    const cutoff = Date.now() - this.dedupWindowMs;
    return readJSONL(this._predFile, 400).some(p =>
      p.type === 'start' && p.domain === domain && p.prediction === prediction &&
      safe(() => new Date(p.ts).getTime(), 0) > cutoff
    );
  }

  // ── Step 3: SCORE matured predictions ─────────────────────────────────────────────────────────
  score() {
    const now = Date.now();
    const preds = readJSONL(this._predFile, 800);
    const scored = new Set(preds.filter(p => p.type === 'end' && p.original_ts).map(p => p.original_ts));
    const due = preds.filter(p =>
      p.type === 'start' && p.test_after &&
      safe(() => new Date(p.test_after).getTime(), Infinity) <= now &&
      // Invariant: never score a prediction in the same tick it was made — ground truth is the
      // world AFTER the prediction, so a start only matures on a strictly later tick.
      p._tick != null && p._tick < this._tick &&
      !scored.has(p.ts)
    );
    const results = [];
    for (const pred of due) {
      const scorer = this.scorers[pred.domain] || this._builtinScorer(pred);
      if (!scorer) continue;
      let verdict = null;
      try { verdict = scorer(pred); } catch (e) { this._softFail(`score.${pred.domain}`, e); continue; }
      if (!verdict || verdict.correct == null) continue; // ground truth not ready → retry next tick
      const rec = {
        ts: nowISO(), type: 'end', domain: pred.domain, original_ts: pred.ts,
        predicted: pred.prediction, actual: verdict.actual != null ? verdict.actual : '',
        correct: !!verdict.correct, confidence: pred.confidence,
      };
      appendJSONL(this._predFile, rec);
      results.push(rec);
    }
    return results;
  }

  // Built-in scorer for the default self-referential predictors (uses the live signal snapshot).
  _builtinScorer(pred) {
    if (pred.domain === 'signal-stability' && pred.meta && typeof pred.meta.baseline_signal_count === 'number') {
      return () => ({ actual: `${this._lastSignals.length} signals`, correct: this._lastSignals.length === pred.meta.baseline_signal_count });
    }
    if (pred.domain === 'persistence' && pred.meta && pred.meta.watch_type) {
      return () => {
        const present = this._lastSignals.some(s => s.type === pred.meta.watch_type && s.severity === 'high');
        return { actual: present ? 'still present' : 'gone', correct: present };
      };
    }
    return null;
  }

  // ── Step 4: SURPRISE ──────────────────────────────────────────────────────────────────────────
  processSurprises(scored) {
    const surprises = scored.filter(s => s.correct === false && s.confidence >= this.surpriseConfidence);
    for (const s of surprises) {
      appendJSONL(this._beliefFile, {
        ts: nowISO(), domain: s.domain,
        predicted: s.predicted, actual: s.actual, confidence: s.confidence,
        updating_prior_on: `${s.domain} predictions need recalibration (was ${s.confidence} confident, wrong)`,
      });
    }
    return surprises;
  }

  // ── Step 5: REFLECT ───────────────────────────────────────────────────────────────────────────
  reflect() {
    const now = Date.now();
    const beliefs = readJSONL(this._beliefFile, 100);
    const last24h = beliefs.filter(b => safe(() => new Date(b.ts).getTime(), 0) > now - 86400000);
    return { contradictions_24h: last24h.length };
  }

  // ── Calibration layer ─────────────────────────────────────────────────────────────────────────
  /** Per-domain hit-rate + Brier score from scored history. Never throws. */
  calibration() {
    try {
      const ends = readJSONL(this._predFile, 500).filter(p => p.type === 'end' && typeof p.confidence === 'number' && p.correct != null);
      const byDomain = {};
      const roll = (bucket, p) => {
        bucket.n += 1;
        bucket.hits += p.correct ? 1 : 0;
        bucket._brier += Math.pow(p.confidence - (p.correct ? 1 : 0), 2);
      };
      for (const p of ends) {
        const d = byDomain[p.domain] || (byDomain[p.domain] = { n: 0, hits: 0, _brier: 0, recent: [] });
        roll(d, p);
        d.recent.push(p);
        if (d.recent.length > 20) d.recent.shift();
      }
      let oN = 0, oHits = 0, oBrier = 0;
      for (const [domain, d] of Object.entries(byDomain)) {
        d.hitRate = d.n ? +(d.hits / d.n).toFixed(4) : 0;
        d.brier = d.n ? +(d._brier / d.n).toFixed(4) : null;
        const rn = d.recent.length;
        const rHits = d.recent.filter(p => p.correct).length;
        d.recentHitRate = rn ? +(rHits / rn).toFixed(4) : 0;
        oN += d.n; oHits += d.hits; oBrier += d._brier;
        delete d._brier; delete d.recent;
      }
      return {
        overall: { n: oN, hitRate: oN ? +(oHits / oN).toFixed(4) : 0, brier: oN ? +(oBrier / oN).toFixed(4) : null },
        byDomain,
      };
    } catch (e) { this._softFail('calibration', e); return { overall: { n: 0, hitRate: 0, brier: null }, byDomain: {} }; }
  }

  /** Blend a stated confidence toward the domain's observed hit-rate once there's enough evidence. */
  calibrateConfidence(domain, priorConfidence, cal) {
    const d = cal && cal.byDomain ? cal.byDomain[domain] : null;
    if (!d || d.n < 5) return priorConfidence;
    const blended = 0.6 * d.hitRate + 0.4 * priorConfidence;
    return +Math.min(0.95, Math.max(0.05, blended)).toFixed(4);
  }

  // ── Step 6: RECORD + the tick that runs them all ──────────────────────────────────────────────
  tick() {
    const start = Date.now();
    this._tick += 1;
    const signals = this.perceive();
    const predictions = this.predict(signals);
    const scored = this.score();
    const surprises = this.processSurprises(scored);
    const reflections = this.reflect();
    const calibration = safe(() => this.calibration(), { overall: {}, byDomain: {} });
    const duration_ms = Date.now() - start;

    const record = {
      ts: nowISO(), tick: this._tick,
      signals: signals.length, predictions_made: predictions.length,
      predictions_scored: scored.length, surprises: surprises.length,
      reflections,
      calibration: {
        overall_brier: calibration.overall ? calibration.overall.brier : null,
        overall_hit_rate: calibration.overall ? calibration.overall.hitRate : 0,
        domains: calibration.byDomain ? Object.keys(calibration.byDomain).length : 0,
      },
      duration_ms,
    };
    appendJSONL(this._cycleFile, record);
    return { signals, predictions, scored, surprises, reflections, calibration, duration_ms, record };
  }
}

module.exports = { CognitiveLoop, DEFAULT_PREDICTORS };

// ── CLI ───────────────────────────────────────────────────────────────────────────────────────
if (require.main === module) {
  const argv = process.argv.slice(2);
  const OPT = (n, d) => { const a = argv.find(x => x.startsWith(`--${n}=`)); return a ? a.split('=').slice(1).join('=') : d; };
  const ticks = parseInt(OPT('ticks', '3'), 10);
  const dataDir = OPT('data', process.env.SENTIENCE_DATA_DIR || undefined);
  const loop = new CognitiveLoop({ dataDir });
  // A tiny built-in sensor so the CLI shows a live loop out of the box.
  let n = 0;
  loop.addSensor('heartbeat', () => (++n % 3 === 0 ? [{ type: 'tick_burst', severity: 'high', detail: `tick ${n}` }] : []));
  for (let i = 0; i < ticks; i++) {
    const r = loop.tick();
    const c = r.calibration.overall || {};
    console.log(`[sentience-loop] tick=${r.record.tick} signals=${r.signals.length} predicted=${r.predictions.length} scored=${r.scored.length} surprises=${r.surprises.length} brier=${c.brier != null ? c.brier : 'n/a'} hitRate=${c.hitRate != null ? c.hitRate : 'n/a'}`);
  }
  process.stdout.write('', () => process.exit(0));
}
