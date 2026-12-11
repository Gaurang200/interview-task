# CLAUDE.md — ViralLens engineering rules for AI assistants

Read this before changing anything. Every rule below reflects how the code **actually works today**; where a rule
is an aspiration rather than current behaviour it is marked **(gap)**.

## 1. Project overview and architecture

ViralLens lets a user sign up, upload PDF/TXT documents and chat with them using retrieval-augmented generation
(RAG). Answers must be **grounded, cited, private to the owner, and based only on the latest version** of a document.

```
interview-task/
├── backend/    Express 5 + TypeScript API (MVC), MongoDB, embedded LanceDB
├── frontend/   Next.js (App Router) + Tailwind client
└── ai/         This documentation (CLAUDE.md, prompts.md, ai-review.md)
```

### Request flow

```
Browser ─► Next.js ─► axios (Bearer JWT) ─► Express /api
   routes ─► authenticate ─► validate (Zod) ─► controller (thin) ─► service ─► MongoDB / LanceDB / LLM
```

### Ingestion pipeline (`POST /api/documents/upload` → background processing)

1. `upload`: Multer writes a UUID-named file to private storage; a `Document` (logical) + `DocumentVersion`
   (status `UPLOADED`) are created.
2. `extractionService` claims the version atomically (`UPLOADED|FAILED → PROCESSING`), extracts per-page text
   (`pdf.service.ts` / `text.service.ts`), stores `DocumentPage` rows. Scanned, encrypted and corrupt PDFs fail with
   explicit codes (`SCANNED_PDF`, `ENCRYPTED_PDF`, `CORRUPT_PDF`) instead of indexing empty text.
3. `chunk.service.ts` + `chunking.service.ts` split pages into ~800-token chunks with ~150-token overlap, sentence
   aware, keeping `pageNumber`/`pageEnd`; chunks are stored in MongoDB (`Chunk`).
4. `vector.service.ts` embeds chunks in batches and writes vectors to LanceDB.
5. Only then is the version marked `COMPLETED` and **activated** (`Document.activeVersion`), after which older
   versions' derived data is purged. A failure anywhere leaves the previously active version untouched.

### Query pipeline (`POST /api/chat/ask`)

`conversation ownership check → embed question → LanceDB prefiltered cosine search (top 5) → [no chunks ⇒ fixed
"cannot find" reply, no LLM call] → build prompt → LLM (JSON output) → verify every quote against retrieved text →
[no verified citation ⇒ fixed "cannot find" reply] → persist question/answer → respond`.

### Composition root

`backend/src/services/container.ts` is the **only** module that reads config and wires services together
(embedder, LanceDB store, vector service, LLM client, chat service, document/extraction/maintenance services).
Services are factories (`createXService(deps)`) so tests can inject fakes.

## 2. Technology stack

| Layer | Technology |
|---|---|
| Backend runtime | Node.js (README: ≥ 22; `package.json` engines currently says ≥ 18), Express 5, TypeScript (strict) |
| Validation / config | Zod 4 (request schemas and `config/env.ts`) |
| Metadata DB | MongoDB via Mongoose 9 (standalone instance assumed — **no multi-document transactions**) |
| Vector DB | LanceDB (`@lancedb/lancedb` 0.42.x, embedded, `apache-arrow`) |
| Auth | `bcryptjs` + `jsonwebtoken` (HS256 access token) |
| Uploads / parsing | Multer 2 (disk storage), `pdf-parse` 2 (text + ruled tables) |
| Security middleware | Helmet, CORS allow-list, `express-rate-limit` |
| Embeddings | Any OpenAI-compatible `/embeddings` endpoint; default Gemini `gemini-embedding-001`, 1536 dimensions |
| Chat LLM | Any OpenAI-compatible `/chat/completions` endpoint; default Gemini `gemini-2.5-flash`, JSON mode |
| Tests | `node:test` run through `tsx` |
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS 4, axios, React Hook Form + Zod, lucide-react |

Commands (run from `backend/`): `npm run dev`, `npm run typecheck`, `npm test`, `npm run build`.
From `frontend/`: `npm run dev`, `npm run typecheck`, `npm run lint`, `npm run build`.

## 3. MVC coding standards (backend)

