import './../test-support/integrationEnv';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import mongoose, { Types } from 'mongoose';
import { LANCE_DIR, TMP_DIR, UPLOAD_DIR } from '../test-support/integrationEnv';
import { createLanceStore } from '../config/lancedb';
import { Chunk, DocumentModel, DocumentPage, DocumentVersion } from '../models';
import { AppError } from '../utils/AppError';
import { createDocumentService } from './document.service';
import { createExtractionService } from './extraction.service';
import { createMaintenanceService } from './maintenance.service';
import { mongoDocumentLookup } from './searchableDocuments';
import { DIM, fakeEmbedder } from './vector.test-helpers';
import { createVectorService, type VectorService } from './vector.service';
import { createVersionDataPurger } from './versionData';

/**
 * Lifecycle tests against a REAL MongoDB (standalone, no transactions: exactly the production constraint),
 * a real LanceDB and a fake embedder. Skipped when MongoDB is not reachable.
 */
const MONGO_URI = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017';
const DB_NAME = `viralens_it_${crypto.randomBytes(4).toString('hex')}`;
let mongoUp = false;

// Controllable failure/pause points, to reproduce the races and outages that matter.
const hooks = {
  failEmbed: false,
  failVectorDocDelete: false,
  failVectorBelowDelete: false,
  /** Awaited after a version's vectors were written but BEFORE it is activated. */
  afterIndex: null as null | (() => Promise<void>),
};

const baseEmbedder = fakeEmbedder(DIM);
const embedder = {
  ...baseEmbedder,
  async embedTexts(texts: string[]) {
    if (hooks.failEmbed) throw new Error('simulated embedding outage');
    return baseEmbedder.embedTexts(texts);
  },
  async embedQuery(text: string) {
    return (await embedder.embedTexts([text]))[0] as number[];
  },
};
const store = createLanceStore({ uri: LANCE_DIR, tableName: 'chunk_vectors', dimensions: DIM });
const vector: VectorService = createVectorService({ embedder, store, documents: mongoDocumentLookup });
const purger = createVersionDataPurger({
  deleteVersion: (d, v) => vector.deleteVersion(d, v),
  deleteVersionsBelow: async (d, k) => {
    if (hooks.failVectorBelowDelete) throw new Error('lance down');
    return vector.deleteVersionsBelow(d, k);
  },
  deleteDocument: async (d) => {
    if (hooks.failVectorDocDelete) throw new Error('lance down');
    return vector.deleteDocument(d);
  },
});
const extraction = createExtractionService({
  vector: {
    async indexChunks(target, chunks) {
      const n = await vector.indexChunks(target, chunks);
      await hooks.afterIndex?.();
      return n;
    },
  },
  purger,
  embeddingModel: 'fake-bow',
});
const documents = createDocumentService({ purger, maxVersions: 5 });
const maintenance = createMaintenanceService({ documents, extraction, orphanGraceMs: 1000, staleProcessingMs: 60_000 });

// ───────────── helpers ─────────────
const newUser = () => new Types.ObjectId();
function put(text: string, ext: 'txt' | 'pdf' = 'txt', originalname = `doc.${ext}`): Express.Multer.File {
  const filename = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), text);
  return { filename, originalname, mimetype: ext === 'pdf' ? 'application/pdf' : 'text/plain', size: Buffer.byteLength(text) } as Express.Multer.File;
}
const fileExists = (storedName: string) => fs.existsSync(path.join(UPLOAD_DIR, storedName));
const filesInDir = () => fs.readdirSync(UPLOAD_DIR).length;
const search = (user: Types.ObjectId, q: string) => vector.search(String(user), q);
async function lanceRows(documentId: string, where = ''): Promise<number> {
  const table = await store.getTable({ create: false });
  return table ? table.countRows(`documentId = '${documentId}'${where ? ` AND ${where}` : ''}`) : 0;
}
async function derived(documentId: string, version: number) {
  return {
    pages: await DocumentPage.countDocuments({ documentId: new Types.ObjectId(documentId), version }),
    chunks: await chunkCount(documentId, version),
    vectors: await lanceRows(documentId, `documentVersion = ${version}`),
  };
}
/** Chunk has a mandatory-userId query guard, so count through the raw collection. */
const chunkCount = (documentId: string, version?: number) =>
  Chunk.collection.countDocuments({ documentId: new Types.ObjectId(documentId), ...(version === undefined ? {} : { documentVersion: version }) });
