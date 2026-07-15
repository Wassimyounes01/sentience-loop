'use strict';
// demo.cjs — run the whole predictive-processing loop against a deterministic world, with NO API key.
//
// The world is a counter. A deliberately OVER-confident predictor claims "the counter will be
// divisible by 3 next step" at 0.85 confidence — but that's only true ~1/3 of the time. Watch two
// things happen with zero magic:
//   1. Wrong-but-confident predictions become SURPRISES (each writes a belief-update).
//   2. The calibration layer pulls the stated confidence DOWN toward the observed ~0.33 hit-rate,
//      and the Brier score (lower = better-calibrated) improves.
//
// Run: node examples/demo.cjs

const path = require('path');
// Isolate demo state BEFORE requiring the lib (ledger paths resolve at construction).
process.env.SENTIENCE_DATA_DIR = path.join(require('os').tmpdir(), 'sentience-loop-demo-' + process.pid);
const { CognitiveLoop } = require('../lib/sentience-loop.cjs');

const loop = new CognitiveLoop({ dedupWindowMs: 0 }); // demo: allow every prediction to be logged

let world = 0;
loop.addSensor('counter', () => {
  world += 1;
  return [{ type: 'counter', severity: world % 3 === 0 ? 'high' : 'low', detail: String(world) }];
});

// Over-confident predictor: claims divisibility-by-3 at 0.85 every step (true only ~1/3 of the time).
loop.addPredictor((signals) => {
  const c = signals.find(s => s.type === 'counter');
  if (!c) return null;
  const target = Number(c.detail) + 1; // predict about the next observation
  return { domain: 'div3', prediction: `counter divisible by 3 at step ${target}`, confidence: 0.85, horizonMs: 0, meta: { target } };
});

// Ground-truth scorer: divisibility of the predicted target is knowable and deterministic.
loop.addScorer('div3', (pred) => {
  const t = pred.meta.target;
  return { actual: `step ${t} → ${t % 3 === 0 ? 'divisible' : 'not'}`, correct: t % 3 === 0 };
});

console.log('tick | stated-conf | scored | surprises | brier | hitRate');
console.log('-----|-------------|--------|-----------|-------|--------');
let totalSurprises = 0;
for (let i = 0; i < 15; i++) {
  const r = loop.tick();
  const stated = (r.predictions.find(p => p.domain === 'div3') || {}).confidence;
  const cal = (r.calibration.byDomain && r.calibration.byDomain.div3) || {};
  totalSurprises += r.surprises.length;
  console.log(
    `${String(r.record.tick).padStart(4)} | ${stated != null ? stated.toFixed(3) : '  -  '}       | ` +
    `${String(r.scored.length).padStart(6)} | ${String(r.surprises.length).padStart(9)} | ` +
    `${cal.brier != null ? cal.brier.toFixed(3) : '  -  '} | ${cal.hitRate != null ? cal.hitRate.toFixed(3) : '  -  '}`
  );
}

const cal = loop.calibration();
console.log('\nfinal calibration:');
console.log(`  div3 domain: n=${cal.byDomain.div3.n} hitRate=${cal.byDomain.div3.hitRate} brier=${cal.byDomain.div3.brier}`);
console.log(`  total surprises (confident + wrong): ${totalSurprises}`);
console.log(`  → stated confidence started at 0.850 and was pulled toward the observed hit-rate as evidence accrued.`);
