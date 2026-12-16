# Onyx

Onyx is an object-oriented backend framework for Bun.

## Language

**Application**:
The running service that brings together one or more **Modules** and manages their lifecycle.

**Execution Profile**:
A named selection of the capabilities an **Application** runs together. Different profiles can run the same **Application** as an HTTP service, a **Worker** or both.

**Application Plan**:
The description of an **Application**’s declared structure and behavior, including its **Modules**, **Bindings**, **Lifetimes**, **Routes**, contracts and **Hooks**. It includes the alternatives the **Application** may select at startup.

**Performance Advisor**:
Onyx’s read-only inspection tool for identifying avoidable work in an **Application** and explaining the risks of changing a **Lifetime**.

**Module**:
A boundary within an **Application** that owns services and **Endpoints** and controls which dependencies it shares. Every **Endpoint** belongs to a **Module**.

**Configuration Contract**:
A **Module**’s declaration of related settings, their types, defaults and validation rules. Its consumers share one immutable set of validated values for the lifetime of an **Application**.

**Configuration Source**:
A provider of values for **Configuration Contracts**. The **Application** chooses its sources and their order of precedence.

**Dependency Contract**:
The identity of a dependency that a **Module** can provide or consume. Two **Dependency Contracts** can describe identical behavior and still identify different dependencies.

**Binding**:
A **Module**’s choice of implementation for a **Dependency Contract**. Each **Module** owns at most one **Binding** per **Dependency Contract**.

**Conditional Binding**:
A **Binding** whose owner declares alternative implementations and the configuration field that selects one at startup.

**Replaceable Binding**:
A **Binding** whose owner explicitly allows the **Application** to change its implementation.

**Application Override**:
An **Application**’s choice of implementation for a **Replaceable Binding**. It takes precedence over the owning **Module**’s conditional choices and applies to every consumer of that **Binding**.

**Test Application**:
An **Application** created for a test with its own configuration, instances and lifecycle. It may use **Test Substitutions**.

**Test Substitution**:
A replacement for a **Module** or a **Binding** in a **Test Application**. A **Binding** can be substituted in a test even when its owner disallows an **Application Override**.

**Binding Reference**:
A typed way to identify one **Binding** when selecting a dependency. It exposes the declared contract and keeps the implementation choice private.

**Export**:
A **Binding** that its owning **Module** makes available to other **Modules**.

**Import**:
An explicit selection of an **Export** from its owning **Module**. The owner retains responsibility for the **Binding** and its dependencies.

**Route**:
The combination of an HTTP method and a path pattern that identifies one **Endpoint** across all **Modules** in an **Application**. Parameter names alone do not distinguish **Routes**.

**Endpoint**:
An HTTP handler identified by its **Route**. Each request it handles is a separate **Operation**.

**Hook**:
A participant in one or more stages of an HTTP **Operation**, registered by an **Application**, **Module** or **Endpoint**. Onyx controls when execution advances to the next stage.

**Short Circuit**:
An early response selected before the **Endpoint** handler runs. It skips the remaining incoming stages while preserving applicable response processing and cleanup.

**Identity**:
The **Application**’s typed representation of the caller for one **Operation**. An **Operation** has at most one **Identity**, fixed once established. An anonymous caller has none.

**Service Authority**:
The permission a service exercises on its own behalf, including when it carries out an already approved business commitment.

**Delegated Authority**:
Permission for a service to act on a subject’s behalf in another **Operation**, limited by both parties’ permissions. It names the intended recipient, permitted actions, resource constraints and expiry.
_Avoid_: **Delegated Grant**

**Delegation**:
A time-limited grant of **Delegated Authority**. It is tied to the originating **Session** or **Token Family** by default and may be independent when explicitly issued that way.

**Delegation Credential**:
Evidence of a **Delegation** presented to its intended recipient. The acting service must also establish its own identity.
_Avoid_: **Access Token**

**Delegation Store**:
A shared record of **Delegations**, their parent relationships and their revocation status.

**Delegation Policy**:
The rules governing which **Delegations** may be issued, to whom, for which actions and resources, for how long and with what permission to delegate further.

**Service Identity**:
The logical identity of a service, shared across its replicas and independent of where they run.

**Acting Service**:
The service whose permissions the recipient checks for a call, **Job** or **Message**. When intermediaries deliver work unchanged, the original producer remains the **Acting Service**.

**Service Authentication**:
The recipient’s verification of the **Acting Service**’s **Service Identity** using evidence it trusts independently of any **Delegation Credential**.

**Service Trust Policy**:
An **Application**’s declaration of which **Service Identities** a recipient trusts, which evidence it accepts and how current verification must be.

**Delivery Intermediary**:
A service that relays work on its way to the recipient. Its own **Service Identity** establishes who delivered the work, leaving the producer’s identity to be verified separately.

**Signed Envelope**:
A producer’s signed record of a **Job**, **Message**, **Event Stream** record or broker **RPC** request or reply that binds its logical identity, exact payload bytes, intended audience (`svc:`, `msg:` or `stream:`) and security context for a finite time. Broker delivery attempts share the same record; broker RPC retries sign each fresh Attempt ID.

