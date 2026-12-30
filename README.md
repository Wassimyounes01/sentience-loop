<!-- Sentience Loop — white-label. No personal or company identifiers in this file by design. -->

<p align="center">
  <img src="assets/hero.svg" alt="Sentience Loop" width="100%">
</p>

<h1 align="center">🫧 Sentience Loop</h1>

Find out whether an assistant’s confidence matches what actually happens. Save each prediction before the outcome is known, then compare the two when the result arrives.

## Does 85% confidence hold up over time?

The demo predicts with **85% confidence** that the next counter value will be divisible by three. That happens only about one time in three. As outcomes accumulate, the displayed confidence comes down and the log flags confident misses.

- **Review estimates** — Record whether a build is expected to finish on time. Compare predictions with actual finish times to spot optimistic estimates.
- **Compare kinds of forecasts** — Track build time and test success separately. Good predictions about one can otherwise hide weak predictions about the other.

> [!TIP]
> Run `node examples/demo.cjs`. Compare the first `stated-conf` value with the later ones and the observed `hitRate`.

You supply a way to check each outcome independently. If no reliable result ever arrives, a confidence score alone cannot settle the question.

## Find out when a delivery estimate is too confident

An assistant might say a parcel will arrive today with high confidence. Reading the chat tomorrow gives you the prediction but leaves you to reconcile it with the actual delivery record.

**Worked example** — Register a predictor for a fictional shipping desk. On a fresh history, have it predict delivery by the evening with 90% confidence. After the deadline, let your outcome checker report that the parcel is still in transit. With the default 70% surprise threshold, inspect the missed prediction and the surprise record. Repeat with other shipments to build a history.

**What you gain** — The team can compare stated confidence with observed accuracy for shipping alone. One confident miss becomes a case to investigate.

**When to keep it simple** — For one parcel, check the carrier directly. The loop needs a reliable source of actual outcomes.

[Compare related tools](../../../genesis-suite/blob/codex/initial-release/TOOLS.md) · [Test against your current workflow](../../../genesis-suite/blob/codex/initial-release/WORKFLOWS.md)

<details>
<summary><strong>Technical overview</strong></summary>

<p align="center">
  <b>A metacognitive loop that perceives signals, makes falsifiable predictions, scores them when they mature, learns from the surprises, and keeps an honest audit trail — so an agent measures its own accuracy instead of asserting it.</b><br>
  <sub>Sentience Loop is a self-monitoring loop built on one idea from predictive processing: a system that models itself should predict, then check. Each tick it PERCEIVES signals from sensors you plug in, PREDICTS a few falsifiable things with a confidence and a test-after horizon, SCORES past predictions that have now come due against what actually happened, treats the wrong ones as SURPRISE (writing a belief-update), REFLECTS on the recent record, and RECORDS the cycle to an append-only ledger. Nothing self-judges: predictions are scored against real observed outcomes, never against the model's own opinion. Bring your own sensors and scorer; a deterministic built-in demo runs the whole loop with zero dependencies and no API key.</sub>
</p>

</details>

<p align="center">
<img src="https://img.shields.io/badge/license-MIT-8B9EF5" alt="MIT">
<img src="https://img.shields.io/badge/node-%3E%3D18-8B9EF5" alt="node >= 18">
<img src="https://img.shields.io/badge/self--hosted-%240%20to%20run-8B9EF5" alt="$0 to run">
</p>

<p align="center">
<code>predictive-processing</code> · <code>metacognition</code> · <code>self-monitoring</code> · <code>calibration</code> · <code>surprise-minimization</code> · <code>zero-deps</code>
</p>

---

## Why Sentience Loop

An agent that says "I'm improving" is emitting a sentence. An agent that predicted "error rate stays above 3/hr for two hours," logged it with 0.6 confidence and a timestamp, and later scored itself wrong is producing a measurement. Sentience Loop is the machinery for the second kind. It is a closed predictive-processing loop — perceive, predict, score, surprise, reflect, record — that turns claims into falsifiable, timestamped bets and grades them when they come due. Surprises (confident predictions that missed) are the highest-signal events: each one writes a belief-update so the next prediction is better calibrated. Every stage is fail-open (a broken sensor logs and is skipped, never crashes the tick) and every cycle appends an auditable record. Point the sensors at anything that emits signal — logs, metrics, a queue, an API — supply a scorer that reads ground truth, and let the loop keep an honest account of how well it actually understands its world.

