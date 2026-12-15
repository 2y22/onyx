# What AsyncAPI 3 can express about Onyx non-HTTP contracts

Research for [What can AsyncAPI 3 express about Onyx WebSocket, SSE, RPC and Worker message contracts?](https://github.com/2y22/onyx/issues/172). It feeds [How should Onyx describe non-HTTP contracts and audience-specific API Descriptions?](https://github.com/2y22/onyx/issues/174).

Sources were checked on 2026-12-15. Fidelity labels follow the [OpenAPI decision](https://github.com/2y22/onyx/issues/35#issuecomment-7704531601):

- **Exact:** a native field means the same thing.
- **Approximate:** a weaker native field, or a looser schema, is emitted.
- **Inexpressible:** only `x-` extensions or prose can carry it.

## 1. Spec versions

- **AsyncAPI 3.1.0** was released on 2026-01-31 and is the latest version ([spec releases](https://github.com/asyncapi/spec/releases)). Its [release notes](https://www.asyncapi.com/blog/release-notes-3.1.0) say it has no breaking changes. The only addition is a ROS 2 binding. Upgrading a document from 3.0.0 means changing only the `asyncapi` field. Everything below applies to both 3.0 and 3.1.
- The source document for all spec facts below is [`spec/asyncapi.md`](https://github.com/asyncapi/spec/blob/master/spec/asyncapi.md), also rendered at [asyncapi.com/docs/reference/specification/latest](https://www.asyncapi.com/docs/reference/specification/latest).

## 2. Core model relevant to Onyx

**Channels.** A Channel Object has the following fields:

- `address`: a string with `{name}` expressions, or `null`, which means unknown or dynamic.
- `messages`: a map. "Every message sent to this channel MUST be valid against one, and only one" of its entries.
- `parameters`
- `servers`
- `bindings`

Query strings and fragments "SHALL NOT be used" in `address`. Bindings carry them instead.

**Channel parameters are string-only.** The Parameter Object has only `enum` (strings), `default` (string), `description`, `examples` (strings) and `location`, which is a runtime expression. It has no `schema`, `type`, `pattern` or numeric range.

**Operations.** Operations are top-level objects with `action: send | receive`, a required `channel` reference, a `messages` subset, `security`, `bindings`, `traits` and `reply`. They describe the application's own point of view, so one document describes one side of the interaction.

**Request/reply.** The Operation Reply Object has three fields:

- `address`: an Operation Reply Address Object, whose `location` is a runtime expression such as `$message.header#/replyTo`.
- `channel`
- `messages`

Each reply message must match "one, and only one" of the listed messages. The model is one request followed by one reply message. There is no field for a reply sequence, a terminal message, cancellation or a deadline.

**Correlation.** A Message Object's `correlationId` is a Correlation ID Object with a `location` runtime expression. The grammar is `$message.(header|payload)#<JSON Pointer>`. Each message has one correlation ID. Runtime expressions appear only in correlation IDs, reply addresses and parameter `location`.

**Messages.** A message has these fields:

- `headers`: application headers only. They "MUST NOT define the protocol headers".
- `payload`
- `contentType`, defaulting to the document's `defaultContentType`
- `name`, `title`, `summary`, `description`, `tags`, `examples`, `bindings` and `traits`

Traits merge using JSON Merge Patch.

**Security.** There are 13 Security Scheme types: `userPassword`, `apiKey`, `X509`, `symmetricEncryption`, `asymmetricEncryption`, `httpApiKey` (`in: query | header | cookie`), `http` (with `scheme` and `bearerFormat`), `oauth2` (with flows and `availableScopes`), `openIdConnect`, `plain`, `scramSha256`, `scramSha512` and `gssapi`. Security can be declared on a Server, and on an Operation, which also lists the required `scopes`. Each security list contains alternatives, and satisfying any one of them authorizes.

**Components.** `components` can hold reusable definitions of these kinds:

- `schemas`, `servers`, `serverVariables`, `channels`, `operations` and `messages`
- `securitySchemes`, `parameters`, `correlationIds`, `replies` and `replyAddresses`
- `tags`, `externalDocs`, `operationTraits` and `messageTraits`
- `serverBindings`, `channelBindings`, `operationBindings` and `messageBindings`

Keys must match `^[a-zA-Z0-9\.\-_]+$`.

## 3. Schemas and sharing with an OpenAPI 3.2 document

This is the largest constraint for Onyx, because the OpenAPI 3.2 output uses JSON Schema 2020-12. The [OAS 3.2.0 spec](https://spec.openapis.org/oas/v3.2.0.html) defines its Schema Object as a "superset of the JSON Schema Specification Draft 2020-12".

**The AsyncAPI Schema Object is draft-07.** It is "a superset of the JSON Schema Specification Draft 07" and cites draft-handrews-01 for its keywords. It adds `discriminator`, `externalDocs` and `deprecated`. Other differences:

- `$ref` follows AsyncAPI's Reference Object (JSON Reference) rules, not JSON Schema's rules.
- `default` must match the `type`.
- `discriminator` is a bare property-name **string**, with no `mapping`. That property must be listed in `required`, and its value must be the name of a schema.

**Required schema formats.** Every implementation MUST support these:

- `application/vnd.aai.asyncapi[+json|+yaml];version=3.x`
- `application/schema+json;version=draft-07` and `application/schema+yaml;version=draft-07`

**Recommended schema formats** (implementations SHOULD support them):

- Avro 1.9.0
- OpenAPI **3.0.0** Schema Object (`application/vnd.oai.openapi;version=3.0.0`)
- RAML 1.0
- Protobuf 2 and 3

No format is registered for JSON Schema 2019-09 or 2020-12, or for OpenAPI 3.1 or 3.2 schemas. Custom `schemaFormat` values are allowed, but "their implementation is OPTIONAL".

The proposal to adopt 2020-12 ([asyncapi/spec#596](https://github.com/asyncapi/spec/issues/596)) was closed as *not planned* in July 2022, after going stale.

**What a 2020-12 schema loses when it is read as AsyncAPI or draft-07:**

| Onyx OpenAPI output | Draft-07 status |
|---|---|
| `unevaluatedProperties: false` on discriminated `oneOf` branches (closed input objects) | **Inexpressible.** The keyword does not exist in draft-07. `additionalProperties: false` is not equivalent across `allOf`/`$ref` composition. Dropping it only loosens the schema, so the "never reject what the server accepts" invariant still holds. |
| `dependentRequired` (`RequiredWith`) | **Exact.** It can be rewritten as draft-07 `dependencies` with an array value. |
| `prefixItems` | **Exact.** It can be rewritten as the array form of `items` plus `additionalItems`. |
| `$defs` | Rewritten as `definitions`, or as AsyncAPI `components.schemas`. |
| `discriminator: {propertyName, mapping}` | **Approximate.** AsyncAPI's string `discriminator` has no mapping and requires the value to be a schema name. A plain `oneOf` with `const` still validates exactly. |
| `type: [..., "null"]`, `const`, `contentMediaType`, `contentEncoding`, `if/then/else` | **Exact.** All exist in draft-07. |
| `format` | Annotation-only in both drafts in practice. Same fidelity as in OpenAPI. |

**Referencing an OpenAPI document.** The Reference Object allows "internally and externally" located targets, so `$ref: './openapi.json#/components/schemas/UserOutput'` is syntactically valid. Two caveats apply:

- The referenced resource's `schemaFormat` MUST match the format of the referring schema. An OpenAPI 3.2 schema referenced from a default AsyncAPI payload is therefore *interpreted as draft-07*, and its 2020-12 keywords are silently ignored or misread.
- Wrapping the reference in a Multi Format Schema with `application/vnd.oai.openapi;version=3.0.0` is wrong for a 3.2 schema. The official [`@asyncapi/openapi-schema-parser`](https://github.com/asyncapi/parser-js/tree/master/packages/openapi-schema-parser) supports "OpenAPI 3.0.x schemas" only.

There are two faithful ways to share schemas:

1. **Same source, two emitters.** Generate a draft-07 rendering of each contract for AsyncAPI from the same Onyx contract model, and record the losses in the Fidelity Report.
2. **A custom `schemaFormat`.** For example `application/schema+json;version=2020-12` with a 2020-12 payload. This is standards-conformant but optional for tools. The official JS parser does not ship a 2020-12 schema parser, so most tools would treat the schema as opaque or reject it.

## 4. Bindings

The bindings repository is [asyncapi/bindings](https://github.com/asyncapi/bindings) (release v3.1.0, 2026-01-31). It has bindings for these protocols:

- `amqp` and `amqp1`
- `anypointmq`, `googlepubsub`, `http`, `ibmmq` and `jms`
- `kafka`, `mercure`, `mqtt` and `mqtt5`
- `nats`, `pulsar`, `redis`, `ros2` and `sns`
- `solace`, `sqs`, `stomp` and `websockets`

There is **no SSE binding, no PostgreSQL binding and no gRPC or Connect binding**. Searches of the bindings repo for "jetstream", "sse", "server-sent" and "postgres" found only one result: [bindings#282, "Updated NATS bindings"](https://github.com/asyncapi/bindings/issues/282), which was closed as stale in April 2026.

| Binding | Version | Content |
|---|---|---|
| [websockets](https://github.com/asyncapi/bindings/blob/master/websockets/README.md) | 0.1.0 | Channel only: handshake `method` (`GET`/`POST`), `query` and `headers` schemas. "The channel represents the connection", and there is one channel per connection. Server, operation and message bindings are empty. |
| [http](https://github.com/asyncapi/bindings/blob/master/http/README.md) | 0.3.0 | Operation: `method` and `query`. Message: `headers` and `statusCode`, the latter "only relevant for messages referenced by the Operation Reply Object". |
| [kafka](https://github.com/asyncapi/bindings/blob/master/kafka/README.md) | 0.5.0 | Channel: `topic`, `partitions`, `replicas` and `topicConfiguration` (`cleanup.policy`, `retention.ms`/`bytes`, `max.message.bytes`, Confluent schema validation). Operation: `groupId` and `clientId` schemas. Message: `key` schema and schema-registry ID location. |
| [amqp](https://github.com/asyncapi/bindings/blob/master/amqp/README.md) | 0.3.0 | Channel: `is: queue \| routingKey`, exchange (name, type `topic`/`direct`/`fanout`/`default`/`headers`, durable, autoDelete, vhost) and queue (name, durable, exclusive, autoDelete, vhost). Operation: `expiration`, `userId`, `cc`/`bcc`, `priority`, `deliveryMode`, `mandatory`, `timestamp` and `ack`. Message: `contentEncoding` and `messageType`. |
| [sqs](https://github.com/asyncapi/bindings/blob/master/sqs/README.md) | 0.3.0 | Channel: queue (`fifoQueue`, `deduplicationScope`, `fifoThroughputLimit`, `deliveryDelay`, `visibilityTimeout`, `receiveMessageWaitTime`, `messageRetentionPeriod`, `redrivePolicy` with DLQ and `maxReceiveCount`, IAM `policy`, `tags`) and `deadLetterQueue`. Operation: `queues`. |
| [nats](https://github.com/asyncapi/bindings/blob/master/nats/README.md) | 0.1.0 | Operation `queue` only, meaning a core-NATS queue group. **Nothing for JetStream**: no stream, consumer, durable name, ack policy or retention. |
| [redis](https://github.com/asyncapi/bindings/blob/master/redis/README.md) | 0.1.0 | All binding objects are empty and "reserved for future use". |
| [mercure](https://github.com/asyncapi/bindings/blob/master/mercure/README.md) | 0.1.0 | All empty. Mercure runs over SSE, but the binding records nothing about SSE framing. |

Open spec request [asyncapi/spec#1234, "model retry policies and dead-letter routing on operations"](https://github.com/asyncapi/spec/issues/1234) confirms that retry and DLQ semantics have no protocol-neutral field today. SQS `redrivePolicy` is the only native retry or DLQ field.

## 5. Per-transport fidelity

### WebSocket Endpoints and the Message Protocol

([WebSocket decision](https://github.com/2y22/onyx/issues/90#issuecomment-7713713771))

| Onyx concept | Fidelity | How |
|---|---|---|
| Endpoint path and handshake query and headers | Exact | One channel per Endpoint, server `protocol: ws`/`wss`, `ws` channel binding `method: GET`, `query` and `headers` |
| Path parameters | Approximate | Channel `{param}` is untyped. `enum` and `default` only. There is no integer, pattern or range type. |
| Inbound and outbound message types | Exact for payload schemas, subject to the draft-07 losses in §3 | Channel `messages` plus `receive` (inbound) and `send` (outbound) operations |
| Text or binary codec | Approximate | `contentType` per message. The binary codec schema is opaque unless it is Protobuf or Avro. |
| Subprotocol negotiation (`Sec-WebSocket-Protocol: onyx.v1.json`) | Approximate | Can appear in the handshake `headers` schema as a `const` or `enum`. It has no semantic meaning there. |
| Request ID correlation, one terminal reply per request | Approximate | `reply` with no `address` on the same channel, plus `correlationId: $message.payload#/id`. "Exactly one terminal reply" and "no reuse of in-flight IDs" are not stated. |
| Result, typed error and "cancelled" as alternative replies | Exact | `reply.messages` lists them, and exactly one must match |
| Cancel and control messages, deadlines, concurrency and reply ordering | Inexpressible | Cancel can be described as another message type, but its effect on the request cannot |
| Message Size Limit, Inbound Queue, Send Buffer, overflow, overload and stall policies | Inexpressible | Bindings carry no field for these |
| Close codes (1007, 1008, 1009, 1011, 1012, 1013; 4000–4999 application reasons) | Inexpressible | Close frames are not messages |
| Broadcast and droppable or coalesced types | Inexpressible | |
| Raw Endpoints with their own correlation | Same as above | Correlation is exact only if it is a header or payload field reachable by JSON Pointer |

### SSE Subscriptions

([SSE decision](https://github.com/2y22/onyx/issues/89#issuecomment-7713582251))

| Onyx concept | Fidelity | How |
|---|---|---|
| Subscription as a server-to-client stream of typed events | Approximate | A channel with an `http` server protocol and a `send` operation (from the server's view) with the `http` operation binding `method: GET`. Event types are channel `messages`. There is no SSE binding, and the Mercure binding is empty. |
| SSE framing (`event:` name, `data:`, `id:`, `retry:`, comment heartbeats) | Inexpressible | Can only be modeled by convention, for example `name` holding the `event:` field, or a payload schema of the framed record |
| `EventId<T>`, `Last-Event-ID` and Resume Position | Approximate at best | `Last-Event-ID` can appear in a request-side `headers` schema. Resume, Gap and Rejected outcomes cannot be expressed. |
| Gap Event and Terminal event (`error`/`end`) types | Exact as message types | Their ordering role ("first after resume", "last") cannot be expressed |
| Overflow policy, stall deadline and Subscription Limit | Inexpressible | |
| Cookie or query authentication | Exact | `httpApiKey` with `in: cookie` or `in: query`, or `http` bearer |

The existing OpenAPI 3.2 output already describes SSE more natively, using `text/event-stream` with `itemSchema`. AsyncAPI adds no SSE semantics beyond that.

### RPC Methods and streams

([RPC decision](https://github.com/2y22/onyx/issues/117#issuecomment-7729212170))

| Onyx concept | Fidelity | How |
|---|---|---|
| Unary over a broker (request/reply) | Exact for shape | Request operation plus `reply` with `address.location: $message.header#/replyTo` and `correlationId` |
| Unary over WebSocket RPC | Approximate | As in the WebSocket section |
| Server streaming, client streaming and bidirectional | Inexpressible as a contract | Can only be approximated as separate `send` and `receive` operations whose messages share a correlation ID. Item, credit, half-close and completion messages can be listed. Their sequencing ("N items then one terminal outcome") cannot be expressed. |
| gRPC and Connect adapters | Out of scope for AsyncAPI | There is no binding. A `.proto` file can be embedded with `schemaFormat: application/vnd.google.protobuf;version=3` for payload types only. Services and methods are not modeled. |
| Call ID, Attempt ID and Idempotency Key | Approximate | `correlationId` has only one slot. The other IDs can appear as header schema fields with no stated semantics. |
| Deadlines, cancellation, retry policy and the "possible remote effects" outcome | Inexpressible | |
| RPC Service namespace and versioning | Approximate | `info.version`, `tags` and channel address prefixes |

### Workers: Jobs, Messages and Event Streams

([Worker decision](https://github.com/2y22/onyx/issues/70#issuecomment-7712209023))

| Onyx concept | Fidelity | How |
|---|---|---|
| Typed payload per Job, Message or Event Stream | Exact, subject to §3 | Message `payload`, `headers` and `contentType` |
| Destinations: queue, topic, exchange, routing key | Exact on RabbitMQ (`amqp`), Kafka, SQS, SNS and core NATS | Channel `address` plus the channel binding |
| Destinations on NATS JetStream, Redis and PostgreSQL | Approximate | `address` only. JetStream has a subject but no stream or consumer config. Redis and PostgreSQL have no binding content. PostgreSQL also has no recognized `protocol` value. |
| Competing consumers (Job) | Approximate | AMQP queue, NATS queue group, Kafka `groupId`. There is nothing for Redis or PostgreSQL. |
| Fan-out Message subscriptions that settle independently | Approximate | Multiple `receive` operations or queues. Independent settlement is not stated. |
| Event Stream partitions, Consumer Groups and Checkpoints | Approximate | Kafka `partitions`, `groupId` and message `key` cover the configuration. Checkpoint semantics and starting position are inexpressible. |
| Per-key ordering | Approximate | Kafka message `key` and SQS FIFO (`fifoQueue`, message group). There is no protocol-neutral ordering field. |
| Delivery guarantees (at-least-once, durable acceptance), Publication Outcome and mandatory routing | Mostly inexpressible | AMQP `mandatory` and `deliveryMode: 2` are the only native signals |
| Retry policy, backoff, quarantine and Dead Letter | Inexpressible, except SQS | SQS `redrivePolicy`/`deadLetterQueue`. See [spec#1234](https://github.com/asyncapi/spec/issues/1234). |
| Delayed or scheduled delivery, priority and TTL | Approximate on SQS and AMQP | SQS `deliveryDelay`, AMQP `priority` and `expiration` |
| Broker credentials | Exact | `userPassword`, `X509`, `scramSha256`/`512`, `plain`, `gssapi`, `oauth2` |

## 6. Cross-cutting facts

- **Channel parameters:** string-only with `enum`, `default`, `examples` and `location` (see §2). Typed parameters are Approximate.
- **Security:** schemes map cleanly to Authentication Modes (bearer, cookie and query API keys, OAuth2 and OIDC with scopes, SASL, mTLS). Authorization Policies beyond OAuth scopes are inexpressible.
- **One document, one perspective:** `send` and `receive` are stated from the described application's view. A client's document is the mirror image. Tools can derive it, but the spec has no "both sides" mode.
- **Byte stability:** nothing in AsyncAPI prevents deterministic output. Message, channel and operation keys are user-chosen map keys, so declaration order can be preserved as in OpenAPI.
- **Validating documents:** the official JSON Schemas for each spec version are at [asyncapi/spec-json-schemas](https://github.com/asyncapi/spec-json-schemas) (v6.11.1 includes `3.0.0.json` and `3.1.0.json`). These play the same role as the OpenAPI schema check in the OpenAPI Verification.

## 7. Tooling maturity (as of 2026-12-15)

| Tool | State |
|---|---|
| [@asyncapi/parser](https://github.com/asyncapi/parser-js) 3.6.6 (2026-10) | Active. Its compatibility table lists spec 3.x as fully supported. 3.6.0 added 3.1.0. Validation uses Spectral rulesets plus Ajv. Out of the box it parses only AsyncAPI and draft-07 schemas. Plugins exist for Avro, OpenAPI 3.0, RAML (repo archived) and Protobuf (4.0.1, 2026-12). There is no 2020-12 plugin. |
| [@asyncapi/cli](https://github.com/asyncapi/cli) 6.3.1 (2026-11) | Active. Validate, bundle, convert and generate. |
| [@asyncapi/converter](https://github.com/asyncapi/converter-js) 2.0.2 | Active. 2.x to 3.x upgrade. |
| [@asyncapi/generator](https://github.com/asyncapi/generator) 3.5.5 (2026-12-12) | Active, but most code templates are **archived**: nodejs, nodejs-ws, java-spring, python-paho, ts-nats, go-watermill, dotnet-nats, dotnet-rabbitmq and php. The remaining official templates are html, markdown, java (JMS), java-spring-cloud-stream (generator ≤ 3.3.0) and the **baked-in** client templates (WebSocket in JavaScript, Python, Java and Dart, and Kafka in Java). The README marks the baked-in templates as an "Experimental Feature … not recommended for production use". |
| [@asyncapi/html-template](https://github.com/asyncapi/html-template) 3.5.6 and [asyncapi-react](https://github.com/asyncapi/asyncapi-react) 3.3.0 | Active, with documentation rendering for 3.x |
| [Modelina](https://github.com/asyncapi/modelina) 5.10.1 (2025-10; 6.0.0-next prereleases through 2026-09) | Payload models for many languages, including TypeScript. Its README lists AsyncAPI "2.0.0 -> 3.0.0" (3.1.0 is not listed), JSON Schema draft-4, 6 and 7, and OpenAPI 3.0 and 3.1. It does not list 2020-12. |
| [Glee](https://github.com/asyncapi/glee) | Archived |

Taken together, AsyncAPI 3 is well supported for **parsing, validation, documentation rendering and payload model generation**. For **client and server code generation**, official support is thin, partly experimental and mostly archived. Onyx cannot rely on an AsyncAPI generator to produce clients equivalent to the first-party TypeScript Generated Client, which is generated from the Application Plan in any case.

## 8. Summary for the follow-up decision

- **Exact:** payload and header types (in draft-07 form), channels, addresses and broker destinations for amqp, kafka, sqs and core nats, send and receive directions, single-reply request/reply with header or payload correlation, alternative reply message sets, the WebSocket handshake and broker and HTTP security schemes.
- **Approximate:**
  - typed channel parameters (strings only)
  - 2020-12 to draft-07 schema conversion (`unevaluatedProperties` is lost, and the discriminator has no mapping)
  - SSE described as HTTP GET plus messages
  - Message Protocol correlation
  - Event Stream partitions, groups and keys
  - destinations on JetStream, Redis and PostgreSQL
- **Inexpressible:** streams of N items plus a terminal outcome, cancellation, deadlines, ordering and concurrency, WebSocket close codes, buffer and overflow policies, SSE framing and resume, delivery guarantees, retry and quarantine (except SQS), Checkpoints, gRPC and Connect services, and Authorization Policies beyond scopes.
- **Sharing with OpenAPI 3.2:** there is no standard path for 2020-12 schemas. Onyx can emit a draft-07 rendering of the same contracts, or use an optional custom `schemaFormat` that most tools will not understand.
