# Graph Report - marketplace-delivery  (2026-11-18)

## Corpus Check
- 19 files · ~14,972 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 146 nodes · 236 edges · 12 communities
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c0af16b1`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- publisher.test.ts
- relay.ts
- package.json
- devDependencies
- compilerOptions
- tsconfig.build.json
- publisher-main.ts
- review.test.ts
- publisher.ts
- Edge Studio Data Marketplace: delivery

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 12 edges
2. `Marketplace` - 10 edges
3. `createRelay()` - 8 edges
4. `serve()` - 8 edges
5. `setup()` - 8 edges
6. `compilerOptions` - 8 edges
7. `memorySource()` - 7 edges
8. `until()` - 7 edges
9. `scripts` - 6 edges
10. `runAgent()` - 6 edges

## Surprising Connections (you probably didn't know these)
- `fake()` --calls--> `marketplaceClient()`  [EXTRACTED]
  test/marketplace.test.ts → src/marketplace.ts
- `publisher()` --calls--> `createPublisher()`  [EXTRACTED]
  test/publisher.test.ts → src/publisher.ts
- `setup()` --calls--> `createPublisher()`  [EXTRACTED]
  test/relay.test.ts → src/publisher.ts
- `seller()` --calls--> `createPublisher()`  [EXTRACTED]
  test/review.test.ts → src/publisher.ts
- `setup()` --calls--> `runAgent()`  [EXTRACTED]
  test/relay.test.ts → src/agent.ts

## Import Cycles
- None detected.

## Communities (12 total, 0 thin omitted)

### Community 0 - "publisher.test.ts"
Cohesion: 0.18
Nodes (8): MAX_FILE_BYTES, readEvents(), SseEvent, until(), BYTES, dir, FILE, servers

### Community 1 - "relay.ts"
Cohesion: 0.24
Nodes (7): credentialOf(), deliveryGuard(), GuardedRequest, Marketplace, Job, PASS_HEADERS, RelayDeps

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
Cohesion: 0.11
Nodes (19): AgentJob, PASS_HEADERS, runAgent(), createRelay(), Batch, memorySource(), fakeMarketplace(), serve() (+11 more)

### Community 9 - "publisher.ts"
Cohesion: 0.25
Nodes (9): recheckInterval(), createPublisher(), PublisherDeps, batchBytes(), fingerprintOf(), Manifest, manifestOf(), StreamSource (+1 more)

### Community 10 - "Edge Studio Data Marketplace: delivery"
Cohesion: 0.50
Nodes (3): Edge Studio Data Marketplace: delivery, Run, Where to start reading

## Knowledge Gaps
- **60 isolated node(s):** `name`, `version`, `private`, `type`, `test` (+55 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Marketplace` connect `relay.ts` to `publisher.test.ts`, `publisher.ts`, `publisher-main.ts`?**
  _High betweenness centrality (0.033) - this node is a cross-community bridge._
- **Why does `createPublisher()` connect `publisher.ts` to `publisher.test.ts`, `relay.ts`, `publisher-main.ts`, `review.test.ts`?**
  _High betweenness centrality (0.028) - this node is a cross-community bridge._
- **What connects `name`, `version`, `private` to the rest of the system?**
  _60 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._
- **Should `publisher-main.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1286549707602339 - nodes in this community are weakly interconnected._
- **Should `review.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1103448275862069 - nodes in this community are weakly interconnected._