import type { DiscussionItem, DiscussionStatus } from '../types/meeting';

export interface MomAgendaTocItem {
  id: string;
  order: number;
  anchorId: string;
  title: string;
  fullText: string;
  status: DiscussionStatus;
  isCritical: boolean;
  subLineCount: number;
}

const MAX_TOC_TITLE_LENGTH = 30;

const LEADING_ORDER_PREFIX_RE = /^\s*(?:\d{1,2}[.)]\s+|[-•*]\s+)/;
const BRACKET_TAG_RE = /^\[([^\]]{1,16})\]\s*(.+)$/;

function truncateCleanly(text: string, maxLength: number): string {
  const chars = Array.from(text.trim());
  if (chars.length <= maxLength) {
    return chars.join('');
  }
  return `${chars.slice(0, Math.max(1, maxLength - 1)).join('').trimEnd()}…`;
}

/**
 * Extracts a concise, scannable heading from a MOM discussion row's text.
 * Preserves structured titles before ":", " - ", " — ", or first sentence clause,
 * and falls back gracefully when rows are long or blank.
 */
export function extractAgendaTocTitle(
  rawText: string | undefined | null,
  fallbackOrder = 1
): string {
  const normalized = String(rawText ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);

  if (!normalized) {
    return `주요 안건 ${fallbackOrder}`;
  }

  let working = normalized
    .replace(LEADING_ORDER_PREFIX_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!working) {
    return `주요 안건 ${fallbackOrder}`;
  }

  // Keep concise "[태그] 핵심제목" prefixes clean without losing tag context
  const bracketMatch = working.match(BRACKET_TAG_RE);
  const bracketPrefix = bracketMatch ? `[${bracketMatch[1].trim()}] ` : '';
  const bodyAfterBracket = bracketMatch ? bracketMatch[2].trim() : working;

  // Prefer explicit title separators such as "제목: 상세 설명", "제목 - 상세", "제목 — 상세"
  const separatorMatch = bodyAfterBracket.match(/^(.{2,30}?)(?:\s*:\s+|\s+[—–-]\s+)(.+)$/);
  if (separatorMatch && separatorMatch[1]) {
    const candidate = `${bracketPrefix}${separatorMatch[1].trim()}`;
    return truncateCleanly(candidate, MAX_TOC_TITLE_LENGTH);
  }

  // Prefer first sentence/clause when body is multi-sentence
  const sentenceEndIdx = bodyAfterBracket.search(/[.!?](?:\s|$)/);
  if (sentenceEndIdx >= 3) {
    const firstSentence = `${bracketPrefix}${bodyAfterBracket.slice(0, sentenceEndIdx).trim()}`;
    return truncateCleanly(firstSentence, MAX_TOC_TITLE_LENGTH);
  }

  working = `${bracketPrefix}${bodyAfterBracket}`;
  return truncateCleanly(working, MAX_TOC_TITLE_LENGTH);
}

export function buildMomAgendaAnchorId(
  rawId: string | undefined | null,
  index: number,
  usedIds: Set<string>
): string {
  const sanitized = String(rawId ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = sanitized ? `mom-agenda-${sanitized}` : `mom-agenda-row-${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

export function extractMomAgendaTocItems(
  discussions?: DiscussionItem[] | null
): MomAgendaTocItem[] {
  if (!Array.isArray(discussions) || discussions.length === 0) {
    return [];
  }

  const ordered = [...discussions].sort(
    (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
  );
  const usedIds = new Set<string>();

  return ordered.map((item, idx) => {
    const order = Number(item.order) > 0 ? Number(item.order) : idx + 1;
    const rawText = typeof item.text === 'string' ? item.text.trim() : '';
    const subLineCount = Array.isArray(item.subLines)
      ? item.subLines.filter((line) => typeof line === 'string' && line.trim().length > 0).length
      : 0;
    const status: DiscussionStatus =
      item.status === 'OPEN' || item.status === 'CLOSE' ? item.status : 'NONE';

    return {
      id: item.id || `row-${idx + 1}`,
      order,
      anchorId: buildMomAgendaAnchorId(item.id, idx, usedIds),
      title: extractAgendaTocTitle(rawText, order),
      fullText: rawText || `주요 안건 ${order}`,
      status,
      isCritical: Boolean(item.isCritical),
      subLineCount,
    };
  });
}
