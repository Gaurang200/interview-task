# ViralLens Backend

Express + TypeScript + MongoDB (metadata) + LanceDB (vectors). Features so far: JWT auth, secure document
upload, PDF/TXT text extraction, sentence-aware chunking, and per-user semantic search.

```bash
npm install
cp .env.example .env      # then edit (see "Configuration")
npm run dev               # tsx watch
npm run build && npm start
npm test                  # unit tests (hermetic: no MongoDB, no network)
npm run typecheck
```

Requires Node >= 22 and a running MongoDB.

## Semantic retrieval with LanceDB

### Installation and local setup

LanceDB is **embedded**: there is no server to run. `@lancedb/lancedb` (official SDK, tested with 0.42.1) ships
prebuilt native binaries and `apache-arrow` is a declared dependency.

```bash
npm install @lancedb/lancedb apache-arrow     # already in package.json
```

Local setup is only configuration: data lives in the directory `LANCEDB_URI` (default `storage/lancedb`, gitignored,
created on first use). You also need an embedding endpoint:

```env
LANCEDB_URI=storage/lancedb
LANCEDB_TABLE=chunk_vectors
EMBEDDING_BASE_URL=https://api.openai.com/v1   # any OpenAI-compatible /embeddings API
EMBEDDING_API_KEY=sk-...
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_DIMENSIONS=1536                      # MUST equal the model's output size
```

`EMBEDDING_API_KEY` is optional at boot (the server starts without it) but without it documents cannot be
processed and search returns `503 EMBEDDING_NOT_CONFIGURED`. For a local/offline model, point `EMBEDDING_BASE_URL`
at Ollama/vLLM/etc. and set `EMBEDDING_DIMENSIONS` to that model's size.

> `embedding.service.ts` did not exist in the repo when this feature was built, so it was created behind an
> `Embedder` interface (`embedTexts`, `embedQuery`, `model`, `dimensions`). To use a different provider, implement
> that interface and pass it in `services/retrieval.ts`; nothing else changes.

### Vector table schema

Table `chunk_vectors` (Arrow schema in `config/lancedb.ts`). MongoDB remains the source of truth for all
metadata and chunk text; **vectors are never stored in MongoDB**.

| Column            | Type                      | Notes                                                        |
|-------------------|---------------------------|--------------------------------------------------------------|
| `id`              | Utf8                      | `documentId:documentVersion:chunkIndex` (deterministic)      |
| `chunkId`         | Utf8                      | MongoDB `Chunk._id`                                          |
| `documentId`      | Utf8                      | MongoDB `Document._id`                                       |
| `userId`          | Utf8                      | Owner, taken from the MongoDB document, never from input     |
| `documentVersion` | Int32                     | Version the vector was built from                            |
| `chunkIndex`      | Int32                     |                                                              |
| `pageNumber`      | Int32                     | First page of the chunk (citation)                           |
| `pageEnd`         | Int32                     | Last page (extra column; equals `pageNumber` for 1-page chunks) |
| `content`         | Utf8                      | Chunk text                                                   |
| `vector`          | FixedSizeList<Float32>[N] | `N = EMBEDDING_DIMENSIONS`, fixed when the table is created  |

On every open, the table's vector size is compared with `EMBEDDING_DIMENSIONS`; a mismatch fails loudly
(`VECTOR_DIMENSION_MISMATCH`) instead of corrupting data. Every embedding returned by the provider is also checked
(`EMBEDDING_DIMENSION_MISMATCH`).

### Scores: what the numbers mean

Verified against the installed SDK, not assumed:

- LanceDB's **default metric is L2** (squared Euclidean), whose range is `[0, ∞)`. The code always sets
  `distanceType('cosine')` explicitly, and any vector index is built with `distanceType: 'cosine'` (the metric must
  match the index).
- Cosine **distance** = `1 - cosine similarity`, range `[0, 2]` (0 identical, 1 unrelated, 2 opposite).
- API fields: `distance` is the raw LanceDB `_distance`; `score = 1 - distance` is cosine similarity, range
  `[-1, 1]` (typically 0..1 for text embeddings). It is a relative ranking signal, **not** a probability or percentage.
- With an ANN (IVF_PQ) index, unrefined distances are *approximate* (observed 0.435 vs true 0.559). Searches always
  pass `refineFactor(5)`, which re-ranks with exact vectors, so scores stay accurate once an index exists.

### Indexing strategy

- **Scalar BTREE indexes** on `userId` and `documentId` are created after the first write (they speed up the
  prefilter that every query uses).
