# Onyx

Onyx is an object-oriented backend framework for Bun.

## Language

**Application**:
The running service that brings together one or more **Modules** and manages their lifecycle.

**Module**:
A boundary within an **Application** that owns services and **Endpoints** and controls which dependencies it shares. Every **Endpoint** belongs to a **Module**.

**Dependency Contract**:
The identity of a dependency that a **Module** can provide or consume. Two **Dependency Contracts** can describe identical behavior and still identify different dependencies.

**Binding**:
A **Module**’s choice of implementation for a **Dependency Contract**. Each **Module** owns at most one **Binding** per **Dependency Contract**.

**Replaceable Binding**:
A **Binding** whose owner explicitly allows the **Application** to change its implementation.

**Application Override**:
An **Application**’s choice of implementation for a **Replaceable Binding**. It takes precedence over the owning **Module**’s conditional choices and applies to every consumer of that **Binding**.

**Binding Reference**:
A typed way to identify one **Binding** when selecting a dependency. It exposes the declared contract and keeps the implementation choice private.

**Export**:
A **Binding** that its owning **Module** makes available to other **Modules**.

**Import**:
An explicit selection of an **Export** from its owning **Module**. The owner retains responsibility for the **Binding** and its dependencies.

**Endpoint**:
An HTTP operation identified by its method and path within an **Application**.

**Core**:
The mandatory part of Onyx shared by every **Application**, including those that serve no HTTP traffic.

**First-party Package**:
An optional capability maintained by Onyx and available to an **Application** through the same extension contracts as third-party packages.
