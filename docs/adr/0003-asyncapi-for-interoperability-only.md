# AsyncAPI for interoperability only, and never for RPC

Onyx generates AsyncAPI 3.1 documents for WebSocket Endpoints and for broker-delivered Jobs, Messages and Event Streams, but only as interoperability and documentation artifacts. They are never an **API Baseline**, a compatibility manifest or a source for the **Generated Client**. Every **RPC Service** is described only by its `.proto` **Protocol Definition**, even on the WebSocket and broker adapters. AsyncAPI cannot express streams of items followed by a terminal outcome, cancellation, deadlines, ordering or delivery guarantees. Its schemas are JSON Schema draft-07, so Onyx emits a lossy rendering, and most AsyncAPI code generators are archived or experimental. Making it a source of truth would mean either losing Onyx semantics or relying on `x-` extensions that tools ignore.

## Considered Options

- **Describe RPC on the WebSocket and broker adapters in AsyncAPI as well.** Rejected: one RPC Service would then have two descriptions that disagree about streams and errors.
- **Use AsyncAPI as the baseline for WebSocket and broker contracts.** Rejected: WebSocket contracts join their **API Version**'s baseline, and broker contracts keep the **Message Contract** compatibility manifest. Both record semantics that AsyncAPI drops.