| Folder | Responsibility | Must not |
|---|---|---|
| `routes/` | Wire path → middleware chain → controller | contain logic |
| `middleware/` | `authenticate`, `validate`, rate limiters, upload, error handler | contain business rules |
| `validators/` | Zod schemas for `body`/`query`/`params` | be skipped for any input |
| `controllers/` | Parse validated input, call **one** service, shape the `{ success, data }` response | touch models, LanceDB or the LLM directly |
| `services/` | All business logic, orchestration, external calls | read `process.env` (use injected deps or `config/env`) |
| `models/` | Mongoose schemas, indexes, JSON serialisation (hide internals such as `storedName`) | hold business logic |
| `config/` | `env.ts` (validated once), `database.ts`, `lancedb.ts` | be imported for side effects by tests |
| `utils/` | `AppError`, `asyncHandler`, `jwt`, `storage`, `logger`, … | depend on services |

Rules:

- Controllers are wrapped in `asyncHandler`; errors are thrown as `AppError(message, status, details?)` (optional
  `code` for machine-readable errors) and rendered only by `middleware/errorHandler.ts`.
- Response envelope: success `{ success: true, data, message? }`; failure
  `{ success: false, error: { message, code?, details? } }`. Never leak stack traces for expected (`AppError`) errors.
- Express 5: `req.query` is read-only. `validate()` stores parsed query values in `res.locals.query`.
- New service ⇒ factory function with injected dependencies, registered in `container.ts`; no hidden singletons.
- Keep files focused; prefer extending an existing service over creating parallel logic for the same concern.

## 4. TypeScript conventions

- Strict mode is non-negotiable. `tsconfig.json` also enables `noUncheckedIndexedAccess`, `noUnusedLocals`,
  `noUnusedParameters`, `noImplicitReturns`. `npm run typecheck` must be clean (it includes test files).
- No `any`. Use `unknown` + narrowing; `as unknown as T` is acceptable only at a library boundary with a comment.
- Derive types from schemas where possible (`z.infer`); model interfaces live next to the model; shared API shapes in
  `types/`. Frontend mirrors API shapes in `frontend/src/types/index.ts` — update both sides together.
- Handle `undefined` from indexed access explicitly instead of using `!` (non-null assertions are tolerated in tests only).
- `tsconfig.build.json` excludes `*.test.ts` and `*.test-helpers.ts`; do not import test helpers from production code.
- Frontend: all env access goes through `src/config/env.ts`; all HTTP goes through `lib/api-client.ts` and
  `services/*.service.ts`; components never call axios directly. Use `'use client'` only where state or effects are needed.

## 5. MongoDB and LanceDB integration rules

### Source of truth

MongoDB owns **all metadata, chunk text, ownership, status and the active version**. LanceDB holds **only** vectors
plus the denormalised columns needed to filter and cite (`id, chunkId, documentId, userId, documentVersion,
chunkIndex, pageNumber, pageEnd, content, vector`). Never store vectors in MongoDB. Never use MongoDB text search as a
fallback for failed semantic search.

### Data model (versioning)

- `Document` — the logical document: `userId, originalName, activeVersion (number|null), latestVersion (monotonic
  counter), purgePending, deletedAt (tombstone)`.
- `DocumentVersion` — one row per uploaded file: `version, storedName (unique), status, extraction metadata`.
- `DocumentPage` (unique on `documentId + version + pageNumber`) and `Chunk` carry the version they were built from.
- `Chunk` has a pre-query guard: **every `Chunk` query must filter on a single `userId`** or it throws.
  Aggregations bypass that guard; any aggregate must start with a `userId` `$match`.

### Consistency rules (no transactions available)

1. Activation is one atomic conditional update of `Document.activeVersion`, guarded by `deletedAt: null` and
   monotonic (`activeVersion` null or `< v`). A late-finishing old version can never roll the document back.
2. `indexChunks` must **never delete other versions**. Older data is purged only after activation, with
   `deleteVersionsBelow` / `purgeBelow` (strictly `<`, so newer in-progress versions are untouched). *(This rule exists
   because of a real defect — see `ai-review.md`.)*
3. Delete = tombstone first (document is inaccessible immediately), then purge vectors → chunks → pages → files →
   metadata rows. Each step is idempotent and returns success/failure; metadata rows are removed last so a failed
   purge stays retriable. `maintenanceService` (timer in `server.ts`) retries pending purges, removes orphan files/rows
   and marks stale `PROCESSING` versions `FAILED`.
