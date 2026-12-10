import { connect, Index, type Connection, type Table } from '@lancedb/lancedb';
import * as arrow from 'apache-arrow';
import { logger } from '../utils/logger';
import { VectorError } from '../utils/vectorErrors';

export interface LanceStoreOptions {
  /** Local directory, or s3://, gs://, az:// URI. */
  uri: string;
  tableName: string;
  /** Vector size; must match the embedding model. Fixed into the table schema at creation. */
  dimensions: number;
}

export interface LanceStore {
  readonly dimensions: number;
  readonly tableName: string;
  /**
   * Open the vector table. Returns null if it does not exist and `create` is false.
   * Throws VectorError for connection failures and for a table whose vector size differs from `dimensions`.
   */
  getTable(opts?: { create?: boolean }): Promise<Table | null>;
  close(): void;
}

/** Row layout of the vector table. `vector` is a fixed-size float32 list sized to the embedding model. */
export function buildVectorSchema(dimensions: number): arrow.Schema {
  const str = (name: string) => new arrow.Field(name, new arrow.Utf8(), false);
  const int = (name: string) => new arrow.Field(name, new arrow.Int32(), false);
  return new arrow.Schema([
    str('id'),
    str('chunkId'),
    str('documentId'),
    str('userId'),
    int('documentVersion'),
    int('chunkIndex'),
    int('pageNumber'),
    int('pageEnd'),
    str('content'),
    new arrow.Field(
      'vector',
      new arrow.FixedSizeList(dimensions, new arrow.Field('item', new arrow.Float32(), true)),
      false,
    ),
  ]);
}

function tableVectorSize(schema: arrow.Schema): number | undefined {
  const type = schema.fields.find((f) => f.name === 'vector')?.type;
  return type instanceof arrow.FixedSizeList ? type.listSize : undefined;
}

export function createLanceStore(opts: LanceStoreOptions): LanceStore {
  let connection: Promise<Connection> | undefined;
  let verified: Promise<Table> | undefined;

  const unavailable = (err: unknown): VectorError => {
    logger.error('LanceDB error', err);
    return new VectorError('VECTOR_STORE_UNAVAILABLE', 'Vector store is unavailable');
  };

  const getConnection = (): Promise<Connection> => {
    // Memoised, but a failed attempt is forgotten so the next request can retry.
    connection ??= connect(opts.uri).catch((err: unknown) => {
      connection = undefined;
      throw unavailable(err);
    });
    return connection;
  };

  async function openVerified(db: Connection, create: boolean): Promise<Table | null> {
    const exists = (await db.tableNames()).includes(opts.tableName);
    if (!exists && !create) return null;

    const table = exists
      ? await db.openTable(opts.tableName)
      : await db.createTable(opts.tableName, [], { schema: buildVectorSchema(opts.dimensions), existOk: true });

    const actual = tableVectorSize(await table.schema());
    if (actual !== opts.dimensions) {
      throw new VectorError(
        'VECTOR_DIMENSION_MISMATCH',
        `Vector table "${opts.tableName}" stores ${actual ?? 'unknown'}-dimensional vectors but the configured embedding model uses ${opts.dimensions}. ` +
          'Re-index documents into a new table (see README: changing embedding models).',
        500,
      );
    }
    return table;
  }

  return {
    dimensions: opts.dimensions,
    tableName: opts.tableName,
    async getTable({ create = false } = {}) {
      if (verified) return verified;
      try {
        const table = await openVerified(await getConnection(), create);
        if (table) verified = Promise.resolve(table);
        return table;
      } catch (err) {
        if (err instanceof VectorError) throw err;
        connection = undefined;
        throw unavailable(err);
      }
    },
    close() {
      verified = undefined;
      void connection?.then((c) => c.close()).catch(() => undefined);
      connection = undefined;
    },
  };
}

/**
 * Best-effort index maintenance (an optimisation, never required for correctness):
 *  - BTREE scalar indexes on the filter columns, so prefiltering stays fast as the table grows.
 *  - An IVF_PQ vector index (cosine) once the table is big enough to benefit; smaller tables use exact search.
 */
export async function ensureIndexes(table: Table, vectorIndexMinRows: number): Promise<void> {
  try {
    const existing = new Set((await table.listIndices()).map((i) => i.columns.join(',')));
    for (const column of ['userId', 'documentId']) {
      if (!existing.has(column)) await table.createIndex(column, { config: Index.btree() });
    }
    if (!existing.has('vector') && (await table.countRows()) >= vectorIndexMinRows) {
      await table.createIndex('vector', { config: Index.ivfPq({ distanceType: 'cosine' }) });
      logger.info('Created IVF_PQ vector index on chunk vectors');
    }
  } catch (err) {
    logger.warn('Index maintenance failed (search still works, possibly slower)', err);
  }
}
