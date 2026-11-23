# Handover – edgeMarketPlaceDelivery (2026-11-23, tag handover-2026-11)

This repository is the delivery half of Edge Studio Data Marketplace V1: the publisher delivery service (runs on the
seller's machine next to Edge Studio) and the relay (for sellers behind NAT). Development continues with Rasmus
Wersäll (devmus).

**The handover document for the whole build is in the marketplace repository: `docs/HANDOVER.md` in
edgeMarketPlace** (same tag, `handover-2026-11`). It covers setup, architecture, configuration, the status of every
case, open items and next steps for all three repositories.

Here only:
- Setup: `npm ci`, then `npm test` (vitest; 59 tests at the handover). CI: `.github/workflows/ci.yml` on every push and pull request.
- Configuration: `.env.example` (every variable, with its purpose).
- Cases built here: FR-16 (#1346), FR-17 (#1347), X-01 (#1350), TC-FR13-28 (#1340), TC-FR18-05 (#1343). Their
  results are posted from the marketplace repository with `scripts/op-results.mjs`, which runs this repository's
  tests next door (`../marketplace-delivery`).
- Agent rules: `CLAUDE.md` (this repository) and the marketplace repository's `CLAUDE.md`.
