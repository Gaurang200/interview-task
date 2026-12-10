import { PDFParse } from 'pdf-parse';
import { env } from '../config/env';
import type { ExtractedPage, ExtractionSummary } from '../types';
import { ExtractionError } from '../utils/ExtractionError';
import { countNonWhitespace, normalizeText } from '../utils/text';

/** Pages are parsed in batches so long documents never sit fully in memory. */
const BATCH_SIZE = 25;
/** A page with fewer non-whitespace chars than this is treated as having no text layer. */
const EMPTY_PAGE_CHARS = 10;
/** Whole-document thresholds for declaring a PDF "scanned". */
const MIN_AVG_CHARS_PER_PAGE = 30;
const MAX_EMPTY_PAGE_RATIO = 0.8;

export interface PdfExtractOptions {
  /** Receives each batch of pages as soon as it is parsed. If omitted, pages are returned in the result. */
  onBatch?: (pages: ExtractedPage[]) => Promise<void>;
  maxPages?: number;
  timeoutMs?: number;
}

export interface PdfExtractResult extends ExtractionSummary {
  pages: ExtractedPage[];
}

/** Decide whether page stats look like an image-only (scanned) document. */
export function looksScanned(pageCount: number, charCount: number, emptyPageCount: number): boolean {
  if (pageCount === 0) return false;
  return charCount / pageCount < MIN_AVG_CHARS_PER_PAGE || emptyPageCount / pageCount >= MAX_EMPTY_PAGE_RATIO;
}

function toExtractionError(err: unknown): ExtractionError {
  if (err instanceof ExtractionError) return err;
  const name = err instanceof Error ? err.name : '';
  if (name === 'PasswordException') {
    return new ExtractionError('ENCRYPTED_PDF', 'PDF is password-protected and cannot be processed');
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new ExtractionError('CORRUPT_PDF', `PDF is malformed or unreadable (${detail.slice(0, 120)})`);
}

async function parse(parser: PDFParse, opts: PdfExtractOptions): Promise<PdfExtractResult> {
  const maxPages = opts.maxPages ?? env.MAX_PDF_PAGES;
  const { total } = await parser.getInfo();

  if (total === 0) throw new ExtractionError('EMPTY_DOCUMENT', 'PDF contains no pages');
  if (total > maxPages) {
    throw new ExtractionError('TOO_MANY_PAGES', `PDF has ${total} pages; the limit is ${maxPages}`);
  }

  const collected: ExtractedPage[] = [];
  const emptyPages: number[] = [];
  const warnings: string[] = [];
  let charCount = 0;
  let tableCount = 0;

  for (let start = 1; start <= total; start += BATCH_SIZE) {
    const nums = Array.from({ length: Math.min(BATCH_SIZE, total - start + 1) }, (_, i) => start + i);

    const textResult = await parser.getText({ partial: nums });
    const textByPage = new Map(textResult.pages.map((p) => [p.num, p.text]));

    // Table detection is best-effort: a failure must not discard the page text.
    const tablesByPage = new Map<number, string[][][]>();
    try {
      const tableResult = await parser.getTable({ partial: nums });
      for (const p of tableResult.pages) tablesByPage.set(p.num, p.tables);
    } catch {
      warnings.push(`Table detection failed for pages ${nums[0]}-${nums[nums.length - 1]}`);
    }

    const batch: ExtractedPage[] = nums.map((pageNumber) => {
      const text = normalizeText(textByPage.get(pageNumber) ?? '');
      const tables = (tablesByPage.get(pageNumber) ?? []).map((t) => t.map((row) => row.map((c) => c.trim())));
      const chars = countNonWhitespace(text);
      if (chars < EMPTY_PAGE_CHARS) emptyPages.push(pageNumber);
      charCount += chars;
      tableCount += tables.length;
      return { pageNumber, text, tables, charCount: chars };
    });

    if (opts.onBatch) await opts.onBatch(batch);
    else collected.push(...batch);
  }

  if (looksScanned(total, charCount, emptyPages.length)) {
    throw new ExtractionError(
      'SCANNED_PDF',
      'PDF appears to be scanned (image-only) with little or no extractable text. OCR is not supported yet',
    );
  }
  if (emptyPages.length > 0) {
    warnings.push(`${emptyPages.length} page(s) have no extractable text (possibly scanned pages)`);
  }

  return {
    method: 'pdf',
    pageMode: 'native',
    pageCount: total,
    charCount,
    tableCount,
    emptyPages,
    warnings,
    pages: collected,
  };
}

export const pdfService = {
  /**
   * Extract per-page text and (ruled) tables from a PDF buffer.
   * Throws ExtractionError for encrypted, corrupt, scanned, empty, oversized or timed-out documents.
   */
  async extract(data: Buffer, opts: PdfExtractOptions = {}): Promise<PdfExtractResult> {
    const parser = new PDFParse({ data: new Uint8Array(data) });
    const timeoutMs = opts.timeoutMs ?? env.EXTRACTION_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new ExtractionError('TIMEOUT', `Extraction exceeded ${Math.round(timeoutMs / 1000)}s`)),
          timeoutMs,
        );
      });
      return await Promise.race([parse(parser, opts), timeout]);
    } catch (err) {
      throw toExtractionError(err);
    } finally {
      if (timer) clearTimeout(timer);
      await parser.destroy().catch(() => undefined);
    }
  },
};