const rejectsWith = (p: Promise<unknown>, statusCode: number) => assert.rejects(p, (e: unknown) => e instanceof AppError && e.statusCode === statusCode);

async function processLatest(user: Types.ObjectId, id: string) {
  const { completion } = await extraction.start(user, id);
  await completion;
}
async function uploadActive(user: Types.ObjectId, text: string) {
  const doc = await documents.upload(user, put(text));
  await processLatest(user, doc.id);
  return doc.id;
}

before(async () => {
  try {
    await mongoose.connect(MONGO_URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 1500 });
    await Promise.all([DocumentModel.init(), DocumentVersion.init(), DocumentPage.init(), Chunk.init()]);
    mongoUp = true;
  } catch {
    mongoUp = false;
  }
});
after(async () => {
  hooks.afterIndex = null;
  if (mongoUp) await mongoose.connection.dropDatabase();
  await mongoose.disconnect().catch(() => undefined);
  store.close();
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

const it_ = (name: string, fn: () => Promise<void>) =>
  it(name, async (t) => {
    if (!mongoUp) return t.skip('MongoDB is not reachable');
    hooks.failEmbed = hooks.failVectorDocDelete = hooks.failVectorBelowDelete = false;
    hooks.afterIndex = null;
    await fn();
  });

// ───────────────────────── versioning & activation ─────────────────────────

describe('versioning and activation', () => {
  it_('a new document starts as version 1, inactive until processed, then searchable', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('The termination clause allows ending the agreement with notice.'));
    assert.equal(doc.activeVersion, null);
    assert.equal(doc.latestVersion, 1);
    assert.equal(doc.status, 'UPLOADED');
    assert.deepEqual(await search(user, 'termination clause'), [], 'not searchable before processing');

    await processLatest(user, doc.id);
    const after = await documents.getById(user, doc.id);
    assert.equal(after.activeVersion, 1);
    assert.equal(after.status, 'COMPLETED');
    assert.equal(after.active?.isActive, true);
    assert.equal(after.active?.extraction?.vectorCount, after.active?.extraction?.chunkCount);
    assert.equal((await search(user, 'termination clause')).length, 1);
  });

  it_('uploading a newer version does not disturb the active one until it is processed AND activated', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Alpha text about the termination clause and notice period.');

    const { version } = await documents.uploadVersion(user, id, put('Beta text about payment schedule and invoices.'));
    assert.equal(version.version, 2);
    assert.equal(version.isActive, false);
    assert.equal((await documents.getById(user, id)).activeVersion, 1);

    // Pause v2 after its vectors are written but before the pointer moves: both versions exist in LanceDB.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let atGate!: () => void;
    const reachedGate = new Promise<void>((r) => (atGate = r));
    hooks.afterIndex = async () => { atGate(); await gate; };
    const { completion } = await extraction.start(user, id);
    await reachedGate;

    assert.equal(await lanceRows(id, 'documentVersion = 2'), 1, 'v2 vectors already exist');
    assert.equal(await lanceRows(id, 'documentVersion = 1'), 1, 'v1 vectors still exist');
    const during = await search(user, 'termination payment invoices notice');
    assert.ok(during.length > 0 && during.every((r) => r.documentVersion === 1), 'only v1 is returned while v2 is not active');
    assert.ok(during.every((r) => !/Beta/.test(r.content)), 'no v2 text leaks into results');

    release();
    await completion;
    const after = await documents.getById(user, id);
    assert.equal(after.activeVersion, 2);
    const results = await search(user, 'termination payment invoices notice');
    assert.ok(results.length > 0 && results.every((r) => r.documentVersion === 2 && /Beta/.test(r.content)), 'only v2 now');
  });

  it_('purges the superseded version\'s pages, chunks and vectors after activation (never mixed afterwards)', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'First edition content here.');
    assert.deepEqual(await derived(id, 1), { pages: 1, chunks: 1, vectors: 1 }, 'v1 has data before the new version');
    await documents.uploadVersion(user, id, put('Second edition content here.'));
    await processLatest(user, id);

    assert.equal((await DocumentPage.countDocuments({ documentId: new Types.ObjectId(id), version: 1 })), 0);
    assert.equal(await chunkCount(id, 1), 0);
    assert.equal(await lanceRows(id, 'documentVersion = 1'), 0);
    assert.equal(await chunkCount(id, 2), 1);
    assert.equal(await lanceRows(id, 'documentVersion = 2'), 1);
    assert.equal((await DocumentModel.findById(id))?.purgePending, false);
    const versions = await documents.listVersions(user, id);
    assert.deepEqual(versions.map((v) => [v.version, v.status, v.isActive]), [[2, 'COMPLETED', true], [1, 'COMPLETED', false]]);
  });

  it_('pages and chunks endpoints serve only the active version', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Version one words.');
    await documents.uploadVersion(user, id, put('Version two words.'));
    await processLatest(user, id);
    const pages = await extraction.listPages(user, id, { page: 1, limit: 10 });
    assert.equal(pages.version, 2);
    assert.ok(pages.items.every((p) => /two/.test(p.text)));
    const chunks = await extraction.listChunks(user, id, { page: 1, limit: 10 });
    assert.ok(chunks.items.every((c) => /two/.test(c.text)));
  });

  it_('reading text before anything is active gives a clear 409', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('not processed yet'));
    await rejectsWith(extraction.listPages(user, doc.id, { page: 1, limit: 10 }), 409);
  });

  it_('concurrent version uploads receive distinct version numbers', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('v1'));
    const results = await Promise.all([1, 2, 3].map((i) => documents.uploadVersion(user, doc.id, put(`upload ${i}`))));
    assert.deepEqual(results.map((r) => r.version.version).sort(), [2, 3, 4]);
  });

  it_('caps the number of versions per document', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('v1'));
    for (let i = 0; i < 4; i++) await documents.uploadVersion(user, doc.id, put(`v${i + 2}`)); // reaches 5
    const extra = put('v6');
    await rejectsWith(documents.uploadVersion(user, doc.id, extra), 409);
    assert.equal(fileExists(extra.filename), false, 'rejected upload leaves no file behind');
  });
});

