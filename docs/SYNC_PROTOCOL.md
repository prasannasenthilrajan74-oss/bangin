# Offline-First Synchronization Protocol

## 1. Guarantee & Architecture
The POS desktop application operates independently with zero internet connectivity for **7+ days**. All billing writes commit first to local SQLite (`WAL` + `synchronous=FULL`) inside a single `BEGIN IMMEDIATE` transaction along with an ordered `sync_events` outbox record.

```mermaid
sequenceDiagram
    participant POS_DB as POS SQLite (Outbox)
    participant Worker as Rust Sync Worker
    participant API as NestJS Sync API
    participant PG as PostgreSQL (Inbox)

    Note over POS_DB: Offline sale / payment / closing
    POS_DB->>POS_DB: BEGIN IMMEDIATE: domain rows + sync_events(PENDING)

    loop Every 10s or on commit/reconnect
        Worker->>POS_DB: Claim batch (max 50, PENDING -> IN_FLIGHT)
        Worker->>API: POST /sync/push (x-device-id, x-device-token)
        API->>PG: Check (device_id, idempotency_key)
        alt New event & valid financial invariants
            PG-->>API: Commit domain rows + ACCEPTED
        else Already processed earlier
            PG-->>API: DUPLICATE_IGNORED
        else Invalid checksum / invariant violation
            PG-->>API: Record sync_failures + REJECTED_PERMANENT
        end
        API-->>Worker: SyncPushResponse
        Worker->>POS_DB: Mark ACKNOWLEDGED or move to sync_failures
        Worker->>API: GET /sync/pull?sinceMenuVersion=N
        API-->>Worker: Menu snapshot (if newer), Users, Remote Commands
        Worker->>POS_DB: Atomic update (never touching invoices/payments)
        Worker->>API: POST /sync/ack (appliedMenuVersion, commandResults, telemetry)
    end
```

## 2. Idempotency & Ordering
- Every outbox event receives a monotonic `sequence_no` per terminal and a deterministic `idempotency_key` (e.g. `inv-{invoiceId}`, `refund-{refundId}`, `closing-{closingId}`).
- Payload integrity is checked via `payloadSha256 = sha256(canonicalJson(payload))`. Both Rust (`canonical_json`) and Node (`canonicalJson`) sort object keys lexicographically so checksums match identically across platforms.
- PostgreSQL enforces `UNIQUE (device_id, idempotency_key)` on `sync_events`. Re-sending batches after network drops or crashes yields `DUPLICATE_IGNORED` with zero duplicate invoices or double stock deductions.

## 3. Crash Recovery & Exponential Backoff
- On application launch after unexpected power loss or crash, `DbManager` resets any `sync_events` left in `IN_FLIGHT` back to `PENDING` and runs `PRAGMA quick_check`.
- Transient network/HTTP 5xx failures requeue events with exponential backoff (`5s -> 15s -> 45s -> 120s -> 300s -> 900s`).
- Poison/invalid payloads (`REJECTED_PERMANENT`) are isolated into `sync_failures` so subsequent valid bills continue synchronizing without stalling.

## 4. Price & Remote Command Acknowledgement Lifecycle
1. Admin updates a price (`POST /pricing/change`) -> `menu_versions` increments and `remote_commands` (`PRICE_SYNC`) is queued as `PENDING`.
2. Admin Portal displays **`PENDING_SHOP_SYNC`** while POS has not acknowledged that `menuVersion`.
3. POS pulls the update, updates local catalog tables inside SQLite (never mutating `invoices` or `invoice_items`), and sends `POST /sync/ack`.
4. Only after `/sync/ack` arrives does Admin Portal transition the change to **`ACKNOWLEDGED_ALL`**.
