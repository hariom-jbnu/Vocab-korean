/**
 * Anki fields and many exported spreadsheets carry HTML: line breaks as <br>,
 * bold words, &nbsp; and [sound:...] tags. Cards here are plain text, so this
 * turns a field into one clean line. It never builds DOM nodes (it runs on the
 * server too); the result is shown as text, so leftover markup is harmless.
 */

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  times: '×',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED[code.toLowerCase()] ?? m;
  });
}

/** True when text has tags or entities that a spreadsheet would not contain by accident. */
export function looksLikeHtml(s: string): boolean {
  return /<\/?(br|div|span|b|i|u|p|font|img|ruby|rt|rp|sup|sub|strong|em|li|ul|ol|hr)\b[^>]*>|&(nbsp|amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/i.test(s);
}

/**
 * Picture file names from <img src="..."> tags, in order. Anki keeps the
 * plain file name in src; entities are decoded, and a %-encoded name is
 * offered in both spellings so the caller can match either.
 */
export function imageRefs(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const src = decodeEntities((m[1] ?? m[2] ?? m[3] ?? '').trim());
    if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) continue; // http:, data: … are not package files
    out.push(src);
    try {
      const plain = decodeURIComponent(src);
      if (plain !== src) out.push(plain);
    } catch {
      /* not %-encoded */
    }
  }
  return out;
}

/** Sound file names referenced by [sound:...] tags, in order. */
export function soundRefs(s: string): string[] {
  return [...s.matchAll(/\[sound:([^\]]+)\]/g)].map((m) => m[1].trim());
}

/**
 * One line of plain text. Separate lines (<br>, <div>, <p>, <li>) are joined
 * with "; ", which the answer checker already treats as "either is right".
 * Cloze deletions keep their answer: {{c1::물::water}} becomes 물.
 */
export function fieldToText(s: string, opts: { html?: boolean } = {}): string {
  let t = s.replace(/\[sound:[^\]]*\]/g, ' ').replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '$1');
  if (opts.html ?? looksLikeHtml(t)) {
    t = t
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '')
      .replace(/<br\s*\/?>|<\/(div|p|li|tr|h[1-6])>|<hr\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '');
    t = decodeEntities(t);
  }
  return t
    .split(/\r?\n/)
    .map((line) => line.replace(/[\s ]+/g, ' ').trim())
    .filter(Boolean)
    .join('; ');
}
