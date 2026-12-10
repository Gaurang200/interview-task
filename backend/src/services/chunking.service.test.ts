import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chunkPages, type PageInput, type RawChunk } from './chunking.service';
import { estimateTokens } from '../utils/tokens';

/** Numbered, equal-length sentences so boundaries and overlap are easy to assert on. */
const sentence = (n: number): string => `Sentence number ${String(n).padStart(4, '0')} talks about viral content spreading online.`;
const sentences = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => sentence(from + i));
const page = (pageNumber: number, from: number, to: number): PageInput => ({
  pageNumber,
  text: sentences(from, to).join(' '),
});
const ids = (chunk: RawChunk): number[] => [...chunk.text.matchAll(/Sentence number (\d{4})/g)].map((m) => Number(m[1]));

// Small sizes keep tests fast: ~13 tokens/sentence, target 100, overlap 30.
const OPTS = { targetTokens: 100, overlapTokens: 30 };

describe('chunkPages: sizing', () => {
  it('returns no chunks for empty input or blank pages', () => {
    assert.deepEqual(chunkPages([]), []);
    assert.deepEqual(chunkPages([{ pageNumber: 1, text: '  \n ' }]), []);
  });

  it('keeps short text as a single chunk', () => {
    const chunks = chunkPages([page(1, 1, 3)], OPTS);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0]?.chunkIndex, 0);
  });

  it('never exceeds the target and fills chunks close to it', () => {
    const chunks = chunkPages([page(1, 1, 200)], OPTS);
    assert.ok(chunks.length > 5);
    for (const c of chunks) assert.ok(c.tokenCount <= 100, `chunk ${c.chunkIndex} has ${c.tokenCount} tokens`);
    for (const c of chunks.slice(0, -1)) assert.ok(c.tokenCount >= 80, `chunk ${c.chunkIndex} underfilled: ${c.tokenCount}`);
  });

  it('uses ~800 target / ~150 overlap by default', () => {
    const chunks = chunkPages([page(1, 1, 1200)]);
    assert.ok(chunks.length > 2);
    for (const c of chunks) assert.ok(c.tokenCount <= 800);
    assert.ok(chunks.slice(0, -1).every((c) => c.tokenCount >= 700));
    const shared = ids(chunks[0] as RawChunk).filter((n) => ids(chunks[1] as RawChunk).includes(n));
    const overlapTokens = estimateTokens(shared.map(sentence).join(' '));
    assert.ok(overlapTokens > 0 && overlapTokens <= 150, `overlap was ${overlapTokens} tokens`);
    assert.ok(overlapTokens >= 100, `overlap should be close to 150, was ${overlapTokens}`);
  });

  it('numbers chunks sequentially from 0', () => {
    const chunks = chunkPages([page(1, 1, 100)], OPTS);
    assert.deepEqual(chunks.map((c) => c.chunkIndex), chunks.map((_, i) => i));
  });

  it('rejects invalid options', () => {
    assert.throws(() => chunkPages([], { targetTokens: 0 }), RangeError);
    assert.throws(() => chunkPages([], { targetTokens: 100, overlapTokens: 100 }), RangeError);
    assert.throws(() => chunkPages([], { overlapTokens: -1 }), RangeError);
  });
});

describe('chunkPages: sentence integrity', () => {
  it('starts and ends every chunk on a sentence boundary', () => {
    for (const c of chunkPages([page(1, 1, 150)], OPTS)) {
      assert.match(c.text, /^Sentence number \d{4}/);
      assert.match(c.text, /online\.$/);
    }
  });

  it('never loses or reorders content: every sentence appears, in order', () => {
    const chunks = chunkPages([page(1, 1, 90), page(2, 91, 180)], OPTS);
    const firstSeen: number[] = [];
    for (const c of chunks) for (const n of ids(c)) if (!firstSeen.includes(n)) firstSeen.push(n);
    assert.deepEqual(firstSeen, Array.from({ length: 180 }, (_, i) => i + 1));
  });

  it('does not break after abbreviations like "Dr."', () => {
    const text = 'Dr. Smith reviewed the data. '.repeat(60).trim();
    for (const c of chunkPages([{ pageNumber: 1, text }], { targetTokens: 50, overlapTokens: 10 })) {
      assert.match(c.text, /^Dr\. Smith/);
    }
  });

  it('splits a single over-long unpunctuated run instead of exceeding the target', () => {
    const blob = 'word '.repeat(2000).trim();
    const chunks = chunkPages([{ pageNumber: 1, text: blob }], OPTS);
    assert.ok(chunks.length > 1);
    for (const c of chunks) assert.ok(c.tokenCount <= 100);
  });

  it('hard-splits a single token-less blob with no whitespace', () => {
    const chunks = chunkPages([{ pageNumber: 1, text: 'x'.repeat(5000) }], OPTS);
    assert.ok(chunks.length > 1);
    for (const c of chunks) assert.ok(c.tokenCount <= 100);
  });
});