**Envelope Version**:
An immutable format of the **Signed Envelope** itself, identified by a positive integer and independent of the **Contract Version** of the payload it carries.

**Retired Signing Key**:
A key withdrawn from signing whose earlier **Signed Envelopes** remain eligible for verification until they expire.

**Revoked Signing Key**:
A key whose **Signed Envelopes** are rejected regardless of when they were signed.

**Attribution**:
A record of who initiated a workflow. **Attribution** grants no permission to act on that party’s behalf.

**Authentication Mode**:
The rule governing how an **Operation** treats credentials. Public ignores credentials, Optional verifies them when present, and Required demands valid credentials.

**Provider Registration**:
An **Application**’s named configuration for one relationship with an external OAuth or OpenID Connect provider. Several **Provider Registrations** can refer to the same provider.
_Avoid_: Provider, provider instance

**Authorization Attempt**:
A single, short-lived exchange initiated by a browser through a **Provider Registration** for sign-in, account linking or delegated API access. Each attempt belongs to the initiating browser and can be completed only once.

**External Account**:
An account identified by a verified issuer and subject pair or an equivalent stable provider identifier. The **Application** decides which local subject, if any, it belongs to.
_Avoid_: Email address, **Identity**

**External Access Token**:
A signed or opaque credential issued by an external authorization server for access to a protected API. Its verified claims can inform the **Application**’s **Identity** for an **Operation**.
_Avoid_: ID token, **Access Token**

**Delegated Grant**:
Permission from a user for the **Application** to access an external resource on their behalf through a **Provider Registration**. It covers specific scopes and can outlive a local **Session**.

**Credential Store**:
The **Application**’s protected store for credentials that allow continued use of a **Delegated Grant**. It coordinates replacement of those credentials across replicas.

**Authenticator**:
A participant that detects credentials and verifies them to establish an **Identity** for an **Operation**.

**Authorization Policy**:
A rule that determines whether a caller may perform an **Operation** using the caller’s **Identity**, validated business input or both. A rule may also apply to anonymous callers.

**Proxy Policy**:
The **Application**’s rule for admitting direct requests and deciding which network peers may supply forwarding information.

**Client Connection**:
An immutable view of one HTTP request’s immediate peer, resolved client address, whether trusted forwarding was used and the **External Origin** when available. All consumers share the same view under the **Proxy Policy**.

**External Origin**:
The validated public scheme, host and effective port of the request’s destination. The browser’s Origin header describes the request’s source.

**Rate Limit**:
A rule that bounds how often a group of requests or WebSocket messages may proceed. Consumed allowance is never returned. Several **Rate Limits** can apply to the same request or message.

**Concurrency Limit**:
A rule that bounds how many WebSocket connections or **SSE Subscriptions** sharing one key may be open at once. Each admitted connection holds a slot until its final cleanup, then returns it.

**Rate Limit Key**:
The value that determines what shares a **Rate Limit**’s or **Concurrency Limit**’s allowance, such as a client address, a tenant identifier or a single WebSocket connection.

**API Key**:
A reusable credential belonging to one personal or machine subject. Its identity and ownership survive secret rotation. The issuer may differ from the subject.

**API Key Version**:
One expiring secret of an **API Key**. During rotation, the current and previous versions may both be valid for a limited time.

**API Key Scope**:
An explicit limit on what an **API Key** permits. An action must fall within the key’s scopes and the subject’s current permissions.

**Authentication Challenge**:
An expiring attempt to satisfy a **Factor Policy** for login, **Step-up** or recovery across one or more **Operations**. It can complete only once.

**Authentication Verification**:
Short-lived, single-use proof that a subject completed an **Authentication Challenge**. It is valid only in the **Operation** that completed the challenge and only for the challenge’s purpose.

**Factor Policy**:
An **Application** rule specifying acceptable combinations of independent authentication factors, their required properties and how recently they must have been verified.

**Step-up**:
Additional authentication for an already authenticated caller, scoped to one intended action by default. An **Application** may instead request time-limited elevation for a **Session** or **Access Token**.

**Action Approval**:
Short-lived, single-use evidence of **Step-up** for one subject, authentication context and intended action with specific validated inputs. The protected **Operation** still requires authorization.

**Passkey Challenge**:
An expiring, single-use challenge for one registration or authentication attempt. It belongs to one relying party, initiating client and purpose, and to a particular subject when known.

**Passkey Credential**:
A public-key credential registered to one **Application** subject for a relying party. A subject may have several, each independently revocable.

**Passkey Verification**:
Short-lived, single-use proof that a subject authenticated with a specific version of a **Passkey Credential** in the current **Operation**. Revocation invalidates the proof.

**Password Credential**:
The stored record that lets an **Application** verify a password for one of its subjects.
_Avoid_: User account, password

**Password Verification**:
Short-lived proof that a subject supplied the correct password for a specific version of a **Password Credential**. Replacing or removing the password invalidates the proof, while upgrading the hash preserves it.

