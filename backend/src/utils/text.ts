/** Normalise extracted text: strip NULs, unify newlines, trim line ends, cap blank runs. */
export function normalizeText(raw: string): string {
  return raw
    .replace(/\0/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const countNonWhitespace = (text: string): number => text.replace(/\s/g, '').length;
