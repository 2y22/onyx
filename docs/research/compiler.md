# Decorator-free compilation on Bun

[Research question #3](https://github.com/2y22/onyx/issues/3) · Recommendation for prototyping

Use the TypeScript checker at build time to describe dependencies, then construct objects at startup or inside their owning scope. Keep provider choice explicit when a type alone cannot identify a value.

## What can Onyx observe?

[Bun’s TypeScript loader](https://bun.com/docs/runtime/file-types#ts) removes TypeScript syntax without type-checking. Startup with only the executable can inspect values. Running the checker at startup would also require the source project or declarations and would move analysis cost into startup.

| Input | Executable alone | Build analysis |
| --- | --- | --- |
| Class | A retained class supplies a constructor, static values and methods. Calls such as `controller.show(input)` preserve the receiver. | Inspect exported declarations, constructor signatures and parameter symbols with a project-wide `Program` and `TypeChecker`. [Classes](https://www.typescriptlang.org/docs/handbook/2/classes.html) · [Compiler API example](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API#using-the-type-checker) |
| Interface or constructor parameter | No interface value or parameter type annotation. A registration can carry an actual provider class or token. | Resolve the declared type and check assignability. Structural compatibility alone cannot choose between two matching providers. [TypeScript structural typing and erasure](https://www.typescriptlang.org/docs/handbook/typescript-in-5-minutes-oop.html) |
| Generic | `Repo<User>` and `Repo<Order>` share one class value. | Inspect concrete type arguments at the use site. Require separate bindings when specializations need distinct services. An open `T` needs a concrete substitution or explicit token. [Generic erasure](https://www.typescriptlang.org/docs/handbook/2/classes.html#type-parameters-in-static-members) · [Checker](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API#using-the-type-checker) |
| Request schema | An imported schema object survives. A DTO annotation supplies no runtime validator. | Generate checks for an explicitly supported subset such as required primitive fields and arrays. A bare `number` cannot specify a minimum or integer constraint. Require an explicit schema for those rules or an unsupported shape. [Bun JSON loader](https://bun.com/docs/runtime/file-types#json) · [JSON Schema numeric constraints](https://json-schema.org/understanding-json-schema/reference/numeric) |

## Two precedents

- [Java Dagger](https://dagger.dev/semantics/) resolves qualified keys into a component graph, checks missing and duplicate bindings and permits cycles only through deferred edges such as providers. It generates component implementations. Onyx could get entry points and qualifiers from explicit module declarations in place of annotations.
- [.NET dependency injection](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection/service-lifetimes) registers lifetimes and validates scope usage in development. A singleton retaining a scoped service effectively extends its lifetime. An explicit scope lets a singleton perform bounded work. Onyx could diagnose declared captures before serving traffic.

## Proposed experiment

1. Start from declared application roots. Resolve constructor dependencies by symbol and explicit binding, never printed names. Reject missing or ambiguous bindings, eager cycles and transitive captures such as `Singleton → Transient → RequestContext`. Report the dependency path and parameter locations. Require declared lifetimes because a constructor signature expresses no ownership policy.
2. Emit ordered constructor calls for shared objects at startup. Construct request dependencies once per request when needed. Emit a direct call on the selected controller with the selected validator, preserving error handling and cleanup. Keep identical graph checks in development and production.
3. For configuration selecting a finite set of adapters, check each alternative and select once at startup. For runtime plugins, require a dependency and lifetime declaration and validate the combined graph before activation. An opaque factory can hide lookups or retain references. Treat that behavior as outside the proof and keep a runtime scope check for lookups. Preserve runtime dispatch for request-dependent choices.
4. Compare generated calls with startup wiring on Bun using identical handlers and raw Bun as a baseline. Measure build and startup time, artifact size, latency, throughput and allocations separately. Test cross-request isolation, invalid graphs, receiver binding and validation failures before claiming a speedup.
