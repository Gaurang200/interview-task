import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { SEARCH_TOP_K } from '../types/vector.types';
import { VectorError } from '../utils/vectorErrors';
import { DIM, chunksOf, fakeEmbedder, newId, setup } from './vector.test-helpers';

const cleanups: Array<() => void> = [];
const make = (opts: Parameters<typeof setup>[0] = {}) => {
  const ctx = setup(opts);
  cleanups.push(ctx.cleanup);
  return ctx;
};
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

const rejectsWithCode = (p: Promise<unknown>, code: string) =>
  assert.rejects(p, (err: unknown) => err instanceof VectorError && err.code === code);

async function index(ctx: ReturnType<typeof make>, userId: string, name: string, texts: string[], version = 1) {
  const doc = ctx.documents.add(userId, name, version);
  await ctx.service.indexChunks({ documentId: doc.documentId, userId, version }, chunksOf(texts));
  return doc;
}

describe('semantic retrieval', () => {
  it('returns the most relevant chunk first with citation fields and scores', async () => {
    const ctx = make();
    const user = newId();
    const doc = await index(ctx, user, 'contract.pdf', [
      'Either party may end this agreement under the termination clause with thirty days notice',
      'Payment is due within fifteen days of the invoice date',
      'Confidential information must not be disclosed to third parties',
    ]);

    const results = await ctx.service.search(user, 'What is the termination clause?');

    assert.ok(results.length > 0);
    const top = results[0]!;
    assert.match(top.content, /termination clause/);
    assert.equal(top.documentId, doc.documentId);
    assert.equal(top.documentName, 'contract.pdf');
    assert.equal(top.documentVersion, 1);
    assert.equal(top.pageNumber, 1);
    assert.match(top.chunkId, /^[a-f0-9]{24}$/);
    // score is cosine similarity = 1 - cosine distance, and both are exposed honestly
    assert.ok(Math.abs(top.score - (1 - top.distance)) < 1e-9);
    assert.ok(top.distance >= 0 && top.distance <= 2);
    // results are ordered best-first
    for (let i = 1; i < results.length; i++) assert.ok((results[i - 1]!.score) >= results[i]!.score);
  });

  it('gives an identical text a score of ~1 (distance ~0)', async () => {
    const ctx = make();
    const user = newId();
    await index(ctx, user, 'a.txt', ['the quick brown fox jumps over the lazy dog']);
    const [r] = await ctx.service.search(user, 'the quick brown fox jumps over the lazy dog');
    assert.ok(r!.score > 0.999, `score was ${r!.score}`);
    assert.ok(r!.distance < 0.001);
  });

  it('uses cosine distance: orthogonal vectors score distance 1 / score 0 (L2 would report 2)', async () => {
    const ctx = make();
    const user = newId();
    // Find two single-word texts whose bag-of-words vectors are exactly orthogonal.
    const words = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma', 'theta', 'kappa'];
    const vecs = await ctx.embedder.embedTexts(words);
    let pair: [string, string] | undefined;
    for (let i = 0; i < words.length && !pair; i++) {
      for (let j = i + 1; j < words.length && !pair; j++) {
        const dot = vecs[i]!.reduce((sum, x, k) => sum + x * vecs[j]![k]!, 0);
        if (dot === 0) pair = [words[i]!, words[j]!];
      }
    }
    assert.ok(pair, 'test setup: need an orthogonal word pair');
    await index(ctx, user, 'a.txt', [pair[0]]);
    const [r] = await ctx.service.search(user, pair[1]);
    assert.ok(Math.abs(r!.distance - 1) < 1e-4, `distance was ${r!.distance}`);
    assert.ok(Math.abs(r!.score) < 1e-4, `score was ${r!.score}`);
  });

  it('searches across multiple documents of the same user', async () => {
    const ctx = make();
    const user = newId();
    const a = await index(ctx, user, 'a.pdf', ['alpha beta gamma delta']);
    const b = await index(ctx, user, 'b.pdf', ['alpha beta gamma epsilon']);
    const ids = new Set((await ctx.service.search(user, 'alpha beta gamma')).map((r) => r.documentId));
    assert.deepEqual(ids, new Set([a.documentId, b.documentId]));
  });

  it('can be narrowed to specific documents', async () => {
    const ctx = make();
    const user = newId();
    const a = await index(ctx, user, 'a.pdf', ['alpha beta gamma']);
    await index(ctx, user, 'b.pdf', ['alpha beta gamma']);
    const results = await ctx.service.search(user, 'alpha beta', { documentIds: [a.documentId] });
    assert.ok(results.length > 0 && results.every((r) => r.documentId === a.documentId));
  });
});

