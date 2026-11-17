# Graph Report - marketplace-delivery  (2026-11-17)

## Corpus Check
- 19 files · ~14,516 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 140 nodes · 229 edges · 10 communities (9 shown, 1 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `22707d45`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- publisher.test.ts
- publisher.ts
- package.json
- devDependencies
- compilerOptions
- tsconfig.build.json
- publisher-main.ts
- review.test.ts
- StreamSource

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 12 edges
2. `createRelay()` - 8 edges
3. `Marketplace` - 8 edges
4. `serve()` - 8 edges
5. `setup()` - 8 edges
6. `compilerOptions` - 8 edges
7. `memorySource()` - 7 edges
8. `until()` - 7 edges
9. `runAgent()` - 6 edges
10. `recheckInterval()` - 6 edges

## Surprising Connections (you probably didn't know these)
- `setup()` --calls--> `createPublisher()`  [EXTRACTED]
  test/relay.test.ts → src/publisher.ts
- `setup()` --calls--> `memorySource()`  [EXTRACTED]
  test/relay.test.ts → src/stream.ts
- `fake()` --calls--> `marketplaceClient()`  [EXTRACTED]
  test/marketplace.test.ts → src/marketplace.ts
- `publisher()` --calls--> `createPublisher()`  [EXTRACTED]
  test/publisher.test.ts → src/publisher.ts
- `seller()` --calls--> `createPublisher()`  [EXTRACTED]
  test/review.test.ts → src/publisher.ts

## Import Cycles
- None detected.

## Communities (10 total, 1 thin omitted)

### Community 0 - "publisher.test.ts"
Cohesion: 0.18
Nodes (14): createPublisher(), Batch, batchBytes(), fingerprintOf(), Manifest, manifestOf(), memorySource(), verifyBatch() (+6 more)

### Community 1 - "publisher.ts"
Cohesion: 0.20
Nodes (10): credentialOf(), deliveryGuard(), GuardedRequest, Marketplace, recheckInterval(), MAX_FILE_BYTES, PublisherDeps, Job (+2 more)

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

### Community 6 - "publisher-main.ts"
Cohesion: 0.13
Nodes (13): marketplaceClient(), fileProblem(), app, config, marketplaceUrl, port, relaySecret, PublishedFile (+5 more)

### Community 8 - "review.test.ts"
Cohesion: 0.12
Nodes (18): AgentJob, PASS_HEADERS, runAgent(), createRelay(), fakeMarketplace(), readEvents(), serve(), SseEvent (+10 more)

## Knowledge Gaps
- **60 isolated node(s):** `PublisherDeps`, `RelayDeps`, `Job`, `PASS_HEADERS`, `dir` (+55 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createPublisher()` connect `publisher.test.ts` to `review.test.ts`, `publisher.ts`, `publisher-main.ts`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Why does `Marketplace` connect `publisher.ts` to `review.test.ts`, `publisher-main.ts`?**
  _High betweenness centrality (0.029) - this node is a cross-community bridge._
- **Why does `StreamSource` connect `StreamSource` to `publisher.test.ts`, `publisher.ts`?**
  _High betweenness centrality (0.027) - this node is a cross-community bridge._
- **What connects `PublisherDeps`, `RelayDeps`, `Job` to the rest of the system?**
  _60 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._
- **Should `publisher-main.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1286549707602339 - nodes in this community are weakly interconnected._
- **Should `review.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.11724137931034483 - nodes in this community are weakly interconnected._