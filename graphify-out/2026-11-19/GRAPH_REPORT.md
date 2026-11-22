# Graph Report - marketplace-delivery  (2026-11-19)

## Corpus Check
- 23 files · ~19,965 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 166 nodes · 292 edges · 13 communities
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `5b98207d`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- publisher-main.ts
- stream.ts
- package.json
- devDependencies
- compilerOptions
- tsconfig.build.json
- publisher.test.ts
- review.test.ts
- publisher.ts
- Edge Studio Data Marketplace: delivery
- serve

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 12 edges
2. `serve()` - 12 edges
3. `memorySource()` - 10 edges
4. `until()` - 9 edges
5. `createRelay()` - 8 edges
6. `setup()` - 8 edges
7. `Marketplace` - 8 edges
8. `compilerOptions` - 8 edges
9. `StreamSource` - 7 edges
10. `Batch` - 6 edges

## Surprising Connections (you probably didn't know these)
- `publisher()` --calls--> `createPublisher()`  [EXTRACTED]
  test/publisher.test.ts → src/publisher.ts
- `setup()` --calls--> `createPublisher()`  [EXTRACTED]
  test/relay.test.ts → src/publisher.ts
- `seller()` --calls--> `createPublisher()`  [EXTRACTED]
  test/review.test.ts → src/publisher.ts
- `publisher()` --calls--> `memorySource()`  [EXTRACTED]
  test/publisher.test.ts → src/stream.ts
- `setup()` --calls--> `memorySource()`  [EXTRACTED]
  test/relay.test.ts → src/stream.ts

## Import Cycles
- None detected.

## Communities (13 total, 0 thin omitted)

### Community 0 - "publisher-main.ts"
Cohesion: 0.13
Nodes (15): marketplaceClient(), fileProblem(), app, config, marketplaceUrl, need(), port, relaySecret (+7 more)

### Community 1 - "stream.ts"
Cohesion: 0.16
Nodes (15): Reading, startFeed(), wireStreams(), Batch, batchBytes(), batchText(), fingerprintOf(), Manifest (+7 more)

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
Cohesion: 0.14
Nodes (13): MAX_FILE_BYTES, batchesOf(), cancelUnread(), fakeMarketplace(), responses, SseEvent, withIds(), BYTES (+5 more)

### Community 8 - "review.test.ts"
Cohesion: 0.12
Nodes (17): AgentJob, PASS_HEADERS, runAgent(), createRelay(), fetch(), readEvents(), until(), cleanup (+9 more)

### Community 9 - "publisher.ts"
Cohesion: 0.22
Nodes (10): credentialOf(), deliveryGuard(), GuardedRequest, Marketplace, recheckInterval(), createPublisher(), PublisherDeps, Job (+2 more)

### Community 10 - "Edge Studio Data Marketplace: delivery"
Cohesion: 0.50
Nodes (3): Edge Studio Data Marketplace: delivery, Run, Where to start reading

### Community 12 - "serve"
Cohesion: 0.38
Nodes (5): startReporting(), fakeEdgeStudio(), serve(), fakeEdgeStudio(), seller()

## Knowledge Gaps
- **66 isolated node(s):** `Reading`, `marketplaceUrl`, `config`, `port`, `relaySecret` (+61 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `StreamSource` connect `stream.ts` to `publisher.ts`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Why does `Marketplace` connect `publisher.ts` to `publisher-main.ts`, `publisher.test.ts`?**
  _High betweenness centrality (0.026) - this node is a cross-community bridge._
- **Why does `createPublisher()` connect `publisher.ts` to `publisher-main.ts`, `stream.ts`, `publisher.test.ts`, `review.test.ts`, `serve`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **What connects `Reading`, `marketplaceUrl`, `config` to the rest of the system?**
  _66 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `publisher-main.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.12631578947368421 - nodes in this community are weakly interconnected._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._
- **Should `publisher.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1437908496732026 - nodes in this community are weakly interconnected._