describe('empty results', () => {
  it('returns [] without embedding or touching the store when the user has no searchable documents', async () => {
    const embedder = fakeEmbedder();
    const ctx = make({ embedder });
    assert.deepEqual(await ctx.service.search(newId(), 'anything'), []);
    assert.equal(embedder.calls, 0);
  });

  it('returns [] when the user\'s documents have no vectors yet (table exists, other users indexed)', async () => {
    const ctx = make();
    await index(ctx, newId(), 'other.pdf', ['some content here']);
    const user = newId();
    ctx.documents.add(user, 'not-indexed.pdf'); // COMPLETED in Mongo, but no vectors
    assert.deepEqual(await ctx.service.search(user, 'some content'), []);
  });

  it('ignores documents that are not COMPLETED', async () => {
    const ctx = make();
    const user = newId();
    const doc = await index(ctx, user, 'a.pdf', ['alpha beta']);
    ctx.documents.docs.find((d) => d.documentId === doc.documentId)!.status = 'PROCESSING';
    assert.deepEqual(await ctx.service.search(user, 'alpha beta'), []);
  });

  it('returns [] when documentIds name only documents the user does not own', async () => {
    const ctx = make();
    const alice = newId();
    const bob = newId();
    await index(ctx, alice, 'a.pdf', ['alpha beta']);
    const bobDoc = await index(ctx, bob, 'b.pdf', ['alpha beta']);
    assert.deepEqual(await ctx.service.search(alice, 'alpha beta', { documentIds: [bobDoc.documentId] }), []);
  });
});

describe('user isolation', () => {
  it("never returns another user's chunks, even for identical content", async () => {
    const ctx = make();
    const alice = newId();
    const bob = newId();
    const text = ['the termination clause allows ending the agreement early'];
    const aliceDoc = await index(ctx, alice, 'alice.pdf', text);
    const bobDoc = await index(ctx, bob, 'bob.pdf', text);

    const forAlice = await ctx.service.search(alice, 'termination clause');
    const forBob = await ctx.service.search(bob, 'termination clause');

    assert.deepEqual(forAlice.map((r) => r.documentId), [aliceDoc.documentId]);
    assert.deepEqual(forBob.map((r) => r.documentId), [bobDoc.documentId]);
  });

  it('stays isolated even if the document lookup misbehaves and returns another user\'s document', async () => {
    const ctx = make();
    const alice = newId();
    const bob = newId();
    await index(ctx, alice, 'alice.pdf', ['shared secret words']);
    const bobDoc = await index(ctx, bob, 'bob.pdf', ['shared secret words']);
    // Faulty lookup: claims Bob's document is searchable for Alice. The vector prefilter on userId still protects her.
    ctx.documents.docs.push({ ...bobDoc, userId: alice });
    const results = await ctx.service.search(alice, 'shared secret words');
    assert.ok(results.every((r) => r.documentId !== bobDoc.documentId));
  });

  it('filters INSIDE the vector query: other users\' closer chunks cannot crowd out the caller\'s results', async () => {
    const ctx = make();
    const alice = newId();
    const bob = newId();
    // Bob has 8 chunks that match the query far better than anything Alice has.
    await index(ctx, bob, 'bob.pdf', Array.from({ length: 8 }, (_, i) => `termination clause notice period ${i}`));
    await index(ctx, alice, 'alice.pdf', ['a loosely related line about the termination of something', 'unrelated words entirely']);
    const results = await ctx.service.search(alice, 'termination clause notice period');
    // If filtering happened after the top-5 cut, all 5 candidates would be Bob's and Alice would get nothing.
    assert.equal(results.length, 2);
    assert.ok(results.every((r) => r.documentName === 'alice.pdf'));
  });

  it('the userId prefilter holds on its own: a faulty lookup naming another user\'s document cannot crowd out results', async () => {
    const ctx = make();
    const alice = newId();
    const bob = newId();
    const bobDoc = await index(ctx, bob, 'bob.pdf', Array.from({ length: 8 }, (_, i) => `termination clause notice period ${i}`));
    await index(ctx, alice, 'alice.pdf', ['a loosely related line about the termination of something']);
    ctx.documents.docs.push({ ...bobDoc, userId: alice }); // documentId IN (...) now wrongly includes Bob's document
    const results = await ctx.service.search(alice, 'termination clause notice period');
    assert.equal(results.length, 1, 'only the userId prefilter keeps Bob\'s 8 closer rows out of the top-5');
    assert.equal(results[0]!.documentName, 'alice.pdf');
  });

  it('rejects non-ObjectId ids so nothing can be injected into filters', async () => {
    const ctx = make();
    await assert.rejects(ctx.service.search("x' OR '1'='1", 'q'), RangeError);
    await assert.rejects(ctx.service.deleteDocument("x' OR userId != '"), RangeError);
    await assert.rejects(
      ctx.service.indexChunks({ documentId: "a' OR 1=1 --", userId: newId(), version: 1 }, chunksOf(['t'])),
      RangeError,
    );
  });
});

