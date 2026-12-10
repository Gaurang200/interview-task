import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { VectorError } from '../utils/vectorErrors';
import { createEmbeddingService, type EmbeddingConfig } from './embedding.service';

const vec = (dim: number, seed = 1) => Array.from({ length: dim }, (_, i) => (i + seed) / 100);
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const okBody = (n: number, dim: number) => ({ data: Array.from({ length: n }, (_, index) => ({ index, embedding: vec(dim, index) })) });

function make(fetchImpl: typeof fetch, overrides: Partial<EmbeddingConfig> = {}) {
  return createEmbeddingService({
    baseUrl: 'http://embeddings.test/v1/',
    apiKey: 'key',
    model: 'test-model',
    dimensions: 8,
    batchSize: 2,
    timeoutMs: 1000,
    maxRetries: 2,
    fetchImpl,
    ...overrides,
  });
}
const code = (c: string) => (e: unknown) => e instanceof VectorError && e.code === c;

describe('embedding service', () => {
  it('embeds texts in batches and keeps input order', async () => {
    const sizes: number[] = [];
    const svc = make((async (_url: unknown, init: RequestInit) => {
      const input = JSON.parse(String(init.body)).input as string[];
      sizes.push(input.length);
      // return out of order to prove ordering is restored by `index`
      const body = okBody(input.length, 8);
      body.data.reverse();
      return jsonResponse(body);
    }) as typeof fetch);
    const out = await svc.embedTexts(['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(sizes, [2, 2, 1]);
    assert.equal(out.length, 5);
    assert.deepEqual(out[0], vec(8, 0));
    assert.deepEqual(out[1], vec(8, 1));
  });

  it('sends model, auth header and normalised URL', async () => {
    let seen: { url: string; auth: string; body: { model: string } } | undefined;
    const svc = make((async (url: string, init: RequestInit) => {
      seen = { url, auth: (init.headers as Record<string, string>).authorization!, body: JSON.parse(String(init.body)) };
      return jsonResponse(okBody(1, 8));
    }) as typeof fetch);
    await svc.embedQuery('hello');
    assert.equal(seen?.url, 'http://embeddings.test/v1/embeddings');
    assert.equal(seen?.auth, 'Bearer key');
    assert.equal(seen?.body.model, 'test-model');
  });

  it('retries transient failures (503) and then succeeds', async () => {
    let calls = 0;
    const svc = make((async () => (++calls < 3 ? jsonResponse({}, 503) : jsonResponse(okBody(1, 8)))) as typeof fetch);
    assert.equal((await svc.embedQuery('x')).length, 8);
    assert.equal(calls, 3);
  });

  it('does not retry client errors (401) and reports EMBEDDING_PROVIDER_ERROR', async () => {
    let calls = 0;
    const svc = make((async () => (calls++, jsonResponse({}, 401))) as typeof fetch);
    await assert.rejects(svc.embedQuery('x'), code('EMBEDDING_PROVIDER_ERROR'));
    assert.equal(calls, 1);
  });

  it('gives up after retries on persistent failures', async () => {
    const svc = make((async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch);
    await assert.rejects(svc.embedQuery('x'), code('EMBEDDING_PROVIDER_ERROR'));
  });

  it('fails clearly when no API key is configured, without calling the network', async () => {
    let called = false;
    const svc = make((async () => ((called = true), jsonResponse({}))) as typeof fetch, { apiKey: undefined });
    await assert.rejects(svc.embedQuery('x'), code('EMBEDDING_NOT_CONFIGURED'));
    assert.equal(called, false);
  });

  it('rejects vectors whose dimension differs from EMBEDDING_DIMENSIONS', async () => {
    const svc = make((async () => jsonResponse(okBody(1, 5))) as typeof fetch);
    await assert.rejects(svc.embedQuery('x'), (e: unknown) => code('EMBEDDING_DIMENSION_MISMATCH')(e) && /5-dimensional.*8/.test((e as Error).message));
  });

  it('rejects a response with the wrong number of vectors or non-numeric values', async () => {
    await assert.rejects(make((async () => jsonResponse(okBody(1, 8))) as typeof fetch).embedTexts(['a', 'b']), code('EMBEDDING_PROVIDER_ERROR'));
    await assert.rejects(
      make((async () => jsonResponse({ data: [{ index: 0, embedding: ['a', 'b'] }] })) as typeof fetch).embedQuery('x'),
      code('EMBEDDING_PROVIDER_ERROR'),
    );
  });

  it('refuses to embed empty text', async () => {
    const svc = make((async () => jsonResponse(okBody(1, 8))) as typeof fetch);
    await assert.rejects(svc.embedTexts(['ok', '  ']), RangeError);
  });
});
