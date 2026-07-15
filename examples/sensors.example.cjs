'use strict';
// sensors.example.cjs — copy-paste skeletons for the two seams you fill: sensors + a scorer.
//
// A SENSOR turns some slice of your world into signals:   () => [{ type, severity, detail }]
// A PREDICTOR turns signals into a falsifiable claim:      (signals) => { domain, prediction, confidence, horizonMs, meta? } | null
// A SCORER reads ground truth when a prediction matures:   (pred) => { actual, correct } | null-if-not-ready
//
// Run: node examples/sensors.example.cjs

const { CognitiveLoop } = require('../lib/sentience-loop.cjs');
const loop = new CognitiveLoop({ dataDir: './data' });

// ── SENSOR 1: read a log file and flag error bursts ──────────────────────────────────────────────
loop.addSensor('error-rate', () => {
  // const fs = require('fs');
  // const lines = fs.readFileSync('/var/log/app.log', 'utf8').trim().split('\n');
  // const recentErrors = lines.slice(-200).filter(l => l.includes('ERROR')).length;
  const recentErrors = 4; // ← replace with a real probe
  if (recentErrors >= 3) return [{ type: 'error_spike', severity: 'high', detail: `${recentErrors} errors in the window` }];
  return [];
});

// ── SENSOR 2: queue depth ────────────────────────────────────────────────────────────────────────
loop.addSensor('queue-depth', () => {
  const depth = 0; // ← replace with a real probe (redis LLEN, table count, etc.)
  if (depth > 100) return { type: 'backlog', severity: 'medium', detail: `${depth} items queued` };
  return null; // a bare object, a single item, an array, or null/[] are all fine
});

// ── PREDICTOR: turn a signal into a falsifiable, timestamped bet ──────────────────────────────────
loop.addPredictor((signals) => {
  if (!signals.some(s => s.type === 'error_spike')) return null;
  return {
    domain: 'system',
    prediction: 'error rate stays elevated (>3/window) over the next 2 hours',
    confidence: 0.6,                 // your prior; the calibration layer adjusts it over time
    horizonMs: 2 * 60 * 60 * 1000,   // score it in 2 hours
    meta: { threshold: 3 },
  };
});

// ── SCORER: read ground truth when the prediction's horizon passes ────────────────────────────────
loop.addScorer('system', (pred) => {
  // Return null if the truth isn't observable yet — the loop retries next tick.
  const currentErrorRate = 5; // ← replace with a real read at score time
  return {
    actual: `${currentErrorRate} errors/window`,
    correct: currentErrorRate > (pred.meta ? pred.meta.threshold : 3),
  };
});

// One tick, to show the wiring runs. In production you'd call loop.tick() on a schedule
// (every N minutes) from a daemon, cron, or an outer loop.
const r = loop.tick();
console.log('one tick ran:', {
  signals: r.signals.length,
  predictions: r.predictions.length,
  scored: r.scored.length,
  surprises: r.surprises.length,
  overall_brier: r.calibration.overall.brier,
});
console.log('ledgers written under ./data/ (predictions.jsonl, belief-updates.jsonl, cycles.jsonl)');