describe('document versions', () => {
  it('indexing a new version leaves the previous version intact (it must stay searchable until activation)', async () => {
    const ctx = make();
    const user = newId();
    const doc = ctx.documents.add(user, 'v.pdf', 1);
    const target = { documentId: doc.documentId, userId: user };
    await ctx.service.indexChunks({ ...target, version: 1 }, chunksOf(['obsolete clause text']));
    await ctx.service.indexChunks({ ...target, version: 2 }, chunksOf(['current clause text']));

    // MongoDB still says v1 is active: v1 must be served, v2 must be invisible (never mixed).
    let results = await ctx.service.search(user, 'clause text');
    assert.deepEqual(results.map((r) => [r.documentVersion, /obsolete/.test(r.content)]), [[1, true]]);

    // After activation of v2 the active version flips and only v2 is returned.
    doc.version = 2;
    results = await ctx.service.search(user, 'clause text');
    assert.deepEqual(results.map((r) => [r.documentVersion, /current/.test(r.content)]), [[2, true]]);
  });

  it('deleteVersionsBelow removes only older versions; deleteVersion removes exactly one', async () => {
    const ctx = make();
    const user = newId();
    const doc = ctx.documents.add(user, 'v.pdf', 3);
    const target = { documentId: doc.documentId, userId: user };
    for (const v of [1, 2, 3, 4]) await ctx.service.indexChunks({ ...target, version: v }, chunksOf([`text of version ${v}`]));
    const table = (await ctx.store.getTable())!;
    await ctx.service.deleteVersionsBelow(doc.documentId, 3);
    assert.equal(await table.countRows('documentVersion < 3'), 0);
    assert.equal(await table.countRows('documentVersion >= 3'), 2, 'v3 and the newer in-progress v4 are untouched');
    await ctx.service.deleteVersion(doc.documentId, 4);
    assert.equal(await table.countRows('documentVersion = 4'), 0);
    assert.equal(await table.countRows('documentVersion = 3'), 1);
  });

  it('excludes old-version vectors at query time even if they were never cleaned up', async () => {
    const ctx = make();
    const user = newId();
    const doc = await index(ctx, user, 'v.pdf', ['obsolete clause text']);
    // Orphaned v1 row stays in LanceDB while MongoDB says the active version is now 2.
    doc.version = 2;
    assert.deepEqual(await ctx.service.search(user, 'obsolete clause text'), []);
    await ctx.service.indexChunks({ documentId: doc.documentId, userId: user, version: 2 }, chunksOf(['new clause text']));
    const results = await ctx.service.search(user, 'obsolete clause text');
    assert.ok(results.every((r) => r.documentVersion === 2 && !/obsolete/.test(r.content)));
  });

  it('filters versions INSIDE the vector query: closer stale-version rows cannot crowd out active ones', async () => {
    const ctx = make();
    const user = newId();
    const doc = ctx.documents.add(user, 'v.pdf', 2);
    const table = await ctx.store.getTable({ create: true });
    const embedder = fakeEmbedder();
    const stale = await embedder.embedTexts(Array.from({ length: 8 }, () => 'exact match words here'));
    const [current] = await embedder.embedTexts(['somewhat related words']);
    const row = (i: number, version: number, content: string, vector: number[]) => ({
      id: `${doc.documentId}:${version}:${i}`, chunkId: newId(), documentId: doc.documentId, userId: user,
      documentVersion: version, chunkIndex: i, pageNumber: 1, pageEnd: 1, content, vector,
    });
    await table!.add([
      ...stale.map((v, i) => row(i, 1, 'exact match words here', v)), // 8 closer rows from the OLD version
      row(100, 2, 'somewhat related words', current as number[]),
    ]);
    const results = await ctx.service.search(user, 'exact match words here');
    assert.equal(results.length, 1);
    assert.equal(results[0]!.documentVersion, 2);
  });

  it('handles documents at different active versions in one search', async () => {
    const ctx = make();
    const user = newId();
    await index(ctx, user, 'old.pdf', ['shared words alpha'], 1);
    await index(ctx, user, 'new.pdf', ['shared words beta'], 3);
    const results = await ctx.service.search(user, 'shared words');
    assert.deepEqual(results.map((r) => r.documentVersion).sort(), [1, 3]);
  });
});

