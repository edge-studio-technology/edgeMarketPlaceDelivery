# Graph Report - marketplace-delivery  (2026-11-18)

## Corpus Check
- 21 files · ~16,316 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 150 nodes · 250 edges · 12 communities
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `65f7706f`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- publisher-main.ts
- relay.ts
- package.json
- devDependencies
- compilerOptions
- tsconfig.build.json
- relay-main.ts
- review.test.ts
- publisher.test.ts
- Edge Studio Data Marketplace: delivery

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 12 edges
2. `serve()` - 10 edges
3. `Marketplace` - 10 edges
4. `until()` - 8 edges
5. `setup()` - 8 edges
6. `createRelay()` - 8 edges
7. `compilerOptions` - 8 edges
8. `memorySource()` - 7 edges
9. `runAgent()` - 6 edges
10. `fakeMarketplace()` - 6 edges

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

### Community 0 - "publisher-main.ts"
Cohesion: 0.20
Nodes (8): fileProblem(), app, config, marketplaceUrl, port, relaySecret, PublishedFile, startReporting()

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

### Community 6 - "relay-main.ts"
Cohesion: 0.27
Nodes (6): marketplaceClient(), marketplaceUrl, port, publishers, server, fake()

### Community 8 - "review.test.ts"
Cohesion: 0.11
Nodes (26): AgentJob, PASS_HEADERS, runAgent(), createRelay(), Batch, memorySource(), fakeMarketplace(), fetch() (+18 more)

### Community 9 - "publisher.test.ts"
Cohesion: 0.15
Nodes (14): recheckInterval(), createPublisher(), MAX_FILE_BYTES, PublisherDeps, batchBytes(), fingerprintOf(), Manifest, manifestOf() (+6 more)

### Community 10 - "Edge Studio Data Marketplace: delivery"
Cohesion: 0.50
Nodes (3): Edge Studio Data Marketplace: delivery, Run, Where to start reading

## Knowledge Gaps
- **61 isolated node(s):** `marketplaceUrl`, `config`, `port`, `relaySecret`, `app` (+56 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Marketplace` connect `relay.ts` to `review.test.ts`, `publisher.test.ts`, `relay-main.ts`?**
  _High betweenness centrality (0.033) - this node is a cross-community bridge._
- **Why does `createPublisher()` connect `publisher.test.ts` to `publisher-main.ts`, `relay.ts`, `review.test.ts`?**
  _High betweenness centrality (0.027) - this node is a cross-community bridge._
- **What connects `marketplaceUrl`, `config`, `port` to the rest of the system?**
  _61 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._
- **Should `review.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.10634920634920635 - nodes in this community are weakly interconnected._
- **Should `publisher.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.14624505928853754 - nodes in this community are weakly interconnected._