import './../test-support/integrationEnv';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import mongoose, { Types } from 'mongoose';
import { Conversation, Message } from '../models';
import { AppError } from '../utils/AppError';
import { conversationService } from './conversation.service';

/** Runs against a real MongoDB; skipped when it is not reachable (same convention as the other integration tests). */
const MONGO_URI = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017';
const DB_NAME = `viralens_conv_${crypto.randomBytes(4).toString('hex')}`;
let mongoUp = false;

const alice = new Types.ObjectId();
const bob = new Types.ObjectId();

async function seed(userId: Types.ObjectId, title: string) {
  const conv = await Conversation.create({ userId, title });
  await Message.create({ conversationId: conv._id, userId, role: 'user', content: 'q' });
  await Message.create({ conversationId: conv._id, userId, role: 'assistant', content: 'a', grounded: true, citations: [{ documentName: 'd.pdf', pageNumber: 2 }] });
  return conv;
}

describe('conversationService', () => {
  before(async () => {
    try {
      await mongoose.connect(MONGO_URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 1500 });
      mongoUp = true;
    } catch {
      mongoUp = false;
    }
  });
  after(async () => {
    if (mongoUp) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it('lists only the caller\'s conversations, newest activity first', async (t) => {
    if (!mongoUp) return t.skip('MongoDB not reachable');
    const older = await seed(alice, 'older');
    await seed(bob, 'bobs');
    const newer = await seed(alice, 'newer');
    await Conversation.updateOne({ _id: older._id }, { $set: { updatedAt: new Date(Date.now() - 60_000) } }, { timestamps: false });
    const titles = (await conversationService.list(alice)).map((c) => c.title);
    assert.deepEqual(titles.filter((x) => x !== 'bobs'), ['newer', 'older']);
    assert.ok(!titles.includes('bobs'));
    assert.ok(newer);
  });

  it('returns messages oldest first with citations, and hides other users\' conversations', async (t) => {
    if (!mongoUp) return t.skip('MongoDB not reachable');
    const conv = await seed(alice, 'history');
    const { messages } = await conversationService.get(alice, String(conv._id));
    assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant']);
    assert.equal(messages[1]?.citations.length, 1);
    await assert.rejects(() => conversationService.get(bob, String(conv._id)), (e: unknown) => e instanceof AppError && e.statusCode === 404);
  });

  it('deletes the conversation and its messages, and refuses other users', async (t) => {
    if (!mongoUp) return t.skip('MongoDB not reachable');
    const conv = await seed(alice, 'to delete');
    await assert.rejects(() => conversationService.delete(bob, String(conv._id)), (e: unknown) => e instanceof AppError && e.statusCode === 404);
    assert.equal(await Message.countDocuments({ conversationId: conv._id }), 2);
    await conversationService.delete(alice, String(conv._id));
    assert.equal(await Conversation.countDocuments({ _id: conv._id }), 0);
    assert.equal(await Message.countDocuments({ conversationId: conv._id }), 0);
  });
});
