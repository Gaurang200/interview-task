# AI review: where the AI was wrong, and how it was caught

The brief asked for "one place the AI was wrong and how you caught it". This document records **two verified
defects** in AI-generated code (Claude Code), plus one smaller catch. Each is backed by artifacts you can inspect:
commit hashes, the session transcript, and a reproduction run on **11 Dec 2026** against the buggy commit and HEAD.

> **Provenance, stated plainly.** Both defects were found *inside AI-assisted sessions*: Defect 1 by the assistant's
> own analysis when the versioning prompt forced it to re-read its earlier retrieval code; Defect 2 by a mutation-testing
> pass the assistant ran on its own tests. In neither case is there a record of an independent human code review
> finding them first. The reproduction in Defect 1 was run when this document was written. If you (the author)
> independently spotted or reproduced either issue, add that to "How it was identified" — do not leave a human
> catch implied that did not happen.

---

## Defect 1 (primary): the retrieval code destroyed the previous document version before the new one was active

### Feature

LanceDB semantic retrieval with version handling — prompt 6.1 in `prompts.md`, commit `f25e8d7`. Requirements
included "retrieve only chunks from the currently active document version" and, later (prompt 3.2), "if processing
fails, preserve the previous working version" and "activate the new version only after successful processing".
The brief's user story: *"I often upload a newer version of a document. I can't have answers coming from the old one."*

### What the AI generated incorrectly

`VectorService.indexChunks` (commit `f25e8d7`, `backend/src/services/vector.service.ts`) ended every successful
index run with:

```ts
await deleteRows(table, `documentId = '${documentId}' AND documentVersion != ${Number(target.version)}`);
```

and its doc comment claimed: *"Rows of older versions are dropped only after the new version is fully written."*
A unit test asserted this as desired behaviour: `'indexing a new version replaces older versions and only the active
one is returned'`, ending in `assert.equal(await table.countRows('documentVersion = 1'), 0, 'stale version rows are
cleaned up')`.

### Why it was incorrect

"Fully written to LanceDB" is not the same as "activated". The system of record for the active version is MongoDB, and
activation happens *after* vectors are written (and, in the corrected design, only after the version is marked
`COMPLETED`). Deleting every other version's vectors inside `indexChunks` therefore opens a window — and a permanent
hole if anything after indexing fails (the status update, the activation write, the process crashing, the document
being deleted mid-processing) — in which MongoDB still says "version 1 is active" but version 1's vectors are gone.
Search for that document then returns nothing, which breaks "preserve the previous working version" and quietly turns
a failed upload into data loss for a document that previously worked. The existing failure test
(`'keeps the previous version searchable data intact when indexing a new version fails'`) only covered embedding
failure *during* indexing, so it passed and gave false confidence.

It was latent rather than user-visible at that commit: the single-record data model had no way to upload a second
version yet, so nothing could trigger it until the versioning feature was built.

### How it was identified

When prompt 3.2 (versioning) was run, the assistant's first step was to analyse the existing code against the new
requirements. Its recorded findings (session transcript `6d79c676…`, summarised in the continuation summary) listed:
*"`indexChunks` deleted older versions' vectors before activation"* alongside other single-record-model problems
(pages unique on `(documentId, pageNumber)`, failure cleanup deleting all versions' data, file-removal errors being
swallowed). The fix commit `58833cc` removes the line above and its diff comment says why: *"Other versions are never
touched here: the previously active version must stay searchable until the new one is activated."*

### How the issue was reproduced

Reproduced on 11 Dec 2026, outside the working tree, by exporting the buggy commit with `git archive f25e8d7 backend`
to a scratch directory (symlinked `node_modules`) and running this test with the project's own helpers
(real temporary LanceDB, fake embedder; no MongoDB or network needed):

