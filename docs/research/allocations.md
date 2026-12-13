# Request allocations on Bun

For [#50](https://github.com/2y22/onyx/issues/50), target zero **explicit Onyx bookkeeping constructions** on the synchronous Hello World success path. Count the framework objects created by generated code and its helpers. This is a structural test. Total heap allocations and speed remain unmeasured.

## What transfers across runtimes

- [Bun routing](https://bun.com/docs/runtime/http/routing) documents zero-allocation dispatch for a static Response cached for the server's lifetime. That replaces a handler. Keep it in a separate static benchmark. Dynamic Hello World must invoke the real Singleton every time under [the compiler decision](https://github.com/2y22/onyx/issues/14#issuecomment-7679117564).
- [Go fasthttp](https://github.com/valyala/fasthttp) reports hot paths with zero allocations and restricts retaining RequestCtx and its members beyond the handler. [.NET ArrayPool](https://learn.microsoft.com/dotnet/api/system.buffers.arraypool-1.return) requires a single return and relinquishing all access. Clearing reused contents is optional. Both show why reuse requires control over every reference.
- Apply [the optimization decision](https://github.com/2y22/onyx/issues/19#issuecomment-7679829470) by eliminating unnecessary work first. Never pool user instances or recycle exposed mutable objects. Defer even private buffer pools unless exclusive ownership through the last consumer is proven, retained capacity is bounded, contents are cleared and the measured gain justifies the complexity.

## What to generate

Under [#14](https://github.com/2y22/onyx/issues/14#issuecomment-7679117564) and [the HTTP contract](https://github.com/2y22/onyx/issues/12#issuecomment-7678750422), classify allocations by purpose.

| Owner | Rule and check |
| --- | --- |
| Onyx machinery | Wire the Singleton once. Directly return the synchronous handler result. Inspect emitted code and transitive helpers for per-call context, scope, argument array, capturing closure, tracking list or async wrapper. Fail Hello World if any is created or the receiver or exception behavior changes. |
| Runtime and transport | Account separately for Bun request handling, JavaScript engine internals and network buffers. Pass through requested native objects. Avoid forcing unused URL or body parsing. A Response constructed by the handler counts as application work even when Bun implements it. |
| Contract and application | For Create User consume the body once. Avoid duplicate parsed representations where equivalent. Preserve validation, required constructors, response filtering and errors. Test success, invalid input and duplicate email with independent wire and call expectations. |
| Required lifecycle | In commerce use Operation-local slots only when reached. Preserve declared sharing, distinct instances, Hooks and cleanup. Short Circuits must skip unused construction. Never store current request state on a Singleton. |

## How to falsify the optimization

1. Compare reference and generated executions with independent assertions per [#14](https://github.com/2y22/onyx/issues/14#issuecomment-7679117564). Interleave two commerce Operations at an await barrier with different identities. Retain references past the next request. Check sharing within each Operation, isolation across them and unchanged old values.
2. Following [#12](https://github.com/2y22/onyx/issues/12#issuecomment-7678750422), disconnect one client before commitment and during a backpressured stream. Delay associated work beyond cancellation. Verify cancellation reaches the producer, the peer succeeds, no second response occurs, and completion then disposal run once after transfer terminates and work settles. Repeat with stream failure and late cancellation. Detach listeners and release framework references on every exit.
3. Use separate diagnostic runs. Count explicit framework constructions by site per completed Operation, stratifying success, rejection, failure and cancellation. Include helper calls and audit uninstrumented generated code. These counters cannot see hidden engine allocations or prove physical heap activity. [Bun's memory tools](https://bun.com/docs/project/benchmarking) expose heap statistics and snapshots. Compare live counts and retaining paths after repeated bursts, drain and comparable GC, alongside process RSS. Look for surviving request graphs after test references are dropped. Neither heap deltas nor RSS measure cumulative allocation traffic. Mark unavailable metrics unknown.
4. Under [#7](https://github.com/2y22/onyx/issues/7#issuecomment-7674113611) and [#19](https://github.com/2y22/onyx/issues/19#issuecomment-7679829470), require full conformance, pin Bun, compare dynamic raw Bun and randomize paired runs with only the candidate switched on or off. Time uninstrumented builds. Report p99, sustainable throughput, build time, artifact size and regressions. For additional optimizations require the adjusted 95% interval to clear the applicable gain threshold (10% memory or allocations, 3% throughput or latency). A narrower counter alone cannot substantiate a total memory claim.