describe('deleted documents', () => {
  it('excludes documents deleted from MongoDB even when their vectors are orphaned', async () => {
    const ctx = make();
    const user = newId();
    const doc = await index(ctx, user, 'gone.pdf', ['secret termination clause']);
    ctx.documents.remove(doc.documentId); // MongoDB delete succeeded, LanceDB cleanup did not
    assert.deepEqual(await ctx.service.search(user, 'termination clause'), []);
  });

  it('filters by active document ids INSIDE the query: orphaned vectors of a deleted document cannot crowd out live ones', async () => {
    const ctx = make();
    const user = newId();
    const gone = await index(ctx, user, 'gone.pdf', Array.from({ length: 8 }, (_, i) => `termination clause notice period ${i}`));
    await index(ctx, user, 'live.pdf', ['a loosely related line about the termination of something']);
    ctx.documents.remove(gone.documentId); // deleted in MongoDB, vectors orphaned in LanceDB
    const results = await ctx.service.search(user, 'termination clause notice period');
    assert.equal(results.length, 1);
    assert.equal(results[0]!.documentName, 'live.pdf');
  });

  it('deleteDocument removes all of a document\'s vectors and leaves others untouched', async () => {
    const ctx = make();
    const user = newId();
    const gone = await index(ctx, user, 'gone.pdf', ['alpha one', 'alpha two']);
    const kept = await index(ctx, user, 'kept.pdf', ['alpha three']);
    await ctx.service.deleteDocument(gone.documentId);
    const table = (await ctx.store.getTable())!;
    assert.equal(await table.countRows(`documentId = '${gone.documentId}'`), 0);
    assert.equal(await table.countRows(`documentId = '${kept.documentId}'`), 1);
  });

  it('deleteDocument is a no-op when the vector table does not exist', async () => {
    const ctx = make();
    await ctx.service.deleteDocument(newId());
  });
});

describe('result limit', () => {
  it('returns at most 5 results, best first', async () => {
    const ctx = make();
    const user = newId();
    await index(ctx, user, 'big.pdf', Array.from({ length: 12 }, (_, i) => `common words repeated ${'x'.repeat(i % 3)} item${i}`));
    const results = await ctx.service.search(user, 'common words repeated');
    assert.equal(results.length, SEARCH_TOP_K);
    assert.equal(SEARCH_TOP_K, 5);
    for (let i = 1; i < results.length; i++) assert.ok(results[i - 1]!.distance <= results[i]!.distance);
  });

  it('still caps at 5 when results come from several version groups', async () => {
    const ctx = make();
    const user = newId();
    await index(ctx, user, 'v1.pdf', Array.from({ length: 8 }, (_, i) => `topic words a${i}`), 1);
    await index(ctx, user, 'v2.pdf', Array.from({ length: 8 }, (_, i) => `topic words b${i}`), 2);
    assert.equal((await ctx.service.search(user, 'topic words')).length, 5);
  });
});