```ts
it('v1 must stay searchable while Mongo still says v1 is the active version', async () => {
  const ctx = setup({});
  const user = newId();
  const doc = ctx.documents.add(user, 'policy.pdf', 1);            // MongoDB: active version = 1
  const t = { documentId: doc.documentId, userId: user };
  await ctx.service.indexChunks({ ...t, version: 1 }, chunksOf(['refund window is thirty days']));
  assert.equal((await ctx.service.search(user, 'refund window')).length, 1);   // precondition holds

  // v2 is fully written but not (yet / ever) activated in MongoDB
  await ctx.service.indexChunks({ ...t, version: 2 }, chunksOf(['refund window is fourteen days']));

  const results = await ctx.service.search(user, 'refund window');  // MongoDB still says v1
  assert.equal(results.length, 1, `v1 vanished: got ${results.length} results`);
});
```

| Commit | Result |
|---|---|
| `f25e8d7` (buggy) | **fails** — `v1 vanished: got 0 results` (expected 1, actual 0) |
| `HEAD` (fixed) | **passes** |

HEAD's full backend suite at the same time: `npm test` → 136 tests, 136 pass, 0 fail, **0 skipped** (so the
MongoDB-backed integration tests actually ran), and `tsc -p tsconfig.json` clean. The scratch test is not committed;
the permanent regression coverage is in the repo:

- `vector.service.test.ts` — `deleteVersionsBelow removes only older versions; deleteVersion removes exactly one`
- `documentVersioning.integration.test.ts` — `uploading a newer version does not disturb the active one until it is
  processed AND activated`, `extraction failure on v2 leaves v1 active, searchable and untouched`, `an embedding outage
  AFTER pages and chunks were written rolls v2 back completely; v1 keeps working; retry succeeds`
- During the versioning work the assistant also mutation-checked the replacement guards (e.g. making failure cleanup
  wipe *all* versions, or purging "below" including newer versions) and recorded that each mutation made a named test
  fail (transcript, mutations M3/M6/M10).

### How it was corrected

Commit `58833cc`:

1. `indexChunks` no longer touches other versions; it only rolls back its own rows on failure.
2. Added `deleteVersion(documentId, v)` and `deleteVersionsBelow(documentId, keep)` (strict `<`, so a newer in-progress
   version is never touched).
3. Activation became a single atomic, monotonic conditional update of `Document.activeVersion`
   (`deletedAt: null` and `activeVersion` null or `< v`); only *after* it succeeds are older versions purged, and a
   `purgePending` flag lets a maintenance sweeper retry a failed purge.
4. The test that enshrined the bug was rewritten to assert the opposite (`'indexing a new version leaves the previous
   version intact (it must stay searchable until activation)'`: v1 is served and v2 is invisible while MongoDB still says
   v1, and only after the active version flips is v2 returned), and a new test covers `deleteVersionsBelow` /
   `deleteVersion`.

### What I learned

- A comment or a test that says "after the new version is fully written" is not evidence of correctness; ask *what
  system decides which version is live*, and make every destructive step depend on that, not on a local success.
- AI-written tests tend to encode the AI's own assumption (here the buggy behaviour was asserted as a feature).
  Review tests against the *requirements*, not just against the code.
- Lifecycle invariants ("the previous version survives any failure") need failure-injection tests at every step of the
  pipeline, not only inside the step that was just written.
- Re-reading earlier AI output when a later requirement arrives is cheap and caught a defect no test was going to.

### Remaining limits

Superseded versions' *derived data* (pages, chunks, vectors) is purged after activation, but their files and metadata
rows are retained; there is no rollback endpoint. Failure ordering across MongoDB and LanceDB relies on idempotent
retries and a sweeper rather than transactions, because the development MongoDB is a standalone instance.

---

## Defect 2: AI-written isolation tests passed even with the isolation guard deleted

### Feature

Per-user data isolation in semantic search — prompt 6.1, requirement 4 ("This is critical … Every search must be
restricted to the authenticated userId … Apply metadata filters inside the vector query").

### What the AI generated incorrectly

The first version of the test suite (63 passing tests across the whole backend at that point) covered the scenarios
listed in the prompt's testing section (cross-user access, old versions, deleted documents, the 5-result cap) and looked
thorough, but it did not pin down the security mechanism the prompt called critical.

### Why it was incorrect

The service has defence in depth: an in-query prefilter (`userId`, `documentVersion`, `documentId IN …`) *and* a
post-validation of every returned row against MongoDB. Because post-validation silently drops bad rows, a test could
pass while the prefilter was missing. That matters: without the in-query filter, the top-5 is computed over *all
users' vectors* first, then filtered, so other users' closer chunks can crowd out the caller's results (the caller
gets fewer or zero answers — a correctness and information-leak-adjacent defect, and a performance cliff).
Separately, the default LanceDB metric is L2, and nothing in the tests would have noticed the cosine setting being lost.