**Password Policy**:
The rules a proposed password must satisfy when a subject enrolls, changes or resets a password. A later policy change does not invalidate an existing **Password Credential**.

**Password Reset Credential**:
An expiring, single-use secret that authorizes replacing a subject’s **Password Credential**.
_Avoid_: Temporary password, login token

**TOTP Credential**:
A confirmed shared secret that lets an **Application** verify time-based one-time codes for one subject. A subject may have several, each independently removable. Replacing the secret creates a new credential.
_Avoid_: TOTP authenticator, OTP device

**TOTP Verification**:
Short-lived, single-use proof that a subject supplied a valid, previously unused code for a specific **TOTP Credential** in the current **Operation**. Removing or replacing the credential invalidates the proof.

**Recovery Code**:
A single-use secret from a subject’s **Recovery Code Set** that counts as evidence only for recovery, never for login or **Step-up**.
_Avoid_: Backup code

**Recovery Code Set**:
The group of **Recovery Codes** issued to one subject at the same time. A subject has at most one active set, and activating a new set invalidates every unused code in the previous one.
_Avoid_: Backup codes

**Recovery Code Verification**:
Short-lived, single-use proof that a subject supplied an unused **Recovery Code** in the current **Operation**. Consuming the code happens at verification, so the code cannot be used again even if the challenge fails.

**Recovery Grant**:
Short-lived permission, obtained by completing a recovery **Authentication Challenge**, to manage one subject’s authentication factors and **Recovery Code Set**. It authorizes nothing else and is never a **Session**.

**Administrative Recovery Credential**:
An expiring, single-use secret that an authorized administrator issues so a subject can start recovery without their lost factors. The administrator never sees or changes the subject’s factors.
_Avoid_: Reset token, temporary password

**Session**:
A server-side record of a caller’s continuing authentication, referenced by an opaque Session ID. It holds a subject reference and **Session Attributes**, never an **Identity**, and revoking it takes effect for later **Operations**.
_Avoid_: Login, session state

**Session Attributes**:
The immutable, **Application**-defined facts recorded when a **Session** is issued, such as authentication time or method.
_Avoid_: Session data, session bag

**Access Token**:
A short-lived, self-contained signed credential. Revocation reaches it only through expiry.
_Avoid_: JWT, bearer token

**Refresh Token**:
A stored, single-use credential that is exchanged for a new **Access Token** and a successor **Refresh Token**.

**Token Family**:
The chain of **Refresh Tokens** descended from one issuance. Revoking it invalidates every member.

**Reuse Grace**:
The short window in which presenting an already exchanged **Refresh Token** is rejected as superseded rather than treated as theft of its **Token Family**.

**Rotation**:
Replacing a **Session**’s ID with a new one, invalidating the old ID at once.

**Revocation List**:
An opt-in record of revoked **Access Tokens** that are not yet expired.

**Revocation Latency**:
The longest time a revoked **Session** may still authenticate new **Operations** because of cached lookups.

**Revalidation Interval**:
The longest time a long-lived connection may continue after its **Session** or credential stops being valid.

**Key Set**:
The signing key and accepted verification keys for **Access Tokens**, each identified by a key ID.

**Idle Timeout**:
The period after which an unrenewed **Session** expires. Renewal moves it forward but never beyond the **Absolute Lifetime**.

**Absolute Lifetime**:
The fixed latest expiry of a **Session**, set at issuance and never extended.

**Completion Hook**:
A **Hook** that observes the final outcome of an HTTP **Operation** exactly once before cleanup. It cannot change the response.

**Request Contract**:
The declaration of which inputs an **Endpoint** accepts, where each comes from in the request and how each becomes a value the handler receives.

**Response Contract**:
The declaration of what an **Endpoint** promises to return to a client. For an object, it defines which fields the client can see.

**Wire Name**:
The external name of a contract field in input, output and validation paths. It can differ from the name the **Application** uses.

**Structural Limit**:
A bound on the nesting, collection sizes or total number of values in an input. In JSON, it applies even to values that a later occurrence of the same key replaces.

**Field Constraint**:
A rule that limits which values a contract field accepts without changing those values.

**Contract Conversion**:
An explicit mapping between a field’s external representation and the value the **Application** uses. A contract can require decoding, encoding or both.

**Validation Error**:
A failure to satisfy a contract, identified by its source, field path and stable code. The path uses **Wire Names** and collection indices.

**API Description**:
The machine-readable description of an **Application**’s HTTP **Endpoints**, WebSocket **Endpoints** and broker-delivered **Jobs**, **Messages** and **Event Streams**, generated from their contracts and declared outcomes for one **Description Audience**.
_Avoid_: Spec, schema, Swagger

**Description Audience**:
A named group of readers, such as public, partner or internal, for whom an **API Description** is generated. It controls only what is documented, never who may call.
_Avoid_: Audience (alone), visibility

**Description Fidelity**:
How exactly an **API Description** expresses a contract rule: exact, approximate or opaque. An **API Description** never rejects a value the **Application** accepts.

**Fidelity Report**:
The list of rules, outcomes and headers that an **API Description** or **Protocol Definition** expresses only approximately, opaquely or not at all, each traced to its source.

