# Disposable Bun prototype

Which generated TypeScript changes reduce work while preserving observable behavior?
Run `bun run.ts` in this directory. Open report.html for the recorded comparison.

## Before timing

Measure paired in-process completions per second for dynamic Hello World, Create User and modular commerce. Compare the mandatory ordinary build with each requirement disabled independently. Count explicit framework wrappers and registry lookups separately from runtime allocations. Test replacing the second Scoped lookup with a local for commerce. Test sharing cold validation helpers on 1,000 user Routes while keeping hot ones inline against ordinary static sharing and a reversed selection control. Target user throughput on independent same-mix and shifted inputs. Report generated bundle bytes, generation plus Bun build time and startup initialization. Require independent expected outcomes and differential parity first. No HTTP capacity, latency, memory or production adoption claim from this proxy.

## Reproduction

Use Bun 1.4.4 on Linux x64. Run `bun run.ts && bun report.ts && bun response.ts` here. The first command checks fixtures and regenerates results.json, the second generates report.html from template.html and prints estimates, and the third repeats the post-hoc sensitivity check. No dependencies. Recorded host was a Ryzen 5 8600G, shared desktop, no CPU isolation. Treat variation as material.

## What changed

Ordinary code closes over startup-selected references, emits only required stages, and omits an unused input wrapper. Independently replace references with named Map reads, run stages via an array, or construct one explicit context per invocation. The registry holds already selected references, so this measures a single lookup rather than recursive injection. Counts in results.json are from separate instrumented code over two repository choices. In 6,012 calls the baseline avoids 4,010 registry reads and 6,012 explicit wrappers. JIT elimination is possible. These are source-level counts, not heap measurements.

Commerce shares one Scoped Inventory via a Map. The local variant reuses the first value for Orders after Catalog, reducing reads from 16 to 8 across eight admitted Operations. No object reuse across Operations. The staged security check rejects before construction. The concurrent fixture simulates cancellation and failure by throwing after a microtask. No real transfer, abort signal, database, or transaction.

Ordinary validation shares one error formatter across all Routes. Profile generation ranks invalid inputs by Route from a deterministic 10,000-input training trace (seed 23) and inlines the ten hottest sites. The control mirrors these IDs. Both keep the helper elsewhere. The stored profile fingerprints generator source, platform and Bun. It models counts from known input labels, without live collection. No profile is needed for ordinary generation. Evaluation seeds 1000–1011 and 101000–101011 are separate. The shift increases invalid traffic from 5% to 60% and moves 90% of requests to the opposite end of the Route table, including a previously unseen Route. Duplicate emails remain at 10%. Percentages are sampling probabilities.

## Reading the results

Run independent expectations on instrumented and timed output before sampling. Verify every user Route, response filtering, writes, duplicate and rejected inputs, actual calls, Hook counts, concurrent outcomes and cleanup. Recheck byte equality after rebuilding. Each of 12 blocks shuffles seven variants, with a fresh process per variant and matched inputs. Fixed workload order. Warm at least 65 ms then time at least 120 ms in 10,000-call batches, including repository reset on user batches. Commerce awaits sequentially in timing. Report geometric mean paired rate ratios relative to ordinary. Resample whole blocks 10,000 times, using the 95th percentile of the maximum absolute centered log effect divided by its original standard error across 24 contrasts. Intervals are exploratory with only 12 blocks. Costs are medians for generation plus transpilation and dynamic import plus launch. Exclude profile training, compiler analysis, disk writes, process creation and source maps. Bytes cover the unminified emitted JavaScript.

- Ordinary emitted 298,263 bytes in 6.62 ms. Registry reads added 16,143 bytes, the stage loop 122,181 bytes and the wrapper 13,028 bytes. No stable across-workload speed advantage. The stage loop had a possible shifted loss of 7.2% (−20.7% to +8.6%).
- The stage loop gained 74.3% on a constant string length sink. A post-hoc check using new Response objects and consuming status instead gave a median +7.2% across 12 balanced pairs (range −5.3% to +50.9%). The sink matters. Neither test represents HTTP service.
- Local reuse saved four bytes, emitted in 6.68 ms and changed commerce by +1.0% (−5.9% to +8.5%). Its apparent user gain occurs in unchanged user code, a warning about benchmark noise or layout effects.
- Profile generation added 690 bytes, emitted in 6.84 ms and changed Create User by +13.6% (+2.2% to +26.3%), then −0.2% (−12.9% to +14.2%) under shift. Reversed placement gave +0.6% and +1.8% respectively. No robust gain from the profile.

These checks model a subset of the Plan. No full compiler, source mapping, framework conformance, saturation, p99, GC, memory, allocation profiling or release-grade runs. Apply the full [performance protocol](https://github.com/2y22/onyx/issues/7#issuecomment-7674113611) and [optimization criteria](https://github.com/2y22/onyx/issues/19#issuecomment-7679829470) before adoption. No competitive inference.
