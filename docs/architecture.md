# Sentience Loop — Architecture

Sentience Loop is a self-monitoring loop built on one idea from predictive processing: a system that models itself should predict, then check. Each tick it PERCEIVES signals from sensors you plug in, PREDICTS a few falsifiable things with a confidence and a test-after horizon, SCORES past predictions that have now come due against what actually happened, treats the wrong ones as SURPRISE (writing a belief-update), REFLECTS on the recent record, and RECORDS the cycle to an append-only ledger. Nothing self-judges: predictions are scored against real observed outcomes, never against the model's own opinion. Bring your own sensors and scorer; a deterministic built-in demo runs the whole loop with zero dependencies and no API key.

## Flow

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

## How it fits together

Sentience Loop is a closed predictive-processing loop with two seams you fill — sensors and a scorer — and everything between provided. A `CognitiveLoop` instance persists three append-only JSONL ledgers under ./data (predictions, belief-updates, cycle records). Each tick runs six steps: PERCEIVE — every registered sensor `() => [{type,severity,detail}]` runs; a thrower is caught to ./data/soft-failures.jsonl and skipped. PREDICT — the loop derives a few falsifiable predictions from the signals, each with a confidence and a `test_after` timestamp, deduped by (domain,text) within a 24h window so the same claim isn't relogged every tick. SCORE — predictions whose `test_after` has passed and that were never scored are graded: a scorer you register per domain reads ground truth and returns {actual, correct}; the loop appends an `end` record (scored at most once, keyed on the original timestamp). SURPRISE — every prediction that was confident (>=0.7) and wrong writes a belief-update naming the prior to recalibrate. REFLECT — surfaces the recent contradiction count. RECORD — appends a cycle summary (signal/prediction/scored/surprise counts + duration). `loop.tick()` runs one cycle; the CLI adds --ticks=N and --data. Fail-open throughout: a broken sensor or scorer degrades to a logged soft-failure rather than crashing the loop.

## Extending it

Every capability is a self-contained module. To add your own, follow the contract the existing
modules use and wire it into the entry point. Keep it portable — config via `.env`, no hardcoded
paths, no personal accounts.

## Design principles

1. **Predict, then check.** A claim with a confidence and a test-after time is a measurement; the same claim without them is just a sentence. This loop only deals in the first kind.
2. **Never self-judge.** Predictions are scored against real observed outcomes through a scorer you supply — never against the model's own opinion of itself.
3. **Surprise is the signal.** A confident prediction that missed is worth more than a hundred that hit; each one writes a belief-update and sharpens the next.
4. **Fail-open + auditable.** A broken sensor or scorer is logged and skipped, never fatal; every tick appends an honest cycle record you can read back.