describe('failure handling', () => {
  it('reports LanceDB being unavailable as a 503 VECTOR_STORE_UNAVAILABLE', async () => {
    const ctx = make({ uri: '/proc/definitely/not/writable' });
    const user = newId();
    ctx.documents.add(user, 'a.pdf');
    await rejectsWithCode(ctx.service.search(user, 'q'), 'VECTOR_STORE_UNAVAILABLE');
    await assert.rejects(ctx.service.search(user, 'q'), (e: unknown) => (e as VectorError).statusCode === 503);
    await rejectsWithCode(ctx.service.indexChunks({ documentId: newId(), userId: user, version: 1 }, chunksOf(['t'])), 'VECTOR_STORE_UNAVAILABLE');
  });

  it('reports a missing vector table as VECTOR_TABLE_MISSING when documents are expected to be indexed', async () => {
    const ctx = make();
    const user = newId();
    ctx.documents.add(user, 'a.pdf');
    await rejectsWithCode(ctx.service.search(user, 'q'), 'VECTOR_TABLE_MISSING');
  });

  it('rejects query embeddings whose size differs from the table', async () => {
    const ctx = make();
    const user = newId();
    await index(ctx, user, 'a.pdf', ['alpha']);
    // Same table, but the embedding model now returns 16-d vectors.
    const wrong = setup({ dimensions: DIM, embedder: fakeEmbedder(16), uri: ctx.dir });
    cleanups.push(() => wrong.store.close());
    wrong.documents.docs = ctx.documents.docs;
    await rejectsWithCode(wrong.service.search(user, 'alpha'), 'EMBEDDING_DIMENSION_MISMATCH');
  });

  it('refuses to open a table created with a different dimension', async () => {
    const ctx = make();
    await index(ctx, newId(), 'a.pdf', ['alpha']); // creates a 32-d table
    const other = setup({ dimensions: 64, uri: ctx.dir });
    cleanups.push(() => other.store.close());
    const user = newId();
    other.documents.add(user, 'b.pdf');
    await rejectsWithCode(other.service.search(user, 'alpha'), 'VECTOR_DIMENSION_MISMATCH');
    await rejectsWithCode(other.service.indexChunks({ documentId: newId(), userId: user, version: 1 }, chunksOf(['t'])), 'VECTOR_DIMENSION_MISMATCH');
  });

  it('refuses to index when the embedder and table dimensions disagree, writing nothing', async () => {
    const ctx = make({ embedder: fakeEmbedder(16) });
    const doc = ctx.documents.add(newId(), 'a.pdf');
    await rejectsWithCode(ctx.service.indexChunks({ documentId: doc.documentId, userId: doc.userId, version: 1 }, chunksOf(['t'])), 'EMBEDDING_DIMENSION_MISMATCH');
  });
});

describe('indexing: idempotency and partial failure', () => {
  it('is idempotent: re-indexing the same document and version never duplicates rows', async () => {
    const ctx = make();
    const user = newId();
    const doc = await index(ctx, user, 'a.pdf', ['alpha one', 'alpha two', 'alpha three']);
    const target = { documentId: doc.documentId, userId: user, version: 1 };
    await ctx.service.indexChunks(target, chunksOf(['alpha one', 'alpha two', 'alpha three']));
    await ctx.service.indexChunks(target, chunksOf(['alpha one', 'alpha two', 'alpha three']));
    assert.equal(await (await ctx.store.getTable())!.countRows(), 3);
    assert.equal((await ctx.service.search(user, 'alpha')).length, 3);
  });

  it('rolls back every written row when a later batch fails to embed', async () => {
    const embedder = fakeEmbedder(DIM, { failOnCall: 2 });
    const ctx = make({ embedder });
    const doc = ctx.documents.add(newId(), 'big.pdf');
    const texts = Array.from({ length: 150 }, (_, i) => `chunk number ${i}`); // 3 batches of 64
    await assert.rejects(ctx.service.indexChunks({ documentId: doc.documentId, userId: doc.userId, version: 1 }, chunksOf(texts)), /simulated embedding outage/);
    const table = (await ctx.store.getTable())!;
    assert.equal(await table.countRows(), 0, 'no partial vectors may remain');
  });

  it('keeps the previous version searchable data intact when indexing a new version fails', async () => {
    const embedder = fakeEmbedder(DIM, { failOnCall: 2 });
    const ctx = make({ embedder });
    const user = newId();
    const doc = ctx.documents.add(user, 'v.pdf', 1);
    const target = { documentId: doc.documentId, userId: user };
    await ctx.service.indexChunks({ ...target, version: 1 }, chunksOf(['stable content here'])); // embed call #1
    await assert.rejects(ctx.service.indexChunks({ ...target, version: 2 }, chunksOf(['new content'])), /simulated/); // call #2 fails
    const table = (await ctx.store.getTable())!;
    assert.equal(await table.countRows('documentVersion = 1'), 1);
    assert.equal(await table.countRows('documentVersion = 2'), 0);
  });

  it('stores the documented schema', async () => {
    const ctx = make();
    await index(ctx, newId(), 'a.pdf', ['alpha']);
    const schema = await (await ctx.store.getTable())!.schema();
    assert.deepEqual(
      schema.fields.map((f) => f.name),
      ['id', 'chunkId', 'documentId', 'userId', 'documentVersion', 'chunkIndex', 'pageNumber', 'pageEnd', 'content', 'vector'],
    );
  });
});