**Generated Client**:
Consumer code generated from an **Application** that calls its HTTP and WebSocket **Endpoints** and returns their declared outcomes and messages as typed values.
_Avoid_: SDK

**API Version**:
A labelled group of HTTP **Endpoints** published together under one path prefix, which changes only compatibly once stable. It is the HTTP counterpart of an **RPC Service** namespace.
_Avoid_: Revision, release

**API Baseline**:
The accepted record of what a published **API Version** or **RPC Service** promises to existing clients, against which every later change is judged.
_Avoid_: Snapshot, lockfile

**Breaking Change**:
A change after which an existing client of an **API Version** or **RPC Service** can no longer exchange some value it could before. It requires a new **API Version** or namespace.

**Outbound Call**:
One request by an **Application** to an external HTTP service. It has one outcome and shares its time budget across all **Outbound Attempts**, including the waits between them.

**Outbound Attempt**:
One effort to send an **Outbound Call** and receive its response. A retry starts another attempt, while an open circuit can reject the call before its first attempt.

**Representation**:
The selected form of a resource that an HTTP response describes or delivers, including its media type, content encoding and associated metadata.

**Representation Metadata Provider**:
A participant that supplies information about a **Representation** before the **Endpoint** handler runs so Onyx can evaluate conditional requests without generating the response body.

**Response Context**:
The part of an HTTP **Operation** that holds pending response headers and cookies. It can be changed until **Response Commitment**.

**Response Commitment**:
The point at which the response status and headers become final and the **Application** can no longer replace the response.

**Body Limit**:
The maximum number of request body bytes an **Endpoint** accepts through one kind of body consumer. Every **Body Limit** is finite.
_Avoid_: Max body size, payload limit

**Uploaded File**:
A file part of a multipart request that Onyx holds for an **Operation**. The **Operation** owns it until the handler explicitly moves or transfers it.
_Avoid_: Temp file, attachment

**Upload Spill Budget**:
The total storage an **Application** allows for **Uploaded Files** held across all concurrent **Operations**.

**SSE Subscription**:
A single streaming HTTP **Operation** that delivers server-sent events to a client. Reconnecting starts a new **Operation**, even when delivery resumes from a previous event.

**Resume Position**:
The opaque, typed point after which a client asks an **SSE Subscription** or resumable **RPC Method** to continue delivery. It identifies a position and grants no access.
_Avoid_: Cursor, last event ID

**Replay Source**:
An explicitly registered component that finds the events after a **Resume Position**. It reports whether delivery resumed without loss, resumed after a **Gap Event** or was rejected.

**Gap Event**:
An application-defined event that tells a client some events it requested are no longer available. Onyx never skips undeliverable events silently.

**Send Buffer**:
The bounded queue of serialized output waiting to be written to one **SSE Subscription** or WebSocket connection. Its overflow policy decides what happens when a slow client falls behind.

**Broadcast**:
A producer that sends each event or message to many **SSE Subscriptions** or WebSocket connections, serializing it once and filling each subscriber's own **Send Buffer**. A slow subscriber cannot stall the others.

**Connection Context**:
The identity snapshot, shared state and resources owned by one WebSocket connection. The open, message and close handlers each run in a separate **Operation** and share the same **Connection Context**.

**Inbound Queue**:
The bounded queue of complete WebSocket messages that one connection has received but not yet admitted as **Operations**. When it is full, Onyx stops reading from the connection instead of dropping messages.

**Message Size Limit**:
The largest complete WebSocket message a connection accepts. A larger message closes the connection.

**Message Protocol**:
An optional typed envelope negotiated for a WebSocket connection. It adds correlation, per-message cancellation and typed replies and errors to raw messages.
_Avoid_: RPC envelope

**Stream Window**:
The items and bytes that one side of a multiplexed **Message Protocol** stream may still send in one direction before the receiver grants more credit. A stalled stream exhausts only its own **Stream Window**.
_Avoid_: buffer, quota

**Connection Window**:
The bytes of stream data that one side may still send across all streams on a multiplexed **Message Protocol** connection before the receiver grants more credit. It bounds the receiver's **Inbound Queue** without pausing reads.

**RPC Service**:
A versioned public namespace that groups related **RPC Methods**.

**RPC Method**:
A named remote operation with a declared input, output, set of public failures and streaming pattern. Each direction carries either one value or a stream of values.

**RPC Call**:
One logical invocation of an **RPC Method** by a client, including any retries.

**RPC Attempt**:
One effort to execute an **RPC Call** within its remaining deadline. Each execution on the server owns one **Operation** for its full lifetime, including streaming and cleanup.

**Call ID**:
The identifier shared by all attempts of one **RPC Call**.

**Attempt ID**:
The identifier of one **RPC Attempt**. It distinguishes replies to separate transmissions of the same **RPC Call**.

**Idempotency Key**:
The identifier a caller supplies so a service can recognize repeated requests for the same business effect. Its protection depends on the service’s deduplication guarantee.

