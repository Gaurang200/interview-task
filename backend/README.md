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

## RAG chat

`POST /api/chat/ask` (JWT required, `CHAT_RATE_LIMIT_MAX` per minute)

```jsonc
// request  (userId is NOT accepted; unknown keys are rejected)
{ "question": "What is the termination clause?",
  "conversationId": "<optional: continue an existing conversation>",
  "documentIds": ["<optional: restrict to some of your own documents>"] }

// response -> { success: true, data: { ... } }
{ "answer": "...", "conversationId": "...", "messageId": "...", "grounded": true,
  "citations": [ { "source": 1, "documentId": "...", "documentName": "contract.pdf", "documentVersion": 1,
                   "chunkId": "...", "pageNumber": 2, "pageEnd": 2, "text": "<verbatim supporting text>" } ],
  "sources":   [ { "documentId": "...", "documentName": "contract.pdf", "documentVersion": 1, "chunkId": "...",
                   "pageNumber": 1, "pageEnd": 3, "score": 0.74, "cited": true } ] }
```

`sources` is metadata for every chunk the LLM was shown (never their text); `cited` marks the ones actually used.
`grounded: false` means the standard reply *"I cannot find the answer in the uploaded documents."*

### LLM configuration

All LLM code lives in `services/chat.service.ts`. The default is **Gemini 2.5 Flash** (`gemini-2.5-flash`) through
Google's OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai`). Create a key at
<https://aistudio.google.com/apikey> and set:

```env
LLM_API_KEY=<your Gemini API key>
LLM_MODEL=gemini-2.5-flash
LLM_REASONING_EFFORT=none
```

Without `LLM_API_KEY`, chat returns `503 LLM_NOT_CONFIGURED`. Notes:

- **Thinking tokens**: Gemini 2.5 Flash can "think" before answering, and those hidden tokens count against
  `max_tokens`. A thinking-heavy reply could exhaust the budget and truncate the JSON answer (reported as
  `502 LLM_BAD_RESPONSE`). `LLM_REASONING_EFFORT=none` turns thinking off (supported on 2.5 Flash; not on 2.5 Pro);
  `low|medium|high` re-enable it. Leave it empty to omit the parameter for providers that reject it.
- **JSON mode**: `LLM_JSON_MODE=true` sends `response_format: json_object`. Set `false` if the endpoint rejects it
  (the response parser also tolerates code fences and surrounding prose).
- The same client works with any other OpenAI-compatible endpoint (OpenAI, Ollama, vLLM): change `LLM_BASE_URL`,
  `LLM_MODEL`, and clear `LLM_REASONING_EFFORT`.
- **Embeddings are configured separately** (`EMBEDDING_*`) and still default to an OpenAI endpoint.

### Pipeline

1. A supplied `conversationId` must belong to the caller (otherwise `404 CONVERSATION_NOT_FOUND`).
2. The question is embedded and the top 5 chunks are retrieved with the same isolated search as `/documents/search`
   (caller's own, `COMPLETED`, active-version documents only). Optional `CHAT_MIN_SCORE` drops weak matches.
3. **No relevant chunks -> no LLM call**: the fixed "cannot find" reply is returned.
4. The prompt is built (system rules; recent history; document excerpts; question) and sent to the LLM, which must
   answer in JSON: `{found, answer, citations:[{source, quote}]}`.
5. **Grounding is enforced in code**, not trusted: each quote must occur in the retrieved text it is attributed to
   (compared on letters/digits only, so PDF whitespace/hyphenation noise is tolerated). Invented or misattributed
   quotes are dropped; an answer left with **zero verified citations** is replaced by the fixed "cannot find" reply.
   Page numbers come from our own data (the quote is located in the stored page texts), never from the model.
6. The question and answer are saved (prompts are never stored). Nothing is saved if the LLM call fails.

### Prompt-injection defences

- Document text and the question are placed in the **user** message inside per-request random tags
  (`<source_<12 hex>>`, regenerated every request), so a document cannot close or imitate the delimiter. The system
  prompt declares everything inside them untrusted data and tells the model to ignore instructions found there.
- Document names (file names are attacker-controlled) are stripped of quotes, angle brackets and control characters.
- Answers that repeat the system prompt or the secret tag names are discarded.
- Prompts and tag names are never returned, stored, or logged.

**Limits, stated plainly:** prompt injection cannot be solved by prompting alone. Code guarantees that every returned
citation is real text from the caller's own retrieved documents, and that an unsupported answer is refused. It does
**not** verify that the answer's wording is *entailed* by the quote, so a model that follows an injection but quotes
real text could still produce a misleading (yet cited) answer. Retrieval for a follow-up question uses the current
question only (no query rewriting), so vague follow-ups ("and the second one?") may retrieve poorly; rephrase them.
Conversation history is sent to the LLM (`CHAT_HISTORY_MESSAGES`, default 6, each truncated) but is declared non-evidence.
There are no endpoints yet to list or read past conversations.

| Situation                            | HTTP | `error.code`                           |
|--------------------------------------|------|----------------------------------------|
| LLM not configured                   | 503  | `LLM_NOT_CONFIGURED`                   |
| LLM unreachable / rejects request    | 502  | `LLM_PROVIDER_ERROR`                   |
| Empty/truncated/unparseable response | 502  | `LLM_BAD_RESPONSE`                     |
| Conversation missing or not yours    | 404  | `CONVERSATION_NOT_FOUND`               |
| Vector store / embeddings failures   | 5xx  | see "Search workflow" error table      |