### How it was identified

Mutation testing, run by the assistant against its own tests (transcript `6d79c676…`, 10 Dec): temporarily break one
guard, run `npm test`, restore. Recorded results from the first run:

| Mutation applied to `vector.service.ts` | Tests |
|---|---|
| Drop the `userId` prefilter | `# pass 63, # fail 0` — **survived** |
| Drop `documentVersion` prefilter *and* the post-validation | 1 failure (caught) |
| Drop post-validation only | `# pass 63, # fail 0` — **survived** |

After adding "starvation" tests, a second run still showed *drop `userId` prefilter (post-validation on)* and *drop the
`documentId IN` filter* **surviving** (`# pass 65, # fail 0`), plus *use L2 instead of cosine* surviving after a third
round (`M5 … # fail 0`). Each survivor pointed at a missing test.

### How it was reproduced

Via the mutation runs above: the first run is the reproduction (guard removed, suite green). It was not re-run when
writing this document; the evidence is the recorded transcript output and the tests that now exist at HEAD.

### How it was corrected

Tests added so each guard has its own failing case (all in `backend/src/services/vector.service.test.ts`), e.g.
*"filters INSIDE the vector query: other users' closer chunks cannot crowd out the caller's results"*,
*"the userId prefilter holds on its own: a faulty lookup naming another user's document cannot crowd out results"*
(simulates a broken MongoDB lookup so post-validation cannot mask the missing filter),
*"filters by active document ids INSIDE the query…"*, and *"uses cosine distance: orthogonal vectors score distance 1 /
score 0 (L2 would report 2)"*. The recorded re-runs after the fixes: M1 (userId), M2 (version), M3 (documentId IN),
M4 (5-result cap) and M5 (L2 metric) each fail a named test; final suite green.

### What I learned

- A green suite is only as good as the mutations it kills. For security properties, delete the guard and watch a
  test fail before trusting it.
- When two layers protect the same property, each layer needs a test where the *other* layer is broken or absent.
- Ask the AI for failure-mode tests (starvation, faulty upstream lookup), not just scenario tests from the prompt's bullet list.

---

## Smaller catch: config parsing that silently enabled a setting

While wiring `CHAT_MIN_SCORE` (empty in `.env.example`), the assistant noticed *before* wiring it that
`z.coerce.number()` turns an empty string into `0`, which would have silently enabled a relevance floor; it replaced the
parsing with a `z.preprocess` that treats empty as "unset". A later check confirmed `LLM_MODEL=`, `LLM_REASONING_EFFORT=`
and `CHAT_MIN_SCORE=` all load as defaults/undefined and that an invalid `LLM_REASONING_EFFORT` is rejected (transcript
output: `minScore: undefined`). This was an AI self-correction before any bug shipped, so it is listed for completeness,
not as a headline example.

---

## Honest limits of this review

- Nothing here was verified against a **live** Gemini endpoint (embeddings or chat); both were tested through fakes
  and local mock servers. That is itself a risk: a real provider could reject `dimensions` or JSON mode.
- The frontend has no automated tests; its AI-written code was checked by type-check/lint and manual runs only, and no
  defect in it is claimed here.
- `backend/README.md` has fallen behind the code in two places (it says embeddings default to OpenAI and that no
  endpoints list past conversations; the code now defaults to Gemini and exposes `GET /api/chat/conversations`).
  This is documentation drift to fix, noted rather than hidden.

## Template for adding your own independent finding

Use this if you, rather than the assistant, caught something (for example while demoing the app). Fill only what is true.

```
### Defect N: <title>
- Feature being implemented:
- What the AI generated incorrectly (file + commit):
- Why it was incorrect:
- How I identified it (what I saw / which review step):
- How I reproduced it (exact steps, test, or command; output):
- How I corrected it (commit):
- What I learned:
```
