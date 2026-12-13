# Bounded specialization for Onyx

For [#52](https://github.com/2y22/onyx/issues/52), test two independent optimizations above the [required compiler behavior](https://github.com/2y22/onyx/issues/14#issuecomment-7679117564). Neither has measured results on Bun.

## Share construction code while keeping ownership explicit

[Go Wire](https://github.com/google/wire/blob/main/docs/guide.md#cleanup-functions) generates provider calls and unwinds acquired dependencies when later providers fail. [Dagger](https://dagger.dev/semantics/advanced.html#resolution-and-runtime) caches a scoped result in the owning component, including access through providers. [Quarkus](https://quarkus.io/guides/writing-extensions/#starting-a-service) records service startup calls for runtime initialization. These suggest separating three decisions in Onyx.

- **Build** one construction function per declared alternative. Pass independent dependencies as parameters. For k independent binary choices emit 2k alternative bodies plus wiring proportional to dependency edges, never a factory for each complete configuration. This bounds emitted alternatives, not validation complexity.
- **Start** by applying Application Overrides, skipping superseded selectors, selecting once and validating the effective graph. Capture reachable Singleton instances or the selected construction functions in callers. Unwind successful initializations in reverse order on failure.
- **Optimize Scoped access** by replacing repeated slot reads with a local where an existing first construction necessarily precedes every reuse in that Operation. Across conditional paths retain a lazy shared slot keyed by owning Module and Binding. Never move construction ahead of a possible Short Circuit. Imports share the owner's slot. Distinct Bindings of one class stay distinct. Each Transient injection or Factory invocation constructs afresh. See [Onyx Lifetimes](https://github.com/2y22/onyx/blob/b01ac1dfd80c64e2f3d4aeb95aec26be439b662c/GLOSSARY.md#language).

**Experiment.** Compare local reuse against always using lazy slots. Vary commerce dependency fan-out and independent choices from 1 to 16. Count generated functions, bytes, slot reads, allocations and startup time. Reject incorrect instance relationships across Orders, Catalog or concurrent Operations, any skipped-path acquisition, or duplicate cleanup. Extra compiler analysis and captured function calls may outweigh fewer reads.

## Stop partial evaluation at shared pipeline boundaries

[Truffle](https://www.graalvm.org/truffle/javadoc/com/oracle/truffle/api/CompilerDirectives.TruffleBoundary.html) lets a compiler author mark where partial evaluation stops. Apply that idea to Onyx code generation only. Fold declared stage presence and known synchronous behavior. Leave request validation outcomes, authorization decisions and application calls dynamic. Preserve receiver dispatch and source locations.

**Experiment.** Compare fully inline pipelines with a fixed per-Endpoint duplication budget in generated syntax nodes. When exhausted, emit shared functions for identical response and cleanup tails parameterized by actual receivers and Operation state. Require equal stage order, async behavior, commitment and error semantics. Emit each remaining distinct tail once, with no new variants for selector combinations. Extra calls and less precise stack traces are risks. Scale from 1 to 1,000 Routes with repeated and distinct tails. Measure bytes, build time, throughput and p99. Check synchronous Hello World, invalid and duplicate Create User responses, and commerce cancellation before and after commitment. Reject any change in observable behavior or unusable source mapping.

For both experiments compare traces against the reference executor and independent conformance expectations before timing. Follow [#19](https://github.com/2y22/onyx/issues/19#issuecomment-7679829470) and [#7](https://github.com/2y22/onyx/issues/7#issuecomment-7674113611) for paired measurements, regression checks and adoption thresholds. Smaller output or fewer reads alone do not establish a runtime win.
