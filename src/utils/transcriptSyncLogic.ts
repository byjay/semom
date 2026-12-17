import type { MeetingMemo, TranscriptTurn } from '../types/meeting';

export interface TranscriptSyncMatch {
  turnId: string;
  turnIndex: number;
  timestamp: string;
  seconds: number;
  speakerName: string;
  company: string;
  score: number;
  matchSource: 'explicit_timestamp' | 'semantic_similarity' | 'fallback';
}

export interface SummaryAnchorRef {
  kind: 'summary' | 'takeaway' | 'discussion' | 'action';
  key: string;
  label: string;
  match: TranscriptSyncMatch | null;
}

export interface SummarySyncIndex {
  executiveSentences: Array<{
    key: string;
    text: string;
    match: TranscriptSyncMatch | null;
  }>;
  takeaways: Array<{
    key: string;
    index: number;
    text: string;
    match: TranscriptSyncMatch | null;
  }>;
  discussionsById: Record<string, TranscriptSyncMatch | null>;
  actionsById: Record<string, TranscriptSyncMatch | null>;
  reverseTurnMap: Record<string, SummaryAnchorRef[]>;
}

/**
 * Parses timestamps such as "00:18", "01:24", "1:02:15", "[02:30]", or "42.5s" into seconds.
 * Returns -1 when input cannot be parsed as a valid timestamp.
 */
export function parseTimestampToSeconds(raw: string | undefined | null): number {
  const cleaned = (raw || '')
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .replace(/^\(+|\)+$/g, '')
    .trim();
  if (!cleaned) return -1;

  const secSuffix = /^(\d+(?:\.\d+)?)\s*s$/i.exec(cleaned);
  if (secSuffix) {
    const val = Number(secSuffix[1]);
    return Number.isFinite(val) && val >= 0 ? val : -1;
  }

  const parts = cleaned.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return -1;
  }

  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return -1;
}

export function formatSecondsToTimestamp(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0
    ? Math.floor(totalSeconds)
    : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
  }
  return `${pad2(mins)}:${pad2(secs)}`;
}

export function extractInlineTimestamp(text: string | undefined | null): string | null {
  const value = (text || '').trim();
  if (!value) return null;
  const bracketed = /[\[(](\d{1,2}:\d{2}(?::\d{2})?)[\])]/.exec(value);
  if (bracketed) return bracketed[1];
  const bare = /\b(\d{1,2}:\d{2}(?::\d{2})?)\b/.exec(value);
  return bare ? bare[1] : null;
}

const TOKEN_STOPWORDS = new Set([
  '그리고',
  '하지만',
  '또한',
  '대한',
  '관련',
  '검토',
  '회의',
  '논의',
  '진행',
  '요청',
  '확인',
  '사항',
  '예정',
  '필요',
  '핵심결정',
  '일정',
  '기술',
  '리스크',
  '담당',
  '마감',
  '보완',
  '사양',
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
]);

