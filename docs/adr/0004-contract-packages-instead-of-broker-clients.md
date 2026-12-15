# Contract Packages instead of standalone broker clients

Other Applications use an Application's broker-delivered **Jobs**, **Messages** and **Event Streams** through a generated **Contract Package**. The package holds the **Message Contracts**, their **Contract Versions**, wire types, codecs, self-contained custom validators and fingerprints. Onyx does not generate standalone producer or consumer clients that connect to a broker on their own. Each importing Application declares its own producers and handlers, so delivery, retries, quarantine, **Signed Envelopes**, infrastructure selection, **Upcasters** and its compatibility manifest stay in an Onyx runtime. Non-Onyx consumers use the AsyncAPI document. The decision is in [Should Onyx generate typed clients for WebSocket Endpoints and broker contracts?](https://github.com/2y22/onyx/issues/177).

## Considered Options

- **Standalone producer and consumer clients for any TypeScript runtime.** Rejected: they would have to reimplement delivery guarantees, quarantine, Signed Envelopes and startup infrastructure selection outside Onyx, or drop them silently.
- **No generated artifact.** Rejected: sharing source or using AsyncAPI-generated types loses the fingerprints that make the consumer-first rollout check work across Applications.
- **Ship only built-in rules and trust producers for custom validation.** Rejected: every consumer must validate a delivery against its source version's full rules.