4. On processing failure, remove only **that version's** pages/chunks/vectors and mark it `FAILED`.

### LanceDB specifics (verified against the installed SDK)

- Default metric is **L2**; always call `.distanceType('cosine')` and build any index with cosine. Always use
  `refineFactor` so ANN-approximate distances are re-ranked exactly.
- API fields: `distance` = raw cosine distance, `score = 1 − distance`. Scores are a ranking signal, not probabilities.
- Filters are applied **inside** the query (prefilter): `userId`, `documentVersion`, `documentId IN (...)`. Build
  predicates with the `Expr` builder (`col().eq(lit())`). The only string predicates are deletes that interpolate ids
  validated as 24-hex ObjectIds (`assertObjectId`).
- Include `_distance` in `select()` or the SDK warns.
- Vector size is fixed when the table is created; it must equal `EMBEDDING_DIMENSIONS`. A mismatch fails loudly
  (`VECTOR_DIMENSION_MISMATCH` / `EMBEDDING_DIMENSION_MISMATCH`). Changing embedding model ⇒ new table + re-process.
- Scalar indexes on `userId`/`documentId` after first write; IVF_PQ only above `LANCEDB_VECTOR_INDEX_MIN_ROWS`.

## 6. RAG implementation guidelines

- **Ingestion**: `COMPLETED` implies chunks and vectors exist. Embed in batches; write vectors only for chunks that
  embedded successfully; on any failure roll back that version's rows. Ids are deterministic
  (`documentId:version:chunkIndex`) so re-processing is idempotent.
- **Chunking**: ~800 tokens, ~150 overlap, sentence-aware, never crossing user boundaries; keep page range for citations.
- **Retrieval**: top `SEARCH_TOP_K = 5`; MongoDB decides which documents are searchable (owned, not deleted, has an
  active version); every returned row is re-validated against MongoDB (owner, document, version). Optional
  `CHAT_MIN_SCORE` drops weak matches — leave it unset until real scores for the model have been inspected.
- **No evidence, no LLM call**: empty retrieval returns the fixed reply
  `I cannot find the answer in the uploaded documents.`
- **Prompting**: system rules plus document text and question in the **user** message inside per-request random tags
  (`<source_<12 hex>>`); everything inside is declared untrusted data. Document names are sanitised. Prompts and tag
  names are never stored, logged or returned; answers that echo them are discarded.
- **Grounding is enforced in code, not trusted**: the model returns JSON `{found, answer, citations:[{source, quote}]}`;
  each quote must occur in the retrieved text it is attributed to (letters/digits comparison); invented or
  misattributed quotes are dropped; **zero verified citations ⇒ fixed refusal**. Page numbers come from stored page
  texts, never from the model.
- Known limit (documented, accepted): code verifies quotes are real, not that the answer is *entailed* by them.
  Follow-up questions are retrieved with the current question only (no query rewriting).
- LLM calls live in `services/chat.service.ts`; keep the `LlmClient` interface so providers are swappable.

## 7. Authentication and data isolation requirements

- `POST /api/auth/register|login`, `GET /api/auth/me`. Passwords hashed with bcrypt (`BCRYPT_SALT_ROUNDS` 10–15,
  default 12); login performs a dummy hash comparison for unknown emails; password hashes are never serialised.
- JWT is HS256 with `JWT_SECRET` ≥ 32 chars, verified with an explicit algorithm allow-list. `authenticate` loads the
  user and sets `req.user`.
- **`userId` is only ever taken from `req.user`** — never from body, query or params. Validators reject unknown keys
  on search/chat bodies.
- Every document/conversation query includes the owner. Other users' resources return **404**, not 403, so existence
  is not leaked. `ensureDocumentAccessible` runs **before** Multer on version uploads so strangers write no bytes.
- Isolation is layered and each layer has its own test: MongoDB decides access → in-query LanceDB prefilter →
  post-validation of returned rows → `Chunk` model guard. When touching retrieval, keep all layers.