describe('chunkPages: overlap', () => {
  const chunks = chunkPages([page(1, 1, 200)], OPTS);

  it('repeats the tail of each chunk at the start of the next', () => {
    for (let i = 1; i < chunks.length; i++) {
      const prev = ids(chunks[i - 1] as RawChunk);
      const cur = ids(chunks[i] as RawChunk);
      const shared = prev.filter((n) => cur.includes(n));
      assert.ok(shared.length > 0, `chunk ${i} has no overlap with chunk ${i - 1}`);
      assert.deepEqual(shared, prev.slice(-shared.length), 'overlap must be the previous chunk tail');
      assert.deepEqual(shared, cur.slice(0, shared.length), 'overlap must be the next chunk head');
    }
  });

  it('keeps overlap within the configured token budget', () => {
    for (let i = 1; i < chunks.length; i++) {
      const prev = ids(chunks[i - 1] as RawChunk);
      const shared = ids(chunks[i] as RawChunk).filter((n) => prev.includes(n));
      assert.ok(estimateTokens(shared.map(sentence).join(' ')) <= 30);
    }
  });

  it('always advances: later chunks contain new sentences', () => {
    for (let i = 1; i < chunks.length; i++) {
      const prevMax = Math.max(...ids(chunks[i - 1] as RawChunk));
      assert.ok(Math.max(...ids(chunks[i] as RawChunk)) > prevMax);
    }
  });

  it('produces no overlap when overlapTokens is 0', () => {
    const none = chunkPages([page(1, 1, 100)], { targetTokens: 100, overlapTokens: 0 });
    for (let i = 1; i < none.length; i++) {
      const prev = new Set(ids(none[i - 1] as RawChunk));
      assert.ok(ids(none[i] as RawChunk).every((n) => !prev.has(n)));
    }
  });
});

describe('chunkPages: page references', () => {
  it('assigns pageNumber = pageEnd for chunks inside one page', () => {
    // 20 sentences per page, but chunks hold ~7, so several chunks sit fully inside a page.
    const chunks = chunkPages([page(1, 1, 20), page(2, 21, 40), page(3, 41, 60)], OPTS);
    const single = chunks.filter((c) => c.pageNumber === c.pageEnd);
    assert.ok(single.length > 0);
  });

  it('records the exact page range for each chunk (verified against sentence ownership)', () => {
    const owner = (n: number): number => (n <= 20 ? 1 : n <= 40 ? 2 : 3);
    const chunks = chunkPages([page(1, 1, 20), page(2, 21, 40), page(3, 41, 60)], OPTS);
    for (const c of chunks) {
      const owners = ids(c).map(owner);
      assert.equal(c.pageNumber, Math.min(...owners), `chunk ${c.chunkIndex} pageNumber`);
      assert.equal(c.pageEnd, Math.max(...owners), `chunk ${c.chunkIndex} pageEnd`);
    }
  });

  it('marks chunks that straddle a page boundary with pageEnd > pageNumber', () => {
    const chunks = chunkPages([page(1, 1, 20), page(2, 21, 40)], OPTS);
    const crossing = chunks.filter((c) => ids(c).includes(20) && ids(c).includes(21));
    assert.ok(crossing.length >= 1);
    for (const c of crossing) {
      assert.equal(c.pageNumber, 1);
      assert.equal(c.pageEnd, 2);
    }
  });

  it('page ranges never go backwards across chunks', () => {
    const chunks = chunkPages([page(1, 1, 40), page(2, 41, 80), page(3, 81, 120)], OPTS);
    for (let i = 1; i < chunks.length; i++) {
      assert.ok((chunks[i] as RawChunk).pageNumber >= (chunks[i - 1] as RawChunk).pageNumber);
      assert.ok((chunks[i] as RawChunk).pageEnd >= (chunks[i - 1] as RawChunk).pageEnd);
    }
  });

  it('keeps original page numbers when pages are skipped or blank', () => {
    const chunks = chunkPages(
      [page(3, 1, 4), { pageNumber: 4, text: '   ' }, page(7, 5, 8)],
      { targetTokens: 1000, overlapTokens: 0 },
    );
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0]?.pageNumber, 3);
    assert.equal(chunks[0]?.pageEnd, 7);
  });

  it('orders by pageNumber even if input pages are shuffled', () => {
    const chunks = chunkPages([page(2, 21, 40), page(1, 1, 20)], OPTS);
    assert.equal(chunks[0]?.pageNumber, 1);
    assert.equal(ids(chunks[0] as RawChunk)[0], 1);
  });

  it('separates pages with a blank line when a chunk spans them', () => {
    const [c] = chunkPages([page(1, 1, 2), page(2, 3, 4)], { targetTokens: 1000, overlapTokens: 0 });
    assert.match(c?.text ?? '', /online\.\n\nSentence number 0003/);
  });
});
