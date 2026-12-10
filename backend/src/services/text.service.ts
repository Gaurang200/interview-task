import type { ExtractedPage, ExtractionSummary, PageMode } from '../types';
import { ExtractionError } from '../utils/ExtractionError';
import { countNonWhitespace, normalizeText } from '../utils/text';

/** Plain text has no pages; split into virtual pages of roughly this many characters. */
const VIRTUAL_PAGE_CHARS = 3000;

export interface TextExtractResult extends ExtractionSummary {
  pages: ExtractedPage[];
}

function decode(buf: Buffer, warnings: string[]): string {
  const body = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.subarray(3) : buf;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    warnings.push('File is not valid UTF-8; decoded as Windows-1252');
    return new TextDecoder('windows-1252').decode(body);
  }
}

/** Split on line boundaries where possible so a virtual page never cuts a line in half. */
function splitVirtual(text: string): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > VIRTUAL_PAGE_CHARS) {
    const nl = rest.lastIndexOf('\n', VIRTUAL_PAGE_CHARS);
    const cut = nl > VIRTUAL_PAGE_CHARS / 2 ? nl + 1 : VIRTUAL_PAGE_CHARS;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  chunks.push(rest);
  return chunks;
}

export const textService = {
  extract(buf: Buffer): TextExtractResult {
    const warnings: string[] = [];
    const decoded = decode(buf, warnings).replace(/\r\n?/g, '\n');

    // Form feed (\f) is the conventional page break in plain text.
    const hasFormFeed = decoded.includes('\f');
    const pageMode: PageMode = hasFormFeed ? 'form-feed' : 'virtual';
    const rawPages = hasFormFeed ? decoded.split('\f') : splitVirtual(decoded);

    const pages: ExtractedPage[] = rawPages.map((raw, i) => {
      const text = normalizeText(raw);
      return { pageNumber: i + 1, text, tables: [], charCount: countNonWhitespace(text) };
    });

    const charCount = pages.reduce((sum, p) => sum + p.charCount, 0);
    if (charCount === 0) throw new ExtractionError('EMPTY_DOCUMENT', 'Text file contains no readable text');

    return {
      method: 'txt',
      pageMode,
      pageCount: pages.length,
      charCount,
      tableCount: 0,
      emptyPages: pages.filter((p) => p.charCount === 0).map((p) => p.pageNumber),
      warnings,
      pages,
    };
  },
};