// ───────────────────────── failures preserve the working version ─────────────────────────

describe('failed processing preserves the previous version', () => {
  it_('extraction failure on v2 leaves v1 active, searchable and untouched', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Stable version one about termination.');
    const before = await derived(id, 1);

    await documents.uploadVersion(user, id, put('   \n\t  \n')); // no readable text -> EMPTY_DOCUMENT
    await processLatest(user, id);

    const doc = await documents.getById(user, id);
    assert.equal(doc.activeVersion, 1);
    assert.equal(doc.status, 'FAILED');
    assert.equal(doc.latest.extraction?.errorCode, 'EMPTY_DOCUMENT');
    assert.deepEqual(await derived(id, 1), before, 'v1 data byte-for-byte intact');
    assert.deepEqual(await derived(id, 2), { pages: 0, chunks: 0, vectors: 0 }, 'no partial v2 data');
    const results = await search(user, 'termination');
    assert.equal(results.length, 1);
    assert.equal(results[0]!.documentVersion, 1);
  });

  it_('an embedding outage AFTER pages and chunks were written rolls v2 back completely; v1 keeps working; retry succeeds', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Original wording about termination.');
    await documents.uploadVersion(user, id, put('Replacement wording about termination.'));

    hooks.failEmbed = true;
    await processLatest(user, id);
    let doc = await documents.getById(user, id);
    assert.equal(doc.activeVersion, 1);
    assert.equal(doc.latest.extraction?.errorCode, 'INDEXING_FAILED');
    assert.equal(await DocumentPage.countDocuments({ documentId: new Types.ObjectId(id), version: 2 }), 0, 'pages of failed v2 cleaned');
    assert.equal(await chunkCount(id, 2), 0, 'chunks of failed v2 cleaned');
    assert.equal(await lanceRows(id, 'documentVersion = 2'), 0);
    hooks.failEmbed = false;
    assert.match((await search(user, 'termination'))[0]!.content, /Original/);

    await processLatest(user, id); // reprocessing a FAILED version is a safe retry
    doc = await documents.getById(user, id);
    assert.equal(doc.activeVersion, 2);
    assert.match((await search(user, 'termination'))[0]!.content, /Replacement/);
  });

  it_('retrying never duplicates data (idempotent reprocessing)', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('Some searchable words for the retry test.'));
    hooks.failEmbed = true;
    await processLatest(user, doc.id); // fails after pages + chunks were written
    await processLatest(user, doc.id); // fails again
    assert.deepEqual(await derived(doc.id, 1), { pages: 0, chunks: 0, vectors: 0 }, 'each failure cleans up after itself');
    hooks.failEmbed = false;
    await processLatest(user, doc.id);
    assert.deepEqual(await derived(doc.id, 1), { pages: 1, chunks: 1, vectors: 1 }, 'exactly one copy after retries');
    assert.equal((await search(user, 'searchable words')).length, 1);
  });

  it_('refuses to reprocess the active version and leaves its data alone', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Live version words.');
    await DocumentVersion.updateOne({ documentId: new Types.ObjectId(id) }, { status: 'FAILED' }); // even if its status were corrupted
    await rejectsWith(extraction.start(user, id), 409);
    assert.deepEqual(await derived(id, 1), { pages: 1, chunks: 1, vectors: 1 });
    assert.equal((await search(user, 'words')).length, 1);
  });

  it_('exactly one of two simultaneous start requests wins', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('Race test content.'));
    const results = await Promise.allSettled([extraction.start(user, doc.id), extraction.start(user, doc.id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const winner = results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof extraction.start>>>;
    await winner.value.completion;
    assert.equal((await documents.getById(user, doc.id)).activeVersion, 1);
  });

  it_('refuses a new version while another is still processing', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('Processing gate test.'));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let atGate!: () => void;
    const reached = new Promise<void>((r) => (atGate = r));
    hooks.afterIndex = async () => { atGate(); await gate; };
    const { completion } = await extraction.start(user, doc.id);
    await reached;
    const rejected = put('second upload');
    await rejectsWith(documents.uploadVersion(user, doc.id, rejected), 409);
    assert.equal(fileExists(rejected.filename), false);
    release();
    await completion;
  });

  it_('an older version finishing late can never roll the document back (monotonic activation)', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('Late finisher content.'));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let atGate!: () => void;
    const reached = new Promise<void>((r) => (atGate = r));
    hooks.afterIndex = async () => { atGate(); await gate; };
    const { completion } = await extraction.start(user, doc.id);
    await reached;
    await DocumentModel.updateOne({ _id: doc.id }, { $set: { activeVersion: 5 } }); // a newer version became active meanwhile
    release();
    await completion;

    assert.equal((await DocumentModel.findById(doc.id))?.activeVersion, 5, 'pointer not moved backwards');
    assert.deepEqual(await derived(doc.id, 1), { pages: 0, chunks: 0, vectors: 0 });
    assert.equal(await lanceRows(doc.id), 0, 'the stale version\'s vectors were discarded');
    assert.equal(await chunkCount(doc.id), 0);
  });
});