**Idempotency Scope**:
The context within which an **Idempotency Key** is unique. It always includes the caller, so two callers using the same key never share an outcome.

**Request Fingerprint**:
A protocol-independent digest of the values a caller explicitly supplied to an **RPC Method**. Reusing an **Idempotency Key** with a different **Request Fingerprint** is an **Idempotency Conflict**.

**Idempotency Conflict**:
A rejected request that reuses an **Idempotency Key** within its **Idempotency Scope** for a different **Request Fingerprint**. Nothing runs and no stored outcome is revealed.

**Idempotency Record**:
The durable claim on an **Idempotency Key** and the outcome stored with it, committed in the same **Transaction** as the business changes it protects. Once its retention period ends, a repeated request is treated as new.
_Avoid_: idempotency cache

**Replayed Outcome**:
A stored outcome returned for a repeated request without running the **RPC Method** again. It is marked as replayed and still passes current authorization and field exposure rules.

**RPC Response Commitment**:
The point at which a transport makes response metadata or data irreversible. The server can no longer replace the response, even if the caller has received nothing.

**Protocol Definition**:
The portable, language-neutral description of an **RPC Service**'s methods and messages, such as a .proto file, that standard generators in other languages consume. It is either generated from Onyx contracts or imported as their source.
_Avoid_: proto schema, IDL

**Field Number**:
The stable, explicitly declared identifier of a contract field in a binary **Protocol Definition**. Once published, a number is never reused for a different field, and a removed field's number and name stay reserved.
_Avoid_: tag

**RPC Failure**:
A failure to complete an **RPC Call** according to its contract, distinct from a declared **Application Error**. The caller may be unable to tell whether a remote write took effect.

**Worker**:
The part of an **Application** that coordinates the execution of **Job Handlers**, **Message Handlers**, **Event Handlers** and **Scheduled Tasks** independently of HTTP.

**Isolation Pool**:
A group of reusable runtimes that a **Worker** assigns to selected handlers and **Scheduled Tasks**. Each runtime owns its own **Application** and runs one attempt at a time.

**Execution Permit**:
The share of a **Worker**’s execution capacity held by one admitted attempt until its **Operation** finishes cleanup. Delivery settlement can continue after the permit is released.

**Job**:
One queued unit of work for which **Workers** compete. All attempts to complete it share one job identity.

**Job Handler**:
A class registered by a **Module** to process a particular kind of **Job**. Each attempt is a separate **Operation**, even when it retries the same **Job**.

**Job Context**:
The information a **Job Handler** receives about one attempt, including the job’s identity, the attempt and its cancellation signal.

**Local Event**:
An immutable, typed notification raised within one running **Application** for zero or more **Local Event Handlers**. Delivery is immediate or follows a confirmed **Transaction** commit, with no persistence or replay.

**Local Event Publisher**:
A **Scoped** dependency through which the owning **Module** raises one kind of **Local Event**. Exposing the event lets other **Modules** subscribe, while publication remains with the owner.

**Local Event Handler**:
A class registered by a **Module** to receive a **Local Event** within the publisher’s **Operation**. A **Module** can subscribe to another **Module**’s **Local Event** only when its owner explicitly exposes it.

**Message**:
A notification routed to matching subscriptions. Each subscription has its own delivery outcome for the same **Message ID**.

**Message Handler**:
A class registered by a **Module** to process a **Message** for one subscription. Each handler invocation runs in a separate **Operation**.

**Event Stream**:
A collection of retained event records that independent consumers can read and replay from their own positions.

**Event Handler**:
A class registered by a **Module** to process a record from an **Event Stream**. Each processing attempt runs in a separate **Operation**.

**Publication Outcome**:
The result of enqueueing a **Job**, publishing a **Message** or appending to an **Event Stream**. It records destination acceptance, definite rejection or uncertainty about acceptance, independently of consumer success.

**Delivery Attempt**:
One attempt by a provider to deliver work to a consumer. It can end before a **Handler Attempt** begins.

**Handler Attempt**:
One invocation of a **Job Handler**, **Message Handler** or **Event Handler** in its own **Operation**.

**Consumer Group**:
A named set of consumers that share progress through an **Event Stream**. Other groups can read the same records independently.

**Checkpoint**:
The durable position from which a **Consumer Group** resumes reading one partition of an **Event Stream**.

**Dead Letter**:
A durable record of a delivery set aside for a particular consumer after permanent rejection or exhausted retries. It preserves the original payload, identity, source and failure history for inspection, redrive or discard.

**Redrive**:
An explicit attempt to process a **Dead Letter** again for the affected consumer, preserving the original logical identity.

**Scheduled Task**:
A class registered by a **Module** to perform work when a schedule makes it eligible. Each execution attempt is a separate **Operation**.

**Coordinated Schedule**:
A schedule whose replicas share responsibility for claiming **Schedule Occurrences** and enforcing overlap rules.

**Schedule Revision**:
A version of a schedule’s definition that preserves the schedule’s identity and history.

**Schedule Occurrence**:
One intended run of a **Scheduled Task** at a particular instant. All attempts for that run share the same **Occurrence ID**.

