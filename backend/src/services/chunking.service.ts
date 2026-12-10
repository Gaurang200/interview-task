import { estimateTokens } from '../utils/tokens';

export const DEFAULT_TARGET_TOKENS = 800;
export const DEFAULT_OVERLAP_TOKENS = 150;

export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
  countTokens?: (text: string) => number;
}

export interface PageInput {
  pageNumber: number;
  text: string;
}

export interface RawChunk {
  chunkIndex: number;
  text: string;
  tokenCount: number;
  /** First page that contributes text to this chunk (may be overlap carried from the previous chunk). */
  pageNumber: number;
  /** Last page that contributes text to this chunk. Equals pageNumber for single-page chunks. */
  pageEnd: number;
}

/** Smallest indivisible piece of text (a sentence, or a fragment of an over-long one). */
interface Unit {
  text: string;
  page: number;
  tokens: number;
}

const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
const ABBREVIATION_END = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No|Inc|Ltd|Co)\.\s*$/i;

/** Sentence segmentation that does not break after common abbreviations ("Dr. Smith"). */
function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const { segment } of sentenceSegmenter.segment(text)) {
    const prev = out[out.length - 1];
    if (prev !== undefined && ABBREVIATION_END.test(prev)) out[out.length - 1] = prev + segment;
    else out.push(segment);
  }
  return out;
}

/** Last resort for text with no usable sentence boundaries (e.g. huge unpunctuated runs): split on words. */
function splitOversize(text: string, maxTokens: number, count: (s: string) => number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const word of text.split(/(?<=\s)/)) {
    if (current && count(current + word) > maxTokens) {
      pieces.push(current);
      current = '';
    }
    // A single "word" longer than the limit (no whitespace at all): hard-cut it by characters.
    let rest = word;
    while (count(rest) > maxTokens) {
      const cut = Math.max(1, Math.floor(rest.length * (maxTokens / count(rest))));
      pieces.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current += rest;
  }
  if (current) pieces.push(current);
  return pieces;
}

function toUnits(pages: PageInput[], target: number, count: (s: string) => number): Unit[] {
  const units: Unit[] = [];
  const ordered = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  for (const { pageNumber, text } of ordered) {
    const body = text.trim();
    if (!body) continue;
    const sentences = splitSentences(body);
    sentences.forEach((sentence, i) => {
      // Page (and paragraph) breaks are preserved when chunks cross a page boundary.
      const piece = i === sentences.length - 1 ? `${sentence.trimEnd()}\n\n` : sentence;
      const parts = count(piece) > target ? splitOversize(piece, target, count) : [piece];
      for (const part of parts) units.push({ text: part, page: pageNumber, tokens: count(part) });
    });
  }
  return units;
}

/** Whole trailing units totalling at most `maxTokens`: the overlap carried into the next chunk. */
function overlapTail(body: Unit[], maxTokens: number): Unit[] {
  const tail: Unit[] = [];
  let tokens = 0;
  for (let i = body.length - 1; i >= 0; i--) {
    const unit = body[i] as Unit;
    if (tokens + unit.tokens > maxTokens) break;
    tail.unshift(unit);
    tokens += unit.tokens;
  }
  return tail;
}

/**
 * Split page texts into overlapping, sentence-aligned chunks.
 *
 * - Chunks hold whole sentences and are packed up to `targetTokens`.
 * - Each chunk starts with up to `overlapTokens` of trailing sentences from the previous chunk.
 * - Every chunk records the page range of the text it contains, for citations.
 *
 * Pure function: it knows nothing about users or documents, so it cannot mix them.
 */
export function chunkPages(pages: PageInput[], options: ChunkOptions = {}): RawChunk[] {
  const target = options.targetTokens ?? DEFAULT_TARGET_TOKENS;
  const overlap = options.overlapTokens ?? DEFAULT_OVERLAP_TOKENS;
  const count = options.countTokens ?? estimateTokens;
  if (!(target > 0)) throw new RangeError('targetTokens must be positive');
  if (!(overlap >= 0 && overlap < target)) throw new RangeError('overlapTokens must be >= 0 and < targetTokens');

  const units = toUnits(pages, target, count);
  const chunks: RawChunk[] = [];
  let carried: Unit[] = [];
  let next = 0; // index of the first unit not yet placed in any chunk

  while (next < units.length) {
    const body = [...carried];
    let tokens = body.reduce((sum, u) => sum + u.tokens, 0);

    // Drop overlap from the front until at least the next new unit fits (guarantees progress).
    while (body.length > 0 && tokens + (units[next] as Unit).tokens > target) {
      tokens -= (body.shift() as Unit).tokens;
    }
    while (next < units.length && tokens + (units[next] as Unit).tokens <= target) {
      const unit = units[next++] as Unit;
      body.push(unit);
      tokens += unit.tokens;
    }

    const text = body.map((u) => u.text).join('').trim();
    chunks.push({
      chunkIndex: chunks.length,
      text,
      tokenCount: count(text),
      pageNumber: (body[0] as Unit).page,
      pageEnd: (body[body.length - 1] as Unit).page,
    });
    carried = overlapTail(body, overlap);
  }
  return chunks;
}