- **Vector index (IVF_PQ, cosine)** is created only once the table has `LANCEDB_VECTOR_INDEX_MIN_ROWS` rows
  (default 65,536, LanceDB's recommended floor for its default 256 partitions; hard minimum 256, the PQ training requirement). Below that, exact brute-force search over the
  *prefiltered* rows is fast and has perfect recall, so no ANN index is built. Index maintenance is best-effort:
  a failure is logged and search still works (just slower).
- New rows added after an index exists are searched too (LanceDB merges unindexed rows); run
  `table.optimize()` periodically (compaction + index update) in production.
- Ingestion is part of document processing: **`COMPLETED` implies chunks and vectors exist**. Order:
  extract text -> chunk (MongoDB) -> embed in batches -> write vectors -> mark `COMPLETED`.
  - *Idempotent*: rows for the same `(documentId, version)` are deleted before writing, and ids are deterministic.
  - *Partial failure*: if any batch fails to embed or write, every row written for that version is removed and the
    document is marked `FAILED` (`INDEXING_FAILED`); retry with `POST /documents/:id/extract`.
  - *Versions*: rows of older versions are removed only after the new version is fully written.
  - Vectors exist only for chunks whose embeddings were generated successfully.

### Search workflow

`POST /api/documents/search` (JWT required, rate limited by `SEARCH_RATE_LIMIT_MAX`/min)

```jsonc
// request  (userId is NOT accepted; unknown keys are rejected)
{ "query": "What is the termination clause?", "documentIds": ["<optional, narrows to your own documents>"] }

// response
{ "success": true, "data": { "results": [ {
  "chunkId": "...", "documentId": "...", "documentName": "contract.pdf",
  "content": "...", "pageNumber": 5, "pageEnd": 6, "documentVersion": 2,
  "score": 0.92, "distance": 0.08 } ] } }
```

1. `userId` comes from the JWT (`req.user`), never from the body.
2. MongoDB returns the user's searchable documents: owned, `status = COMPLETED`, with their **current** `version`.
   None -> `results: []` (no embedding call, no vector query).
3. The query is embedded (`embedding.service.ts`); its dimension is validated.
4. LanceDB prefiltered cosine search, `limit 5`: `userId = U AND documentVersion = v AND documentId IN (...)`,
   grouped by version and split into chunks of 500 ids; partial results are merged and the best 5 returned.
5. Each row is re-validated against the MongoDB result (owner, document, version) before being returned.

At most **5** results are returned. Empty results are `200` with `results: []`.
Errors never fall back to MongoDB text search:

| Situation                              | HTTP | `error.code`                  |
|----------------------------------------|------|-------------------------------|
| LanceDB unreachable / failing          | 503  | `VECTOR_STORE_UNAVAILABLE`    |
| Documents exist but table not built    | 503  | `VECTOR_TABLE_MISSING`        |
| Table vector size != configured size   | 500  | `VECTOR_DIMENSION_MISMATCH`   |
| Provider returns wrong vector size     | 500  | `EMBEDDING_DIMENSION_MISMATCH`|
| No API key configured                  | 503  | `EMBEDDING_NOT_CONFIGURED`    |
| Provider down / rejects request        | 502  | `EMBEDDING_PROVIDER_ERROR`    |

### Data isolation strategy

Defence in depth, each layer independently tested (mutation-checked: removing any one layer fails a test):

1. **Authority is MongoDB**: ownership, status and active version are decided there, per request.
2. **In-query prefilter** on `userId`, `documentVersion` and `documentId`. (LanceDB prefilters by default, so the
   top-5 is computed *within* the user's data; other users' or stale rows cannot crowd out results.)
3. **Post-validation** of every returned row against MongoDB data; violations are dropped and logged.
4. **Injection-safe filters**: queries use the `Expr` builder (`col().eq(lit(...))`), which was verified to treat
   hostile values as literals. The only string predicates (deletes) interpolate ids validated as 24-hex ObjectIds.
5. Deleted documents disappear from MongoDB first, so they are invisible to search even if vector cleanup fails.
   Stale/orphaned vectors are harmless and can be purged any time.
6. The chunk model in MongoDB refuses any query not scoped to exactly one `userId`.

### Production considerations

- **Storage**: LanceDB is embedded in the API process. Local disk works for a single instance; for multiple
  instances or durability use object storage (`LANCEDB_URI=s3://bucket/prefix`, also `gs://`, `az://`) or a
  shared persistent volume. Back up the directory/bucket like any database.
- **Consistency**: MongoDB and LanceDB are separate stores with no shared transaction. The design tolerates this:
  `COMPLETED` is set only after vectors are written, and search always consults MongoDB.
- **Changing the embedding model/dimension**: vectors from different models are not comparable. Point
  `LANCEDB_TABLE` at a new table (or drop the old one), set the new `EMBEDDING_*` values, and re-process documents
  (`POST /documents/:id/extract` needs the document to be `UPLOADED`/`FAILED`; there is no bulk re-index command yet).
- **Cost/abuse**: every search is a paid embedding call; keep `SEARCH_RATE_LIMIT_MAX` low and consider caching.
- **Scaling**: processing runs in the API process (no job queue). Move extraction + embedding to a worker for
  heavy use. Run `optimize()` on a schedule; revisit index parameters past ~1M vectors.
- **Observability**: failures are logged with `LanceDB`/`Embedding` prefixes; `extraction.vectorCount` and
  `extraction.embeddingModel` are stored per document to spot documents indexed with an old model.
- Search never silently degrades to keyword search.