- Frontend: token is stored in `localStorage` (`lib/token.ts`) and attached by an axios interceptor; a 401 clears the
  session via `UNAUTHORIZED_EVENT`; dashboard routes are wrapped by `RequireAuth`. **(gap)** `localStorage` is readable
  by any XSS; an httpOnly cookie would be stronger and is a known trade-off.

## 8. Testing standards

- Runner: `npm test` (`tsx --test "src/**/*.test.ts"`), co-located `*.test.ts`; helpers in `*.test-helpers.ts`.
- **Hermetic unit tests** use fakes (fake embedder, in-memory stores) and a real temp-directory LanceDB. No network.
- **Integration tests** (`*.integration.test.ts`) use a real MongoDB (`MONGODB_TEST_URI`, default local), a random
  database name dropped afterwards, temp upload/LanceDB dirs, and `test-support/integrationEnv.ts` as the **first import**.
  They skip automatically when MongoDB is unreachable — so "all green" with skips is not proof; check the skipped count.
- Any change touching isolation, versioning, deletion or grounding needs a test that **fails when the guard is
  removed**. Verify by mutation: temporarily remove the guard, confirm a test fails, restore. Tests that still pass
  after the guard is deleted prove nothing (this happened — see `ai-review.md`).
- Test the failure path as well as the happy path (embedder failure mid-batch, vector store down, file deletion failure).
- Before finishing any change: `npm run typecheck && npm test && npm run build` (backend), `npm run typecheck && npm run lint`
  (frontend). Report exact results. **(gap)** The frontend has no automated tests, and nothing has been run against a
  live Gemini endpoint (embedding and chat are only tested against fakes/mocks).

## 9. Security rules

- Secrets only in `.env` / `.env.local` (gitignored). Never print, commit or paste real keys. Keep `.env.example`
  current with every new variable and no real values. `JWT_SECRET` must be generated, not left as the placeholder.
- Uploads: allow-list `.pdf`/`.txt` with matching MIME, 20 MB limit (`MAX_UPLOAD_MB`), one file per request, UUID
  storage names generated server-side, storage directory outside any public path, physical paths/`storedName` never
  returned. The file extension of the stored name comes from the allow-list.
- Uploaded documents are **hostile input** (the brief says documents are written by other people): treat their text as
  data in prompts, sanitise names, cap pages (`MAX_PDF_PAGES`) and time (`EXTRACTION_TIMEOUT_MS`).
- Rate limits on global, auth, search and chat routes; Helmet and a CORS allow-list (`CORS_ORIGINS`) always on;
  JSON bodies capped at 1 MB.
- Do not interpolate user input into LanceDB or MongoDB filters. Validate ids; use `Expr` builders.
- Delete must really delete: files, chunks, pages, vectors and metadata. Never weaken a purge step to make a test pass.
- Do not log document content, prompts, tokens or passwords.
- Production caveats **(gaps)**: processing runs in the API process (no job queue); LanceDB is local disk unless
  `LANCEDB_URI` points to object storage; superseded versions' files/metadata are retained (only derived data is purged).

## 10. Making code changes safely

1. **Inspect first.** Read the existing code, `README.md` and `git log` for the area. Do not assume a service
   described in a prompt exists — check (this repo had no embedding service when the retrieval prompt said it did).
2. **Verify library behaviour against the installed version** (LanceDB metrics/filters, pdf-parse, Express 5) instead of
   recalling it; the installed majors here are newer than most training data. The frontend's `AGENTS.md` says the same
   for Next.js: read `node_modules/next/dist/docs/` before using APIs.
3. **Plan briefly, then change the smallest surface.** Keep MVC boundaries; don't refactor unrelated code.
4. **Preserve invariants** (sections 5–7): ownership checks, active-version-only retrieval, tombstone-before-purge,
   `indexChunks` never touches other versions, no vectors in MongoDB.
5. **Write the failing test first** for isolation/lifecycle bugs; then mutation-check it.
6. **Run** typecheck, tests, build; for UI changes also run the app and exercise the flow. If something could not be
   run (live LLM, browser), say so rather than implying it passed.
7. **Update docs with the code**: `.env.example`, `backend/README.md`, and these `ai/` files when behaviour changes.
8. **Never** commit `.env*` files, `storage/`, `dist/`, or real documents; don't rewrite history; commit only when asked.
9. If a requirement conflicts with a rule here, stop and surface the conflict instead of silently picking a side.
