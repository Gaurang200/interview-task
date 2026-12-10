import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Types } from 'mongoose';
import { Chunk } from './Chunk';

/** The guard throws in query middleware, before any database round-trip, so no connection is needed. */
describe('Chunk tenant isolation guard', () => {
  const unscoped = /scoped to a single userId/;

  it('rejects unscoped reads, counts and deletes', async () => {
    await assert.rejects(Chunk.find({}).exec(), unscoped);
    await assert.rejects(Chunk.find({ documentId: new Types.ObjectId() }).exec(), unscoped);
    await assert.rejects(Chunk.findOne({}).exec(), unscoped);
    await assert.rejects(Chunk.countDocuments({}).exec(), unscoped);
    await assert.rejects(Chunk.deleteMany({}).exec(), unscoped);
    await assert.rejects(Chunk.updateMany({}, { text: 'x' }).exec(), unscoped);
  });

  it('rejects multi-user filters such as $in', async () => {
    const ids = [new Types.ObjectId(), new Types.ObjectId()];
    await assert.rejects(Chunk.find({ userId: { $in: ids } }).exec(), unscoped);
  });

  it('requires userId and documentVersion on documents', async () => {
    const err = new Chunk({ documentId: new Types.ObjectId(), chunkIndex: 0, text: 't' }).validateSync();
    assert.ok(err?.errors.userId);
    assert.ok(err?.errors.documentVersion);
  });

  it('declares indexes for documentId, userId and version', () => {
    const keys = Chunk.schema.indexes().map(([fields]) => Object.keys(fields).join(','));
    assert.ok(keys.includes('documentId,documentVersion,chunkIndex'));
    assert.ok(keys.includes('userId,documentId,documentVersion'));
    assert.ok(keys.includes('userId'));
  });
});
