# PROTOTYPE — native fused JSON parse + validation (throwaway, never merge)

Decision prototype for [Do Rust or Zig beat optimized TypeScript on a representative Onyx workload?](https://github.com/2y22/onyx/issues/46),
judged against [When is a Rust or Zig component worth shipping?](https://github.com/2y22/onyx/issues/15#issuecomment-7679202335).

## What is compared

One Onyx-like Application on Bun 1.4.4: `POST /users` (`CreateUser`) and `POST /users/import`
(`ImportUsers { users: CreateUser[] }`). Contracts in `ts/contract.ts` cover nested classes, Wire Names,
code-point lengths, Integer bounds, Email, Pattern, optional arrays with MaxItems + UniqueItems,
unknown-field rejection, canonical error order, 20-error truncation, a 64-level depth limit and
400/413/422 outcomes. Handlers receive real class instances. Everything else in the request is identical.

| Decoder | What it does |
| --- | --- |
| `ts` | Best generated-style TypeScript: fatal `TextDecoder` → `JSON.parse` → specialized checks → construction (`ts/baseline.ts`) |
| `rust` | One N-API call: fused single-pass parse + validation over bytes, emitting a tape of UTF-16 offsets; TS glue slices strings and constructs instances (`rust/`, `ts/native.ts`) |
| `zig` | The identical algorithm and identical hand-declared N-API boundary in Zig (`zig/decode.zig`) |

## Run it

```sh
cd rust && cargo build --release && cp target/release/libonyx_proto_rust.so target/release/libonyx_proto_rust.node && cd ..
cd zig && mkdir -p zig-out && zig build-lib -dynamic -OReleaseFast -lc -fallow-shlib-undefined -femit-bin=zig-out/onyx_proto_zig.node decode.zig && cd ..
bun ts/conformance.ts                 # conformance first: 54 cases + differential fuzzing
taskset -c 2 bun ts/micro.ts           # in-process timing + boundary costs
./bench.sh && bun ts/analyze.ts        # paired end-to-end saturation runs (needs oha)
```

## Results (AMD Ryzen 5 8600G, Linux x86_64 glibc, Bun 1.4.4, powersave governor)

Conformance before timing: all three decoders pass 54 corpus cases and agree on 50,000 fuzzed documents
and on valid batches up to 10,000 users.

End-to-end, server pinned to one core, 8 paired rotated repetitions × 6 s, Bonferroni-adjusted (α = 0.05/16)
bootstrap intervals. Every response was correct (no non-201s). Full table: `results/analysis.txt`, raw: `results/e2e.jsonl`.

| Payload | TS req/s | Rust req/s change | Zig req/s change | Rust p99 | Zig p99 |
| --- | ---: | --- | --- | --- | --- |
| 1 user (190 B) | 76,900 | +5.0% [−1.8, +14.0] **fails** | +3.9% [+0.4, +10.9] **fails** | −3.7% | −3.2% |
| 10 users (1.9 KB) | 51,300 | +19.2% [+17.0, +22.1] passes | +16.3% [+11.7, +22.3] passes | −17.4% (CI misses −15%) | −15.6% |
| 100 users (19 KB) | 12,600 | +51.9% [+45.1, +59.5] passes | +39.5% [+29.4, +52.1] passes | −35.1% passes | −28.7% passes |
| 1,000 users (197 KB) | 1,230 | +85.7% [+76.3, +99.4] passes | +70.3% [+54.9, +89.0] passes | −47.8% passes | −42.7% passes |

Rust vs Zig head to head: +1.0% (1 user), +2.4% (10), +8.9% [+3.8, +14.8] (100), +9.0% [+0.2, +24.3] (1,000).

In-process (`ts/micro.ts`): TS/Rust 1.13× (1 user) rising to 2.03× (10,000 users); TS/Zig 1.05× to 1.87×.
Boundary: empty call ≈ 40 ns, byte view ≈ 75 ns, 19 KB copy ≈ 435 ns for both. Native time is almost all
parsing in the add-on itself; building JS instances from the tape is cheap.

Amdahl check from the profile: on a single 190-byte body, decoding is ~0.6 µs of ~11.5 µs per request, so
even a zero-cost decoder cannot clear the +10% gate there.

## Packaging and maintenance

| | Rust | Zig |
| --- | --- | --- |
| Add-on size, stripped / gzip -9 | 328 KB / 168 KB | 61 KB / 36 KB |
| Load cost (`require`) / extra RSS | 0.45 ms / ~2.0 MB | 0.34 ms / ~1.9 MB |
| Cold release build | 2.9 s | 3.6 s (includes compiler_rt/libc) |
| Source (decoder + N-API) | 968 lines | 776 lines |
| Cross-compilation checked here | Not tested: only the host std target installed; needs per-target toolchains or cargo-zigbuild | Built for linux-gnu/musl x64/arm64, macOS x64/arm64, Windows x64 from one host (not loaded or tested there) |
| Memory safety | Safe Rust except the N-API shim | Manual; relies on fuzzing and ReleaseSafe testing |
| Compiler stability | Stable language, Rust 1.99 | Pre-1.0: this code already needed a syntax fix for 0.17 |

Both are well inside the #15 budgets (2 MB add-on, 5 ms startup, 5 MB idle memory).

## Limits of this evidence (prototype, not qualification)

- One machine, one Bun version, x86_64 glibc only, powersave governor, closed-loop saturation. p99 is measured at saturation, not at equivalent offered load as #15 requires.
- One workload family. No mixed traffic, overload or other primary workloads, so the "no >5% regression elsewhere" rule is untested. The add-on is never called on other routes.
- Native strings are `slice`s of the decoded body. JavaScriptCore may keep the whole body alive while any field is retained. Unmeasured.
- TS baseline gap: a too-deep value that appears under a duplicate key and is then overwritten is invisible after `JSON.parse`. Native returns 413 and TS returns 422. This is outside the corpus.
- The native parser is scalar. SIMD or SWAR scanning is untried upside, and a hand-written fused TypeScript parser is an untried alternative baseline.
- No ARM64, musl, macOS or Windows runtime runs, no ReleaseSafe or sanitizer runs, and no install-from-package test.