**Occurrence ID**:
The stable identifier of a **Schedule Occurrence**, determined by the schedule’s identity and intended execution instant.

**Schedule Context**:
The information a **Scheduled Task** receives about one attempt, including its **Occurrence ID**, **Schedule Revision**, attempt number, execution reason, scheduled and actual start times, and cancellation signal.

**Operation**:
One execution of work within an **Application**, such as handling an HTTP request or a WebSocket message, processing a job attempt or running a **Scheduled Task**.

**Operation ID**:
The identifier Onyx assigns to one **Operation**. A client-supplied request identifier never replaces it.
_Avoid_: Request ID (except as the HTTP name for the same value), correlation ID

**Operation Observer**:
A passive participant that an **Application** connects through an **Integration** to observe **Operations** across every transport. It cannot change inputs, outputs or control flow.

**Operation Report**:
The final, read-only account of one **Operation**, delivered to **Operation Observers** exactly once after cleanup. It records how the **Operation** ended, its execution, business and transport outcomes and any recovery and cleanup failures.

**Security Event**:
A structured account of a security decision or occurrence that the **Application** can use for monitoring and investigation. Delivery is best-effort.

**Audit Record**:
Durable, append-only evidence of an intent, attempt or outcome for which Onyx or the **Application** requires accountability. A record of intent alone leaves the outcome unknown.

**Audited Action**:
An action whose execution Onyx governs under a mandatory audit policy. The policy specifies which **Audit Records** must exist before execution or commit and which outcomes must be recorded afterward.

**Retention Hold**:
A suspension of deletion for selected **Audit Records** that remains in effect until an authorized actor releases it.

**Application Error**:
An expected business failure that a service returns as part of a **Result**. Its internal code identifies the failure within the **Application** independently of what a client may see.

**Result**:
The outcome of a service call that can produce an **Application Error**. It represents either success, with or without a value, or one of the declared business failures.

**Error Mapper**:
A participant that translates an **Application Error** into an HTTP response, an RPC outcome or a **Worker** decision for one attempt.

**Repository**:
An application-defined **Dependency Contract** for reading or writing domain data. Its implementation determines how the data is stored.

**Unit of Work**:
An optional scope in which the Onyx ORM shares **Tracked Objects** and detects changes to their mapped values. The application service retains control of the **Transaction**.

**Tracked Object**:
The instance shared by participating **Repositories** for one mapping and primary key in a **Unit of Work**.

**Stale Object**:
A **Tracked Object** whose mapped values may no longer reflect the database after a direct write. Staleness is independent of whether the object has pending changes.

**Detached Object**:
A formerly tracked instance whose changes are no longer included in its **Unit of Work**.

**Transaction**:
A unit of work explicitly bounded by an application service within an **Operation**. Participating changes to one transactional database commit or roll back together, even across **Modules**.

**Transaction Manager**:
A **Scoped** dependency through which application services control **Transactions** and **Repositories** automatically join the active **Transaction** for their database.

**Savepoint**:
A boundary within a **Transaction** to which database changes and any participating **Unit of Work** can roll back together while preserving earlier work.

**Rollback-only**:
The state of a **Transaction** that can no longer commit. When a participant requests rollback, the outermost owner must roll back even if it handles the original failure.

**Uncertain Commit**:
An outcome in which Onyx cannot determine whether the database committed a **Transaction**.

**Transactional Outbox**:
A durable record of messages awaiting publication, written in the same **Transaction** as the changes they describe.

**Message Contract**:
The family of payload formats identified by one stable name across versions of a **Job**, **Message** or event in an **Event Stream**.

**Contract Version**:
An immutable payload format within a **Message Contract**, identified by a positive integer.

**Contract Package**:
A generated, versioned package of an **Application**'s broker-published **Message Contracts**, with which other **Applications** produce or consume them under their own delivery guarantees.
_Avoid_: Broker client, SDK

**Upcaster**:
A mapping from an older **Contract Version** to a newer one of the same **Message Contract**. It preserves the original delivery’s payload, **Message ID** and ordering metadata.

**Message ID**:
The identity of one logical message across publication attempts and redeliveries. Each attempt has its own **Operation ID**.

**Transactional Inbox**:
A durable record of each **Message ID** a particular consumer has processed, committed in the same **Transaction** as that consumer’s database changes.

**Ordering Key**:
An application-selected value that groups messages requiring ordered publication to a destination, such as all events for one order.

**Publication Sequence Number**:
The position of a message in the publication order for one destination and **Ordering Key**. Retries and replay preserve that position.

**Publication Lease**:
A renewable, time-limited claim that gives one **Worker** the right to record the publication outcome of a **Transactional Outbox** entry.

**Dead-lettered Outbox Entry**:
A **Transactional Outbox** entry set aside after a permanent failure or exhausted retries. It remains available for inspection, replay or explicit discard.

**Distributed Lock**:
A coordination contract for work that can tolerate overlapping attempts if a previous holder continues after losing ownership.

**Fenced Lock**:
A coordination contract under which the protected resource rejects writes carrying a **Fencing Token** older than the highest one it has accepted for that key.

