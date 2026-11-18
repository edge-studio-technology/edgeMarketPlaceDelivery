# Graph Report - marketplace-delivery  (2026-11-18)

## Corpus Check
- 19 files · ~15,097 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 144 nodes · 234 edges · 13 communities
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `facf802f`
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
- publisher.test.ts
- publisher.ts
- Edge Studio Data Marketplace: delivery
- review.test.ts

## God Nodes (most connected - your core abstractions)
1. `createPublisher()` - 12 edges
2. `Marketplace` - 10 edges
3. `setup()` - 8 edges
4. `createRelay()` - 8 edges
5. `serve()` - 8 edges
6. `compilerOptions` - 8 edges
7. `memorySource()` - 7 edges
8. `until()` - 7 edges
9. `scripts` - 6 edges
10. `runAgent()` - 6 edges

## Surprising Connections (you probably didn't know these)
- `setup()` --calls--> `runAgent()`  [EXTRACTED]
  test/relay.test.ts → src/agent.ts
- `setup()` --calls--> `createPublisher()`  [EXTRACTED]
  test/relay.test.ts → src/publisher.ts
- `setup()` --calls--> `createRelay()`  [EXTRACTED]
  test/relay.test.ts → src/relay.ts
- `relayFor()` --calls--> `runAgent()`  [EXTRACTED]
  test/review.test.ts → src/agent.ts
- `fake()` --calls--> `marketplaceClient()`  [EXTRACTED]
  test/marketplace.test.ts → src/marketplace.ts

## Import Cycles
- None detected.

## Communities (13 total, 0 thin omitted)

### Community 0 - "publisher-main.ts"
Cohesion: 0.17
Nodes (10): AgentJob, PASS_HEADERS, runAgent(), fileProblem(), app, config, marketplaceUrl, port (+2 more)

### Community 1 - "relay.ts"
Cohesion: 0.23
Nodes (9): credentialOf(), deliveryGuard(), GuardedRequest, Marketplace, recheckInterval(), createRelay(), Job, PASS_HEADERS (+1 more)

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

### Community 8 - "publisher.test.ts"
Cohesion: 0.14
Nodes (17): Batch, memorySource(), fakeMarketplace(), readEvents(), serve(), SseEvent, until(), BYTES (+9 more)

### Community 9 - "publisher.ts"
Cohesion: 0.24
Nodes (9): createPublisher(), MAX_FILE_BYTES, PublisherDeps, batchBytes(), fingerprintOf(), Manifest, manifestOf(), StreamSource (+1 more)

### Community 10 - "Edge Studio Data Marketplace: delivery"
Cohesion: 0.50
Nodes (3): Edge Studio Data Marketplace: delivery, Run, Where to start reading

### Community 12 - "review.test.ts"
Cohesion: 0.20
Nodes (5): BYTES, cleanup, dir, FILE, SECRET

## Knowledge Gaps
- **60 isolated node(s):** `dir`, `cleanup`, `name`, `version`, `private` (+55 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Marketplace` connect `relay.ts` to `publisher.test.ts`, `publisher.ts`, `relay-main.ts`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Why does `createPublisher()` connect `publisher.ts` to `publisher-main.ts`, `relay.ts`, `review.test.ts`, `publisher.test.ts`?**
  _High betweenness centrality (0.028) - this node is a cross-community bridge._
- **What connects `dir`, `cleanup`, `name` to the rest of the system?**
  _60 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.125 - nodes in this community are weakly interconnected._
- **Should `publisher.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.13846153846153847 - nodes in this community are weakly interconnected._