// ───────────────────────── deletion ─────────────────────────

describe('permanent deletion', () => {
  it_('removes files, pages, chunks, embeddings and every metadata row, across all versions', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Content that will be deleted.');
    const { version } = await documents.uploadVersion(user, id, put('A second file for the same document.'));
    const stored = (await DocumentVersion.find({ documentId: new Types.ObjectId(id) })).map((v) => v.storedName);
    assert.equal(stored.length, 2);
    assert.ok(stored.every(fileExists));
    assert.equal(version.version, 2);

    assert.deepEqual(await documents.delete(user, id), { cleanup: 'complete' });

    assert.ok(stored.every((s) => !fileExists(s)), 'both physical files are gone');
    assert.equal(await DocumentModel.countDocuments({ _id: id }), 0);
    assert.equal(await DocumentVersion.countDocuments({ documentId: new Types.ObjectId(id) }), 0);
    assert.equal(await DocumentPage.countDocuments({ documentId: new Types.ObjectId(id) }), 0);
    assert.equal(await chunkCount(id), 0);
    assert.equal(await lanceRows(id), 0);
  });

  it_('is inaccessible everywhere the instant it is tombstoned, even while the physical purge is failing', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Secret termination text to delete.');
    assert.equal((await search(user, 'termination')).length, 1);

    hooks.failVectorDocDelete = true; // LanceDB outage during delete
    assert.deepEqual(await documents.delete(user, id), { cleanup: 'pending' });

    // The tombstone is committed, the rows still exist (so the purge can resume), but the user sees nothing:
    const row = await DocumentModel.findById(id);
    assert.ok(row?.deletedAt, 'tombstone present');
    await rejectsWith(documents.getById(user, id), 404);
    await rejectsWith(documents.listVersions(user, id), 404);
    await rejectsWith(extraction.listPages(user, id, { page: 1, limit: 5 }), 404);
    await rejectsWith(extraction.start(user, id), 404);
    await rejectsWith(documents.delete(user, id), 404);
    assert.ok(!(await documents.list(user, { page: 1, limit: 50 })).items.some((d) => d.id === id));
    assert.deepEqual(await search(user, 'termination'), [], 'not searchable although vectors still exist');
    assert.equal(await lanceRows(id), 1, 'orphaned vectors still present (cleanup pending)');

    // The sweeper finishes the job once LanceDB is back.
    hooks.failVectorDocDelete = false;
    assert.equal(await maintenance.reapDeleted(), 1);
    assert.equal(await DocumentModel.countDocuments({ _id: id }), 0);
    assert.equal(await DocumentVersion.countDocuments({ documentId: new Types.ObjectId(id) }), 0);
    assert.equal(await lanceRows(id), 0);
  });

  it_('deleting while a version is processing: it is not activated and leaves nothing behind', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('Deleted mid-flight content.'));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let atGate!: () => void;
    const reached = new Promise<void>((r) => (atGate = r));
    hooks.afterIndex = async () => { atGate(); await gate; };
    const { completion } = await extraction.start(user, doc.id);
    await reached;

    assert.deepEqual(await documents.delete(user, doc.id), { cleanup: 'complete' });
    release();
    await completion; // the job finishes after the document is gone

    assert.equal(await DocumentModel.countDocuments({ _id: doc.id }), 0);
    assert.equal(await DocumentPage.countDocuments({ documentId: new Types.ObjectId(doc.id) }), 0);
    assert.equal(await chunkCount(doc.id), 0);
    assert.equal(await lanceRows(doc.id), 0, 'vectors written by the in-flight job were discarded');
    assert.deepEqual(await search(user, 'mid-flight'), []);
  });

  it_('a tombstoned document is never activated by a job that finishes later, even though its row still exists', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('Tombstoned while processing.'));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let atGate!: () => void;
    const reached = new Promise<void>((r) => (atGate = r));
    hooks.afterIndex = async () => { atGate(); await gate; };
    const { completion } = await extraction.start(user, doc.id);
    await reached;

    hooks.failVectorDocDelete = true; // purge cannot finish, so the tombstoned row stays in the database
    assert.deepEqual(await documents.delete(user, doc.id), { cleanup: 'pending' });
    release();
    await completion;

    const row = await DocumentModel.findById(doc.id);
    assert.ok(row?.deletedAt, 'row still tombstoned');
    assert.equal(row?.activeVersion, null, 'the tombstone blocked activation');
    assert.deepEqual(await search(user, 'processing'), []);
    hooks.failVectorDocDelete = false;
    await maintenance.reapDeleted();
    assert.equal(await DocumentModel.countDocuments({ _id: doc.id }), 0);
    assert.equal(await lanceRows(doc.id), 0);
  });

  it_('keeps the metadata when a file cannot be deleted, so the purge can be retried (files are never orphaned)', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'File that will resist deletion.');
    const stored = (await DocumentVersion.findOne({ documentId: new Types.ObjectId(id) }))!.storedName;
    const filePath = path.join(UPLOAD_DIR, stored);
    const content = fs.readFileSync(filePath);
    fs.rmSync(filePath);
    fs.mkdirSync(path.join(filePath, 'blocker'), { recursive: true }); // a non-empty directory cannot be unlinked

    assert.deepEqual(await documents.delete(user, id), { cleanup: 'pending' });
    assert.equal(await DocumentVersion.countDocuments({ documentId: new Types.ObjectId(id) }), 1, 'row kept: it is the only record of the file');
    assert.ok(await DocumentModel.findById(id), 'tombstoned row kept');
    await rejectsWith(documents.getById(user, id), 404);

    fs.rmSync(filePath, { recursive: true });
    fs.writeFileSync(filePath, content); // problem resolved; the sweeper retries
    assert.equal(await maintenance.reapDeleted(), 1);
    assert.equal(fileExists(stored), false);
    assert.equal(await DocumentVersion.countDocuments({ documentId: new Types.ObjectId(id) }), 0);
  });

  it_('purging superseded data is range-scoped: newer versions\' in-progress data is never touched', async () => {
    const user = newUser();
    const documentId = new Types.ObjectId();
    for (const version of [1, 2, 3]) {
      await DocumentPage.create({ documentId, userId: user, version, pageNumber: 1, text: `v${version}`, tables: [], charCount: 2 });
      await Chunk.collection.insertOne({ documentId, userId: user, documentVersion: version, chunkIndex: 0, pageNumber: 1, pageEnd: 1, text: `v${version}`, tokenCount: 1, createdAt: new Date() });
    }
    assert.equal(await purger.purgeVersionsBelow(user, documentId, 2), true);
    const left = async (model: 'page' | 'chunk') =>
      (model === 'page' ? await DocumentPage.find({ documentId }).distinct('version') : await Chunk.collection.distinct('documentVersion', { documentId })).sort();
    assert.deepEqual(await left('page'), [2, 3]);
    assert.deepEqual(await left('chunk'), [2, 3]);
    assert.equal(await purger.purgeVersion(user, documentId, 2), true);
    assert.deepEqual(await left('page'), [3]);
  });

  it_('another user\'s documents are unaffected and their files untouched', async () => {
    const alice = newUser();
    const bob = newUser();
    const a = await uploadActive(alice, 'Alice content about termination.');
    const b = await uploadActive(bob, 'Bob content about termination.');
    const bobFile = (await DocumentVersion.findOne({ documentId: new Types.ObjectId(b) }))!.storedName;
    await documents.delete(alice, a);
    assert.ok(fileExists(bobFile));
    assert.equal((await search(bob, 'termination')).length, 1);
    assert.equal((await documents.getById(bob, b)).activeVersion, 1);
  });
});

