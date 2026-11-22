# Graph Report - marketplace-delivery  (2026-11-22)

## Corpus Check
- 23 files · ~20,127 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 169 nodes · 299 edges · 12 communities
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `408a744b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- publisher-main.ts
- publisher.ts
- package.json
- devDependencies
- compilerOptions
- tsconfig.build.json
- publisher.test.ts
- review.test.ts
- relay.ts
- Edge Studio Data Marketplace: delivery

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 12 edges
2. `serve()` - 12 edges
3. `Marketplace` - 10 edges
4. `memorySource()` - 10 edges
5. `until()` - 9 edges
6. `createRelay()` - 8 edges
7. `StreamSource` - 8 edges
8. `setup()` - 8 edges
9. `compilerOptions` - 8 edges
10. `scripts` - 6 edges

## Surprising Connections (you probably didn't know these)
- `PublisherDeps` --references--> `Marketplace`  [EXTRACTED]
  marketplace-delivery/src/publisher.ts → marketplace-delivery/src/guard.ts
- `RelayDeps` --references--> `Marketplace`  [EXTRACTED]
  marketplace-delivery/src/relay.ts → marketplace-delivery/src/guard.ts
- `createRelay()` --calls--> `credentialOf()`  [EXTRACTED]
  marketplace-delivery/src/relay.ts → marketplace-delivery/src/guard.ts
- `createRelay()` --calls--> `recheckInterval()`  [EXTRACTED]
  marketplace-delivery/src/relay.ts → marketplace-delivery/src/guard.ts
- `createPublisher()` --calls--> `deliveryGuard()`  [EXTRACTED]
  marketplace-delivery/src/publisher.ts → marketplace-delivery/src/guard.ts

## Import Cycles
- None detected.

## Communities (12 total, 0 thin omitted)

### Community 0 - "publisher-main.ts"
Cohesion: 0.13
Nodes (21): Reading, startFeed(), wireStreams(), fileProblem(), app, config, marketplaceUrl, need() (+13 more)

### Community 1 - "publisher.ts"
Cohesion: 0.19
Nodes (12): recheckInterval(), createPublisher(), PublisherDeps, batchBytes(), batchText(), fingerprintOf(), Manifest, manifestOf() (+4 more)

### Community 2 - "package.json"
Cohesion: 0.12
Nodes (15): express, @noble/hashes, dependencies, express, @noble/hashes, name, private, scripts (+7 more)

### Community 3 - "devDependencies"
Cohesion: 0.15
Nodes (13): devDependencies, supertest, @types/express, @types/node, @types/supertest, typescript, vitest, supertest (+5 more)

### Community 4 - "compilerOptions"
Cohesion: 0.15
Nodes (12): node, test, compilerOptions, module, moduleResolution, noEmit, skipLibCheck, strict (+4 more)

### Community 5 - "tsconfig.build.json"
Cohesion: 0.22
Nodes (8): ./tsconfig.json, compilerOptions, noEmit, outDir, rootDir, extends, include, src

### Community 6 - "publisher.test.ts"
Cohesion: 0.13
Nodes (13): MAX_FILE_BYTES, batchesOf(), cancelUnread(), fakeMarketplace(), responses, SseEvent, withIds(), BYTES (+5 more)

### Community 8 - "review.test.ts"
Cohesion: 0.11
Nodes (17): AgentJob, PASS_HEADERS, runAgent(), createRelay(), fetch(), readEvents(), until(), cleanup (+9 more)

### Community 9 - "relay.ts"
Cohesion: 0.13
Nodes (13): credentialOf(), deliveryGuard(), GuardedRequest, Marketplace, marketplaceClient(), Job, marketplaceUrl, port (+5 more)

### Community 10 - "Edge Studio Data Marketplace: delivery"
Cohesion: 0.50
Nodes (3): Edge Studio Data Marketplace: delivery, Run, Where to start reading

## Knowledge Gaps
- **64 isolated node(s):** `name`, `version`, `private`, `type`, `test` (+59 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `StreamSource` connect `publisher.ts` to `publisher-main.ts`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Why does `Marketplace` connect `relay.ts` to `publisher.ts`, `publisher.test.ts`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Why does `createPublisher()` connect `publisher.ts` to `publisher-main.ts`, `relay.ts`, `publisher.test.ts`, `review.test.ts`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **What connects `name`, `version`, `private` to the rest of the system?**
  _64 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `publisher-main.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.12615384615384614 - nodes in this community are weakly interconnected._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._
- **Should `publisher.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.13450292397660818 - nodes in this community are weakly interconnected._