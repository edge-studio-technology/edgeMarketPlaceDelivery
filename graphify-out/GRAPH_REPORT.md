# Graph Report - marketplace-delivery  (2026-11-17)

## Corpus Check
- 18 files · ~8,756 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 124 nodes · 188 edges · 9 communities
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `e94469e1`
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
- relay.test.ts

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 10 edges
2. `setup()` - 8 edges
3. `Marketplace` - 8 edges
4. `compilerOptions` - 8 edges
5. `scripts` - 6 edges
6. `createRelay()` - 5 edges
7. `fakeMarketplace()` - 5 edges
8. `serve()` - 5 edges
9. `until()` - 5 edges
10. `deliveryGuard()` - 5 edges

## Surprising Connections (you probably didn't know these)
- `publisher()` --calls--> `createPublisher()`  [EXTRACTED]
  test/publisher.test.ts → src/publisher.ts
- `setup()` --calls--> `createPublisher()`  [EXTRACTED]
  test/relay.test.ts → src/publisher.ts
- `setup()` --calls--> `createRelay()`  [EXTRACTED]
  test/relay.test.ts → src/relay.ts
- `fake()` --calls--> `marketplaceClient()`  [EXTRACTED]
  test/marketplace.test.ts → src/marketplace.ts
- `setup()` --calls--> `runAgent()`  [EXTRACTED]
  test/relay.test.ts → src/agent.ts

## Import Cycles
- None detected.

## Communities (9 total, 0 thin omitted)

### Community 0 - "publisher.test.ts"
Cohesion: 0.15
Nodes (10): MAX_FILE_BYTES, Batch, fingerprintOf(), Manifest, StreamSource, verifyBatch(), BYTES, dir (+2 more)

### Community 1 - "publisher.ts"
Cohesion: 0.18
Nodes (13): credentialOf(), deliveryGuard(), GuardedRequest, Marketplace, createPublisher(), fileProblem(), PublisherDeps, createRelay() (+5 more)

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
Cohesion: 0.16
Nodes (10): marketplaceClient(), app, config, marketplaceUrl, port, PublishedFile, marketplaceUrl, port (+2 more)

### Community 8 - "relay.test.ts"
Cohesion: 0.17
Nodes (13): AgentJob, PASS_HEADERS, runAgent(), memorySource(), fakeMarketplace(), readEvents(), serve(), SseEvent (+5 more)

## Knowledge Gaps
- **53 isolated node(s):** `AgentJob`, `PASS_HEADERS`, `marketplaceUrl`, `config`, `port` (+48 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Marketplace` connect `publisher.ts` to `relay.test.ts`, `publisher-main.ts`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Why does `devDependencies` connect `devDependencies` to `package.json`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Why does `createPublisher()` connect `publisher.ts` to `publisher.test.ts`, `relay.test.ts`, `publisher-main.ts`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **What connects `AgentJob`, `PASS_HEADERS`, `marketplaceUrl` to the rest of the system?**
  _53 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `publisher.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.14705882352941177 - nodes in this community are weakly interconnected._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._