**Fencing Token**:
A value that strictly increases with each successful acquisition of a **Fenced Lock** for the same key.

**Lock Handle**:
A caller-owned claim from one successful acquisition of a **Distributed Lock** or **Fenced Lock**. Release or loss of ownership permanently invalidates it.

**Lifetime**:
The rule that determines when an instance of a **Binding**, **Endpoint**, **Local Event Handler**, **Job Handler**, **Message Handler**, **Event Handler** or **Scheduled Task** is shared or reused.

**Singleton**:
A **Lifetime** in which an **Application** shares one instance of a given **Binding**, **Endpoint**, **Local Event Handler**, **Job Handler**, **Message Handler**, **Event Handler** or **Scheduled Task** across **Operations**. Each isolated runtime has its own **Application** and its own instances.

**Scoped**:
A **Lifetime** in which each **Operation** has its own instance of a given **Binding**, **Endpoint**, **Local Event Handler**, **Job Handler**, **Message Handler**, **Event Handler** or **Scheduled Task**, shared within that **Operation**.

**Transient**:
A **Lifetime** in which each injection of a **Binding** supplies a fresh instance.

**Factory**:
A provider for a specific **Transient** **Binding** that creates a fresh instance with its dependencies each time a consumer asks for one.

**Core**:
The mandatory part of Onyx shared by every **Application**, including those that serve no HTTP traffic.

**First-party Package**:
An independently versioned, optional capability maintained by Onyx and available to an **Application** through the same **Extension Points** as third-party packages. Each package declares the **Core** versions it supports.

**Ecosystem Snapshot**:
An exact combination of Bun, **Core**, compiler, CLI and **First-party Package** versions that Onyx has tested together for a coordinated release.

**Package Role**:
What an Onyx package declares itself to be, which decides the package boundaries it must keep: **Core**, tooling (compiler, CLI, testing, generators, inspection), a transport (HTTP, SSE, WebSockets, RPC) or another capability.
_Avoid_: package type, package kind

**Onyx Package**:
Any package in an **Application**'s installed tree that depends on **Core**, whether a **First-party Package** or a third-party one, direct or transitive.
_Avoid_: plugin, Onyx module

**Core Range**:
The bounded range of **Core** versions an **Onyx Package** supports, such as `>=1.4.0 <2.0.0`. It is declared as the package's peer dependency on Core.
_Avoid_: Core requirement, engine range

**Prerelease Consent**:
An **Application**'s explicit acceptance of prereleases for named packages. Without it, no prerelease satisfies any range.
_Avoid_: prerelease opt-in flag, next channel

**Compatibility Evidence**:
A machine-readable record of one run that tested an exact combination together: an **Onyx Package** version, the **Core**, compiler and CLI versions, the Bun version and the versions of the Onyx Packages it declares, with the outcome and the source of the result.
_Avoid_: test matrix entry, compatibility claim

**Onyx Verification**:
**Compatibility Evidence** that Onyx's own release testing produced. Only the installed compiler carries it.
_Avoid_: official result, certified

**Author-reported Result**:
**Compatibility Evidence** that a package's own author produced, about that package alone. It is never presented as **Onyx Verification**.
_Avoid_: community result, third-party verification

**Compatibility Verdict**:
What `onyx check` concludes about one relationship of an **Onyx Package**, with **Core** or with an Onyx Package it declares: tested, untested (with the gap in the evidence disclosed) or conflict. Only a conflict fails.
_Avoid_: compatibility status, support level

**Upgrade Choice**:
A concrete, compatible way out of a rejected **Application**, computed from published releases: one dependency moved alone (individual), **Core**, compiler and CLI moved together (coordinated), or a dependency to replace or remove. It never adds a second Core or overrides a requirement.
_Avoid_: suggestion, fix-it, resolution

**Infrastructure Adapter**:
An implementation of a shared Onyx infrastructure contract for a specific provider. A **Module** can expose independently configured instances through distinct **Bindings**.

**Dialect**:
The Onyx ORM's support for one SQL database, covering its SQL, value conversions, error classes and supported server versions. Features outside the **Portable Query Surface** are available only to sessions typed with that Dialect.

**Portable Query Surface**:
The ORM features that every first-party **Dialect** provides with identical observable results, nulls, ordering, errors and **Transaction** behavior.

**Constraint Violation**:
A database rejection of a write that names the declared constraint it broke, such as a unique key, reference, required value or check. A **Repository** can translate it into an **Application Error**.

**Transaction Conflict**:
A retryable failure of a **Transaction** caused by competing work, such as a lock timeout, deadlock or serialization failure. The application service decides whether to retry.

**Schema Requirement**:
The database tables, columns, types, nullability and named constraints a **Module** needs from one database, and whether it reads, inserts into or updates each table. On a document database it lists collections and named indexes instead. A live schema is compatible when it satisfies every Schema Requirement bound to it, even if it contains more.
_Avoid_: Expected schema, schema snapshot

**Schema Check Report**:
The read-only account of whether a live database satisfies its **Schema Requirements**, listing each item as satisfied, incompatible or unverifiable together with the **Module** that requires it.

