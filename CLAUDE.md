Read docs/HANDOVER.md first.

This repository is the delivery half of Edge Studio Data Marketplace V1 (publisher delivery service and relay).
The rules for the whole build are in the marketplace repository: `../marketplace/CLAUDE.md` (SDD + TDD, OpenProject
is the specification, test names carry the case ID, ticket status principle, push after every commit, plain-words
comments everywhere, code review at each stage). They apply here unchanged.

- OpenProject client and spec copies live in the marketplace repository (`scripts/op.mjs`, `spec/`).
- Cases built here: FR-16 (#1346), FR-17 (#1347), X-01 (#1350), TC-FR13-28 (#1340), TC-FR18-05 (#1343).
- The service never decides access: it asks the marketplace for every request and fails closed.
- The relay keeps payload in memory only: no disk, no cache, no body logs.
