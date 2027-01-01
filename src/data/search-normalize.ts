import ignoredTagPairsRaw from './ignored-tag-pairs.json';

export type MatchCombinator = 'AND' | 'OR';

const ignoredPairs = new Set<string>(
  (Array.isArray(ignoredTagPairsRaw) ? ignoredTagPairsRaw : [])
    .map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2) return '';
      const [a, b] = pair.map((s) => String(s).trim().toLowerCase());
      return a && b ? [a, b].sort().join('::') : '';
    })
    .filter(Boolean),
);

export function areTagsIgnoredAsSimilar(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (!x || !y || x === y) return false;
  return ignoredPairs.has([x, y].sort().join('::'));
}

/**
 * Normalizes punctuation/hyphens/underscores to spaces and collapses whitespace.
 */
export function normalizeText(input: string): string {
  return String(input ?? '')
    .toLowerCase()
    .replace(/[-_/]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Conservative plural -> singular folding for search tokens.
 * Avoids over-stemming short words or words explicitly flagged in ignored-tag-pairs.json.
 */
export function foldSingular(token: string, contextTags: string[] = []): string {
  const t = token.trim().toLowerCase();
  if (t.length <= 3) return t;

  let candidate = t;
  if (t.endsWith('ies') && t.length > 4) {
    candidate = `${t.slice(0, -3)}y`;
  } else if (/(ches|shes|xes|zes|sses)$/i.test(t) && t.length > 5) {
    candidate = t.slice(0, -2);
  } else if (t.endsWith('s') && !t.endsWith('ss')) {
    candidate = t.slice(0, -1);
  }

  if (candidate !== t && contextTags.some((tag) => areTagsIgnoredAsSimilar(t, tag))) {
    return t;
  }
  return candidate;
}

export function tokenizeQuery(query: string, contextTags: string[] = []): string[] {
  const norm = normalizeText(query);
  if (!norm) return [];
  const rawTokens = norm.split(' ').filter(Boolean);
  const expanded = new Set<string>();
  for (const tok of rawTokens) {
    expanded.add(tok);
    expanded.add(foldSingular(tok, contextTags));
  }
  return Array.from(expanded);
}
