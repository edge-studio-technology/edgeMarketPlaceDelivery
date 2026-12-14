# Edge Studio Data Marketplace: delivery

The seller-side half of Edge Studio Data Marketplace V1. The marketplace itself (catalogue, payments, entitlements)
is the repository `edgeMarketPlace`; it never stores sellers' data. This repository delivers the data:

- **Publisher delivery service** (`src/publisher.ts`): runs on the seller's machine next to Edge Studio and serves
  files (with resume) and live streams to entitled buyers. Every request is checked with the marketplace.
- **Relay** (`src/relay.ts`): for sellers behind NAT or a firewall. The seller's machine connects out to the relay;
  the relay passes data through memory only and enforces the same entitlement check (Decision D-01).

## Where to start reading

1. `src/guard.ts`: the access check in front of every data route, and the three calls made to the marketplace.
2. `src/publisher.ts`: file and stream routes.
3. `src/stream.ts`: stream batches, their manifest and how a buyer verifies a batch. The protocol: Server-Sent Events
   of NDJSON records (each with `record_id`, `timestamp_utc`, `batch_id`); per batch a `manifest` event, then one `record`
   event per line, the last carrying the batch id; reconnect with `Last-Event-ID` replays up to 10 minutes as
   `replay-manifest`/`replay-record` events, and a `gap` event names batches no longer held.
4. `src/feed.ts`: a stream listing's readings, polled from Edge Studio every 10 seconds (one batch per poll; each
   record carries the reading, its attested hash and its Integritas proof). Configured with `"streams"` in
   `DELIVERY_CONFIG` (listing id to Edge Studio source id).
5. `src/relay.ts` and `src/agent.ts`: the relay and the seller-side agent that connects out to it.

## Run

```bash
npm install
npm test
```

The specification is OpenProject (project integritas-team, query 306). Test names start with the case ID they
prove (for example `TC-FR16-07`). Process rules are in the marketplace repository's `CLAUDE.md`.

Edge Studio installs the publisher itself (Edge Studio ADR 0046). To run it on its own, for development or without
Edge Studio, see
[`docs/PUBLISHER-COMPOSE.md`](docs/PUBLISHER-COMPOSE.md).

## License

This project is available under the [MIT License](LICENSE). Third-party dependencies retain their own licenses and notices.
