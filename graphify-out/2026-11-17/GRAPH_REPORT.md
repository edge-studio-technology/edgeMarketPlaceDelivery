# Graph Report - marketplace-delivery  (2026-11-17)

## Corpus Check
- 19 files · ~12,747 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 140 nodes · 232 edges · 9 communities
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c372a53a`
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

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 12 edges
2. `Marketplace` - 10 edges
3. `createRelay()` - 8 edges
4. `serve()` - 8 edges
5. `setup()` - 8 edges
6. `compilerOptions` - 8 edges
7. `memorySource()` - 7 edges
8. `until()` - 7 edges
9. `runAgent()` - 6 edges
10. `recheckInterval()` - 6 edges

## Surprising Connections (you probably didn't know these)
- `publisher()` --calls--> `createPublisher()`  [EXTRACTED]
  test/publisher.test.ts → src/publisher.ts
- `setup()` --calls--> `createPublisher()`  [EXTRACTED]
  test/relay.test.ts → src/publisher.ts
- `seller()` --calls--> `createPublisher()`  [EXTRACTED]
  test/review.test.ts → src/publisher.ts
- `fake()` --calls--> `marketplaceClient()`  [EXTRACTED]
  test/marketplace.test.ts → src/marketplace.ts
- `setup()` --calls--> `runAgent()`  [EXTRACTED]
  test/relay.test.ts → src/agent.ts

## Import Cycles
- None detected.

## Communities (9 total, 0 thin omitted)

### Community 0 - "publisher.test.ts"
Cohesion: 0.21
Nodes (8): Batch, fingerprintOf(), Manifest, verifyBatch(), BYTES, dir, FILE, servers

### Community 1 - "publisher.ts"
Cohesion: 0.15
Nodes (14): credentialOf(), deliveryGuard(), GuardedRequest, Marketplace, recheckInterval(), createPublisher(), MAX_FILE_BYTES, PublisherDeps (+6 more)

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
Cohesion: 0.11
Nodes (14): AgentJob, PASS_HEADERS, marketplaceClient(), fileProblem(), app, config, marketplaceUrl, port (+6 more)

### Community 8 - "review.test.ts"
Cohesion: 0.12
Nodes (19): runAgent(), createRelay(), memorySource(), fakeMarketplace(), readEvents(), serve(), SseEvent, until() (+11 more)

## Knowledge Gaps
- **57 isolated node(s):** `AgentJob`, `PASS_HEADERS`, `marketplaceUrl`, `config`, `port` (+52 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Marketplace` connect `publisher.ts` to `review.test.ts`, `publisher-main.ts`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Why does `createPublisher()` connect `publisher.ts` to `publisher.test.ts`, `review.test.ts`, `publisher-main.ts`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Why does `StreamSource` connect `publisher.ts` to `publisher.test.ts`?**
  _High betweenness centrality (0.027) - this node is a cross-community bridge._
- **What connects `AgentJob`, `PASS_HEADERS`, `marketplaceUrl` to the rest of the system?**
  _57 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._
- **Should `publisher-main.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.11428571428571428 - nodes in this community are weakly interconnected._
- **Should `review.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.12043010752688173 - nodes in this community are weakly interconnected._