---

## What it does

| Module | What it does | Signal |
|---|---|---|
| **sensor bus** | Runs the sensors you register; each returns typed signals, a thrower is logged and skipped | perceive from anything |
| **prediction ledger** | Falsifiable predictions with confidence + a test-after horizon, deduped within a window | claims become bets |
| **scorer + surprise** | Grades matured predictions against ground truth; a confident miss writes a belief-update | learn from being wrong |

---

## Architecture

```mermaid
flowchart LR
    S["sensors\n(you plug in)"] --> P["PERCEIVE\nsignals"]
    P --> PR["PREDICT\nfalsifiable + confidence"]
    PR --> SC["SCORE\nmatured predictions"]
    SC --> SU["SURPRISE\nconfident miss"]
    SU --> BU[("belief-updates")]
    SU --> RF["REFLECT"]
    RF --> RE["RECORD\ncycle ledger"]
    BU -.-> PR
    SC -.-> RE
    classDef acc fill:#2a3157,stroke:#8B9EF5,color:#fff;
    class PR acc;
    class SC acc;
    class SU acc;
```

---

## Quickstart

```bash
# 1. no install needed — pure Node builtins
node examples/demo.cjs           # run the full loop with a deterministic built-in world

# 2. run a handful of ticks and watch predictions mature + get scored
node lib/sentience-loop.cjs --ticks=6

# 3. in your code — bring your own sensors + scorer
#   const { CognitiveLoop } = require('./lib/sentience-loop.cjs');
#   const loop = new CognitiveLoop({ dataDir: './data' });
#   loop.addSensor('errors', () => probeErrors());   // () => [{type,severity,detail}]
#   loop.addScorer('system', (pred) => readGroundTruth(pred)); // -> {actual, correct}
#   loop.tick();                                      // perceive→predict→score→surprise→reflect→record
```

> State (predictions, belief-updates, cycle ledger) persists to ./data as append-only JSONL (gitignored, auto-created). Sensors and scorers are the two seams you fill; everything between is provided. The built-in demo ships a deterministic sensor + scorer so the whole loop runs green with zero dependencies and no API key. Every stage is fail-open: a throwing sensor or scorer is logged to ./data/soft-failures.jsonl and the tick continues.

---

## See it run

<p align="center">
  <img src="assets/product.svg" alt="Sentience Loop — product shot" width="100%">
</p>

---

## Repository layout

```
sentience-loop/
├── lib/
│   └── sentience-loop.cjs   ← the loop: perceive → predict → score → surprise → reflect → record
├── examples/
│   ├── demo.cjs            ← deterministic sensor + scorer; runs the whole loop $0
│   └── sensors.example.cjs ← copy-paste sensor + scorer skeletons
└── data/                   ← predictions + belief-updates + cycle ledger (gitignored, auto-created)
```

---

## Concepts

| Concept | Meaning |
|---|---|
| **Sensor bus** | You register sensors; each returns typed signals. A sensor that throws is logged and skipped — perception never crashes the loop. |
| **Falsifiable prediction** | Every prediction carries confidence and a test-after horizon, and is deduped within a window — no vague claims. |
| **Scoring** | Matured predictions are graded against ground truth you supply — the loop never grades its own homework. |
| **Surprise** | A confident miss. It triggers a belief-update record — the highest-signal event in the loop. |
| **Calibration** | Per-domain Brier score and hit rate; stated confidence is blended toward observed accuracy over time. |
| **Audit trail** | Every perceive → predict → score → reflect step lands in an append-only record, so claims about the agent are checkable. |

---

## Design principles

1. **Predict, then check.** A claim with a confidence and a test-after time is a measurement; the same claim without them is just a sentence. This loop only deals in the first kind.
2. **Never self-judge.** Predictions are scored against real observed outcomes through a scorer you supply — never against the model's own opinion of itself.
3. **Surprise is the signal.** A confident prediction that missed is worth more than a hundred that hit; each one writes a belief-update and sharpens the next.
4. **Fail-open + auditable.** A broken sensor or scorer is logged and skipped, never fatal; every tick appends an honest cycle record you can read back.

---

<p align="center"><sub>Sentience Loop · perceive · predict · score · surprise · reflect · record · MIT</sub></p>