// ───────────────────────── ownership ─────────────────────────

describe('ownership checks', () => {
  it_('strangers cannot upload versions, list versions, process, read, or delete (and write no bytes)', async () => {
    const owner = newUser();
    const stranger = newUser();
    const id = await uploadActive(owner, 'Owner only content.');
    const filesBefore = filesInDir();

    const intruder = put('intruder file');
    await rejectsWith(documents.uploadVersion(stranger, id, intruder), 404);
    assert.equal(fileExists(intruder.filename), false, 'rejected upload removed its file');
    await rejectsWith(documents.assertAccessible(stranger, id), 404);
    await rejectsWith(documents.listVersions(stranger, id), 404);
    await rejectsWith(documents.getById(stranger, id), 404);
    await rejectsWith(extraction.start(stranger, id), 404);
    await rejectsWith(extraction.listPages(stranger, id, { page: 1, limit: 5 }), 404);
    await rejectsWith(documents.delete(stranger, id), 404);

    assert.equal(filesInDir(), filesBefore, 'no stray files');
    assert.equal((await documents.getById(owner, id)).latestVersion, 1, 'no version was allocated');
    assert.equal((await search(owner, 'content')).length, 1, 'owner\'s document untouched');
  });
});

// ───────────────────────── partial uploads & cleanup ─────────────────────────