function normalizeForTokens(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/\[[^\]]{1,20}\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSearchTokens(input: string): string[] {
  const norm = normalizeForTokens(input);
  if (!norm) return [];
  const rawWords = norm.split(' ').filter((w) => w.length >= 2 && !TOKEN_STOPWORDS.has(w));
  const tokens = new Set<string>(rawWords);

  // Add Korean 2-char morphological prefixes/bigrams to match inflected stems (e.g. '도면을'/'도면이' -> '도면')
  for (const word of rawWords) {
    if (word.length >= 3 && /[가-힣]/.test(word)) {
      tokens.add(word.slice(0, 2));
      for (let i = 0; i <= word.length - 2; i += 1) {
        const bg = word.slice(i, i + 2);
        if (!TOKEN_STOPWORDS.has(bg)) tokens.add(bg);
      }
    }
  }
  return Array.from(tokens);
}

function findClosestTurnBySeconds(
  targetSec: number,
  transcript: TranscriptTurn[]
): { turn: TranscriptTurn; index: number; turnSec: number } | null {
  if (transcript.length === 0 || targetSec < 0) return null;

  let bestIdx = 0;
  let bestTurnSec = Math.max(0, parseTimestampToSeconds(transcript[0].timestamp));
  let bestDiff = Math.abs(bestTurnSec - targetSec);

  for (let i = 1; i < transcript.length; i += 1) {
    const parsed = parseTimestampToSeconds(transcript[i].timestamp);
    const turnSec = parsed >= 0 ? parsed : i * 12;
    const diff = Math.abs(turnSec - targetSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
      bestTurnSec = turnSec;
    }
  }

  return {
    turn: transcript[bestIdx],
    index: bestIdx,
    turnSec: bestTurnSec,
  };
}

export function matchTextToBestTranscriptTurn(
  queryText: string,
  transcript: TranscriptTurn[],
  preferredTimestamp?: string
): TranscriptSyncMatch | null {
  if (!transcript || transcript.length === 0) return null;

  const explicitTs =
    (preferredTimestamp || '').trim() || extractInlineTimestamp(queryText) || '';
  if (explicitTs) {
    const targetSec = parseTimestampToSeconds(explicitTs);
    if (targetSec >= 0) {
      const closest = findClosestTurnBySeconds(targetSec, transcript);
      if (closest) {
        return {
          turnId: closest.turn.id,
          turnIndex: closest.index,
          timestamp: closest.turn.timestamp || formatSecondsToTimestamp(closest.turnSec),
          seconds: closest.turnSec,
          speakerName: closest.turn.speakerName,
          company: closest.turn.company,
          score: 100,
          matchSource: 'explicit_timestamp',
        };
      }
    }
  }

  const queryTokens = extractSearchTokens(queryText);
  if (queryTokens.length === 0) {
    const first = transcript[0];
    const sec = Math.max(0, parseTimestampToSeconds(first.timestamp));
    return {
      turnId: first.id,
      turnIndex: 0,
      timestamp: first.timestamp || '00:00',
      seconds: sec,
      speakerName: first.speakerName,
      company: first.company,
      score: 0,
      matchSource: 'fallback',
    };
  }

  let bestIndex = 0;
  let bestScore = -1;

  for (let i = 0; i < transcript.length; i += 1) {
    const turn = transcript[i];
    const searchable = normalizeForTokens(
      `${turn.speakerName} ${turn.company} ${turn.text}`
    );
    const turnTextLower = turn.text.toLowerCase();
    let score = 0;

    for (const token of queryTokens) {
      if (searchable.includes(token)) {
        // Long exact words and numeric codes weigh more than short 2-char bigrams
        const weight = /\d/.test(token) ? 4 : token.length >= 3 ? 3 : 1.2;
        score += weight;
        if (turnTextLower.includes(token)) {
          score += 0.8;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  const chosen = transcript[bestIndex];
  const parsedSec = parseTimestampToSeconds(chosen.timestamp);
  const seconds = parsedSec >= 0 ? parsedSec : bestIndex * 12;

  return {
    turnId: chosen.id,
    turnIndex: bestIndex,
    timestamp: chosen.timestamp || formatSecondsToTimestamp(seconds),
    seconds,
    speakerName: chosen.speakerName,
    company: chosen.company,
    score: Math.max(0, Number(bestScore.toFixed(2))),
    matchSource: bestScore > 0 ? 'semantic_similarity' : 'fallback',
  };
}

export function splitExecutiveSummarySentences(summary: string): string[] {
  const cleaned = (summary || '').trim();
  if (!cleaned) return [];

  // Split by sentence terminators followed by space/newline while keeping decimal numbers/dates intact
  const parts = cleaned
    .split(/(?<=[.!?])\s+(?=[가-힣A-Za-z0-9\[("'])/)
    .map((s) => s.trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : [cleaned];
}

export function buildSummarySyncLinks(memo: MeetingMemo): SummarySyncIndex {
  const reverseTurnMap: Record<string, SummaryAnchorRef[]> = {};
  const addReverse = (ref: SummaryAnchorRef) => {
    if (!ref.match) return;
    if (!reverseTurnMap[ref.match.turnId]) {
      reverseTurnMap[ref.match.turnId] = [];
    }
    reverseTurnMap[ref.match.turnId].push(ref);
  };

  const sentences = splitExecutiveSummarySentences(memo.executiveSummary);
  const executiveSentences = sentences.map((sentence, idx) => {
    const key = `summary-${idx}`;
    const match = matchTextToBestTranscriptTurn(sentence, memo.transcript);
    addReverse({
      kind: 'summary',
      key,
      label: sentence,
      match,
    });
    return { key, text: sentence, match };
  });

  const takeaways = memo.keyTakeaways.map((text, idx) => {
    const key = `takeaway-${idx}`;
    const preferredTs = memo.takeawayTimestamps?.[idx];
    const match = matchTextToBestTranscriptTurn(
      text,
      memo.transcript,
      preferredTs
    );
    addReverse({
      kind: 'takeaway',
      key,
      label: text,
      match,
    });
    return { key, index: idx, text, match };
  });

  const discussionsById: Record<string, TranscriptSyncMatch | null> = {};
  for (const disc of memo.discussions) {
    const combinedQuery = [
      disc.text,
      disc.ownerCompany || '',
      ...(disc.subLines || []),
    ].join(' ');
    const match = matchTextToBestTranscriptTurn(
      combinedQuery,
      memo.transcript,
      disc.sourceTimestamp
    );
    discussionsById[disc.id] = match;
    addReverse({
      kind: 'discussion',
      key: `discussion-${disc.id}`,
      label: disc.text,
      match,
    });
  }

  const actionsById: Record<string, TranscriptSyncMatch | null> = {};
  for (const act of memo.actionItems) {
    const combinedQuery = `${act.company} ${act.assignee} ${act.task} ${act.dueDate}`;
    const match = matchTextToBestTranscriptTurn(
      combinedQuery,
      memo.transcript,
      act.sourceTimestamp
    );
    actionsById[act.id] = match;
    addReverse({
      kind: 'action',
      key: `action-${act.id}`,
      label: act.task,
      match,
    });
  }

  return {
    executiveSentences,
    takeaways,
    discussionsById,
    actionsById,
    reverseTurnMap,
  };
}

export function findActiveTranscriptTurnId(
  transcript: TranscriptTurn[],
  currentTimeSec: number
): string | null {
  if (!transcript || transcript.length === 0) return null;
  if (!Number.isFinite(currentTimeSec) || currentTimeSec < 0) {
    return transcript[0].id;
  }

  let activeId = transcript[0].id;
  for (let i = 0; i < transcript.length; i += 1) {
    const parsed = parseTimestampToSeconds(transcript[i].timestamp);
    const startSec = parsed >= 0 ? parsed : i * 12;
    if (startSec <= currentTimeSec + 0.35) {
      activeId = transcript[i].id;
    } else {
      break;
    }
  }
  return activeId;
}

export function buildFallbackWaveformPeaks(
  transcript: TranscriptTurn[],
  barCount = 64
): number[] {
  const safeCount = Math.max(16, barCount);
  if (!transcript || transcript.length === 0) {
    return Array.from({ length: safeCount }, () => 0.18);
  }

  const peaks: number[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const turnIdx = Math.min(
      transcript.length - 1,
      Math.floor((i / safeCount) * transcript.length)
    );
    const turn = transcript[turnIdx];
    const lenFactor = Math.min(1, Math.max(0.25, turn.text.length / 80));
    const waveMod = 0.2 + 0.25 * Math.abs(Math.sin(i * 0.75 + turnIdx * 1.3));
    const amp = Math.min(0.98, Math.max(0.18, lenFactor * 0.7 + waveMod * 0.45));
    peaks.push(Number(amp.toFixed(2)));
  }
  return peaks;
}