**Schema Drift**:
A difference between a live database and the state its applied migrations should produce. Onyx checks only the object kinds it covers and reports every other kind as not covered. Unlike a failed **Schema Requirement**, an extra table or index also counts as drift.
_Avoid_: Schema mismatch

**Shadow Database**:
A disposable database that never holds application data. Onyx replays migrations on it to find the state they should produce.
_Avoid_: Scratch database, temp database

**Migration Step**:
One statement of a non-transactional migration, applied and recorded on its own. An interrupted migration resumes only after the step whose expected state the live database matches exactly.

**Declared Schema**:
The complete database state that a **Module**'s ORM mappings describe, including indexes. Migrations are generated from the difference between it and the state applied history produces. Unlike a **Schema Requirement**, it describes an exact target, not a minimum.
_Avoid_: Schema snapshot, target schema

**Managed Object**:
A database object that a mapping declares or once declared. Only Managed Objects are changed or dropped by generated migrations; objects created by handwritten migrations are left alone.

**Migration Baseline**:
A recorded starting point that stands in for earlier migrations: either a squash of migrations every existing database has applied, or the adoption of a database whose live schema already matches it exactly.
_Avoid_: Snapshot, initial migration

**Migration Credential**:
The database credential used to apply migrations, kept separate from the credential an **Application** uses at runtime.

**Expand Migration**:
A migration whose result still satisfies the **Schema Requirements** of the build currently serving traffic.

**Contract Migration**:
A migration that would make the build currently serving traffic incompatible, so it may run only after that build is retired or with an explicit acknowledgement.

**Local Infrastructure**:
The services Onyx provisions for development or testing. Each worktree has independent development data, and each **Test Application** gets isolated data by default.

**Owned Resource**:
An infrastructure resource that the **Application** creates or explicitly adopts and is responsible for releasing.

**Borrowed Resource**:
An infrastructure resource supplied to an **Application** by an external owner who retains responsibility for releasing it.

**Required Resource**:
An infrastructure resource whose availability is necessary for the **Application** to be ready.

**Optional Resource**:
An infrastructure resource whose unavailability the **Application** explicitly handles while remaining ready.

**Shutdown Report**:
The final account of an **Application** shutdown, including resource cleanup outcomes, failures and unfinished work.

**Email Template**:
A reusable definition of an **Email Message**’s subject and bodies. The same template and supplied inputs produce the same content without consulting external services.

**Email Renderer**:
The component that turns an **Email Template** and its typed inputs into email content for preview or submission.

**Email Message**:
An immutable description of one email, including its sender, recipients, content, headers and attachments.

**Mailer**:
An independently configured sender that submits an **Email Message** through one provider.

**Submission Outcome**:
The result of asking a **Mailer** to submit an **Email Message**. It records acceptance with a **Submission Receipt**, definite rejection or an **Indeterminate Submission**.

**Submission Receipt**:
Confirmation that an email provider accepted responsibility for an **Email Message** for at least one recipient. It preserves any reported recipient rejections and does not establish delivery.
_Avoid_: Delivery receipt

**Indeterminate Submission**:
An attempt to submit an **Email Message** where the caller cannot tell whether the provider accepted it. Repeating the attempt may send a duplicate.

**Email Event**:
A provider report about an **Email Message**, such as a delivery, bounce or complaint. Reports may arrive more than once or out of order.

**Test Mailbox**:
An isolated record of email submissions and simulated provider behavior within one **Test Application**.

**Object Store**:
A single storage location exposed through one **Binding**. Each stored object has an **Object Key** within that location.

**Object Key**:
A case-sensitive name within an **Object Store**. Slashes separate segments and allow objects to be grouped by prefix.

**Object Validator**:
An opaque value an **Object Store** can match against the current state of an object. The same value may recur after an intervening write.

**Object Revision**:
An identifier for a particular write to an **Object Key**. Replacing the object creates a distinct revision even when the bytes are identical.

**Indeterminate Write**:
A change to an **Object Store** whose effect is unknown. The change may have taken effect even though the caller received no confirmation.

**Cache**:
An optional store of replaceable copies of values from an authoritative source. One **Cache** may span memory local to an **Application** instance and a store shared by several instances.

**Cache Loader**:
The class responsible for retrieving a value from its authoritative source when a **Cache** cannot supply it.

**Freshness Deadline**:
The instant a **Cache** entry becomes stale. Serving it from this point onward requires an explicit stale-serving policy.

**Retention Deadline**:
The instant from which a **Cache** entry can no longer be served under any policy. Moving the entry between layers cannot extend this deadline.

**Extension**:
A package capability that an **Application** explicitly registers with Onyx. An **Extension** can contribute **Modules** and expose **Extension Points** of its own.

**Extension Point**:
A public, typed contract with a version independent of the **Core** or package release that provides it. It specifies what an **Extension** may contribute and whether multiple contributions can coexist.

**Integration**:
A connection between **Extensions** that an **Application** explicitly declares through an **Extension Point**. Registering compatible **Extensions** alone leaves them unconnected.