describe('partial uploads and failed-processing cleanup', () => {
  it_('content/type mismatch removes the file and creates no rows (new document and new version)', async () => {
    const user = newUser();
    const fake = put('this is plainly not a pdf', 'pdf');
    await assert.rejects(documents.upload(user, fake), (e: unknown) => e instanceof AppError && e.statusCode === 415);
    assert.equal(fileExists(fake.filename), false);
    assert.equal(await DocumentVersion.countDocuments({ storedName: fake.filename }), 0);

    const doc = await documents.upload(user, put('good v1'));
    const fake2 = put('still not a pdf', 'pdf');
    await rejectsWith(documents.uploadVersion(user, doc.id, fake2), 415);
    assert.equal(fileExists(fake2.filename), false);
    assert.equal((await documents.getById(user, doc.id)).latestVersion, 1, 'no version number consumed');
  });

  it_('missing file and empty file are rejected cleanly', async () => {
    const user = newUser();
    await rejectsWith(documents.upload(user, undefined), 400);
    const empty = put('');
    await rejectsWith(documents.upload(user, empty), 400);
    assert.equal(fileExists(empty.filename), false);
  });

  it_('the sweeper removes orphaned files and parentless version rows, and spares recent or referenced ones', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Referenced content.');
    const referenced = (await DocumentVersion.findOne({ documentId: new Types.ObjectId(id) }))!.storedName;

    const oldOrphan = `${crypto.randomUUID()}.txt`;
    fs.writeFileSync(path.join(UPLOAD_DIR, oldOrphan), 'orphan');
    const hourAgo = new Date(Date.now() - 3_600_000);
    fs.utimesSync(path.join(UPLOAD_DIR, oldOrphan), hourAgo, hourAgo);
    const freshOrphan = `${crypto.randomUUID()}.txt`;
    fs.writeFileSync(path.join(UPLOAD_DIR, freshOrphan), 'upload in flight');
    fs.writeFileSync(path.join(UPLOAD_DIR, 'notes.md'), 'not ours');

    // A version row whose parent document never got created (crash during upload), long enough ago.
    const orphanFile = put('parentless');
    await DocumentVersion.collection.insertOne({
      documentId: new Types.ObjectId(), userId: user, version: 1, originalName: 'x.txt', storedName: orphanFile.filename,
      mimeType: 'text/plain', fileSize: 1, status: 'UPLOADED', createdAt: hourAgo, updatedAt: hourAgo,
    });
    fs.utimesSync(path.join(UPLOAD_DIR, orphanFile.filename), hourAgo, hourAgo);

    assert.equal(await maintenance.reapOrphanVersions(), 1);
    assert.equal(await DocumentVersion.countDocuments({ storedName: orphanFile.filename }), 0);
    assert.equal(fileExists(orphanFile.filename), false);
    assert.equal(await maintenance.reapOrphanFiles(), 1);

    assert.equal(fileExists(oldOrphan), false, 'old orphan removed');
    assert.equal(fileExists(freshOrphan), true, 'recent file kept (grace period)');
    assert.equal(fileExists(referenced), true, 'referenced file kept');
    assert.equal(fs.existsSync(path.join(UPLOAD_DIR, 'notes.md')), true, 'files we did not create are never touched');
  });

  it_('failed purge of superseded data never makes old content visible; the sweeper retries it', async () => {
    const user = newUser();
    const id = await uploadActive(user, 'Old edition words about termination.');
    await documents.uploadVersion(user, id, put('New edition words about termination.'));

    hooks.failVectorBelowDelete = true; // cleanup of v1 vectors fails after activation
    await processLatest(user, id);
    assert.equal((await DocumentModel.findById(id))?.purgePending, true);
    assert.equal(await lanceRows(id, 'documentVersion = 1'), 1, 'stale vectors linger');
    const results = await search(user, 'termination');
    assert.ok(results.length > 0 && results.every((r) => r.documentVersion === 2), 'but they are never returned');

    hooks.failVectorBelowDelete = false;
    assert.equal(await maintenance.reapSuperseded(), 1);
    assert.equal(await lanceRows(id, 'documentVersion = 1'), 0);
    assert.equal(await chunkCount(id, 1), 0);
    assert.equal((await DocumentModel.findById(id))?.purgePending, false);
  });

  it_('stale and interrupted PROCESSING versions are released and their partial data removed', async () => {
    const user = newUser();
    const doc = await documents.upload(user, put('Stuck content.'));
    const v = await DocumentVersion.findOneAndUpdate({ documentId: new Types.ObjectId(doc.id) }, { status: 'PROCESSING', extraction: { startedAt: new Date(Date.now() - 2 * 3_600_000) } }, { new: true });
    await DocumentPage.create({ documentId: v!.documentId, userId: user, version: 1, pageNumber: 1, text: 'partial', tables: [], charCount: 7 });

    assert.equal(await extraction.failStale(60 * 60 * 1000), 1);
    let d = await documents.getById(user, doc.id);
    assert.equal(d.status, 'FAILED');
    assert.equal(d.latest.extraction?.errorCode, 'TIMEOUT');
    assert.equal(await DocumentPage.countDocuments({ documentId: v!.documentId }), 0);

    await DocumentVersion.updateOne({ _id: v!._id }, { status: 'PROCESSING' });
    assert.equal(await extraction.recoverInterrupted(), 1);
    d = await documents.getById(user, doc.id);
    assert.equal(d.latest.extraction?.errorCode, 'INTERRUPTED');
  });
});
