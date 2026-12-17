import type { MeetingMemo } from '../types/meeting.ts';

export type TopicKeywordSource = 'ai' | 'custom' | 'auto';

export interface TopicKeywordItem {
  keyword: string;
  score: number;
  source: TopicKeywordSource;
  count: number;
}

const KOREAN_TRAILING_PARTICLES = [
  '으로부터',
  '로부터',
  '에서는',
  '에서도',
  '으로는',
  '으로도',
  '에서의',
  '에게는',
  '에게도',
  '까지도',
  '부터는',
  '이라는',
  '입니다',
  '습니다',
  '합니다',
  '됩니다',
  '입니다만',
  '에서',
  '에게',
  '으로',
  '까지',
  '부터',
  '처럼',
  '보다',
  '하고',
  '이며',
  '이고',
  '이나',
  '에는',
  '에도',
  '에의',
  '과는',
  '와는',
  '과는',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '에',
  '의',
  '도',
  '만',
  '과',
  '와',
  '로',
];

const STOPWORDS = new Set<string>([
  // Korean generic meeting / filler words
  '회의',
  '회의록',
  '내용',
  '안건',
  '사항',
  '부분',
  '관련',
  '대한',
  '위한',
  '통한',
  '통해',
  '위해',
  '대해',
  '경우',
  '정도',
  '때문',
  '이번',
  '다음',
  '현재',
  '기존',
  '전체',
  '기본',
  '기준',
  '추가',
  '확인',
  '검토',
  '진행',
  '예정',
  '완료',
  '처리',
  '공유',
  '전달',
  '요청',
  '작성',
  '정리',
  '논의',
  '협의',
  '말씀',
  '이야기',
  '부분들',
  '문제점',
  '필요',
  '가능',
  '불가',
  '미지정',
  '미입력',
  '미정',
  '화자',
  '참석자',
  '담당자',
  '작성자',
  '회사',
  '담당',
  '오늘',
  '내일',
  '모레',
  '어제',
  '지금',
  '여기',
  '저기',
  '우리',
  '저희',
  '그것',
  '이것',
  '저것',
  '무엇',
  '누구',
  '언제',
  '어디',
  '어떻게',
  '하나',
  '가지',
  '이상',
  '이하',
  '이내',
  '이후',
  '이전',
  '먼저',
  '우선',
  '다시',
  '계속',
  '바로',
  '모두',
  '각각',
  '기타',
  '일반',
  '핵심결정',
  '일정마감',
  '기술사양',
  '리스크보완',
  '담당확인',
  '실시간',
  '자막',
  '그리고',
  '하지만',
  '그래서',
  '또한',
  '또는',
  '및',
  '등',
  '수',
  '것',
  '거',
  '점',
  '건',
  '명',
  // English generic filler words
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'will',
  'have',
  'has',
  'are',
  'was',
  'were',
  'been',
  'into',
  'about',
  'meeting',
  'minutes',
  'topic',
  'action',
  'item',
  'items',
  'open',
  'close',
  'none',
  'note',
  'notes',
  'memo',
  'today',
  'tomorrow',
  'please',
  'check',
  'review',
  'update',
  'status',
]);

export function normalizeKeywordLabel(raw: string): string {
  return raw
    .replace(/^#+/, '')
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/[.,;:!?'"`~()[\]{}<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripKoreanParticles(token: string): string {
  // Only strip trailing particles from Korean words longer than 2 chars
  if (!/[가-힣]/.test(token)) return token;
  let current = token;
  for (const suffix of KOREAN_TRAILING_PARTICLES) {
    if (current.length > suffix.length + 1 && current.endsWith(suffix)) {
      current = current.slice(0, current.length - suffix.length);
      break;
    }
  }
  return current;
}

function tokenizeWeightedText(rawText: string): string[] {
  if (!rawText || !rawText.trim()) return [];
  const cleaned = rawText
    // Remove timestamps like [00:14] or 00:14
    .replace(/\[?\b\d{1,2}:\d{2}(?::\d{2})?\b\]?/g, ' ')
    // Remove speaker labels like 화자 1: or [실시간 자막]
    .replace(/화자\s*\d+\s*[:：]?/g, ' ')
    .replace(/\[[^\]]+\]/g, ' ')
    // Remove dates & standalone numbers
    .replace(/\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b/g, ' ')
    .replace(/[^\p{L}\p{N}&+-]+/gu, ' ');

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const result: string[] = [];

  for (const rawTok of rawTokens) {
    // Strip leading/trailing punctuation symbols
    let tok = rawTok.replace(/^[+-]+|[+-]+$/g, '');
    if (!tok) continue;
    // Ignore purely numeric tokens or single characters
    if (/^\d+$/.test(tok) || tok.length < 2) continue;

    tok = stripKoreanParticles(tok);
    if (tok.length < 2) continue;

    const lower = tok.toLowerCase();
    if (STOPWORDS.has(lower)) continue;
    // Ignore Korean verbal endings / polite stems that slip through particle stripping
    if (
      /[가-힣]$/.test(tok) &&
      /(했다|한다|된다|였다|이다|해서|하여|하고|하며|되니|하니|하겠|되겠|드리겠|보겠|주겠|겠|드립|하십|바랍)$/.test(
        tok
      )
    ) {
      continue;
    }
    result.push(tok);
  }

  return result;
}

export function extractTopicKeywords(
  memo: MeetingMemo,
  options?: { maxTags?: number }
): TopicKeywordItem[] {
  const maxTags = Math.max(1, options?.maxTags ?? 8);
  const suppressedSet = new Set(
    (memo.suppressedTopicKeywords || []).map((k) => normalizeKeywordLabel(k).toLowerCase())
  );

  const buckets = new Map<
    string,
    {
      display: string;
      score: number;
      count: number;
      source: TopicKeywordSource;
      explicitPriority: number;
    }
  >();

  const upsertToken = (
    rawTerm: string,
    weight: number,
    source: TopicKeywordSource,
    explicitPriority = 0
  ) => {
    const cleaned = normalizeKeywordLabel(rawTerm);
    if (!cleaned || cleaned.length < 2 || cleaned.length > 28) return;
    const key = cleaned.toLowerCase();
    if (STOPWORDS.has(key) || suppressedSet.has(key)) return;
    if (/^\d+$/.test(cleaned)) return;

    const existing = buckets.get(key);
    if (existing) {
      existing.score += weight;
      existing.count += 1;
      if (source === 'ai' || source === 'custom') {
        existing.source = source;
        existing.explicitPriority = Math.max(
          existing.explicitPriority,
          explicitPriority
        );
        existing.display = cleaned;
      } else if (
        // Prefer mixed/uppercase acronym form (e.g., Sedms / WWDMS / CAD)
        /[A-Z]/.test(cleaned) &&
        !/[A-Z]/.test(existing.display)
      ) {
        existing.display = cleaned;
      }
      return;
    }

    buckets.set(key, {
      display: cleaned,
      score: weight,
      count: 1,
      source,
      explicitPriority,
    });
  };

  // 1. Seed with explicit AI/custom keywords on memo
  const explicitList = Array.isArray(memo.topicKeywords) ? memo.topicKeywords : [];
  explicitList.forEach((kw, idx) => {
    upsertToken(kw, 12 - idx * 0.4, 'ai', 100 - idx);
  });

  // 2. Project name (strong domain anchor)
  if (memo.projectName?.trim()) {
    upsertToken(memo.projectName.trim(), 9.5, 'auto');
  }

  // 3. Weighted section extraction
  const weightedSections: Array<{ text: string; weight: number }> = [
    { text: memo.topic || '', weight: 6.5 },
    ...(memo.keyTakeaways || []).map((t) => ({ text: t, weight: 3.6 })),
    ...(memo.discussions || []).map((d) => ({
      text: [d.text, ...(d.subLines || [])].join(' '),
      weight: d.isCritical ? 4.2 : 3.2,
    })),
    ...(memo.actionItems || []).map((a) => ({ text: a.task || '', weight: 2.6 })),
    { text: memo.executiveSummary || '', weight: 2.2 },
    { text: memo.reportConclusion || '', weight: 1.8 },
    ...(memo.transcript || []).map((t) => ({ text: t.text || '', weight: 1.3 })),
  ];

  // Include rawInputText if transcript isn't yet parsed (or as light reinforcement)
  if ((memo.transcript || []).length === 0 && memo.rawInputText?.trim()) {
    weightedSections.push({ text: memo.rawInputText, weight: 1.8 });
  }

  for (const sec of weightedSections) {
    if (!sec.text.trim()) continue;
    const tokens = tokenizeWeightedText(sec.text);
    // Avoid spamming score from repetitive lines in a single sentence
    const seenInSection = new Set<string>();
    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      const factor = seenInSection.has(lower) ? 0.35 : 1;
      seenInSection.add(lower);
      upsertToken(tok, sec.weight * factor, 'auto');
    }
  }

  // 4. Filter out weak 1-time noisy tokens if we already have rich content
  const candidates = Array.from(buckets.values());
  const hasSubstantialBody =
    Boolean(memo.topic?.trim()) ||
    memo.discussions.length > 0 ||
    memo.keyTakeaways.length > 0 ||
    memo.transcript.length > 0 ||
    Boolean(memo.rawInputText?.trim());

  if (!hasSubstantialBody && explicitList.length === 0 && !memo.projectName?.trim()) {
    return [];
  }

  // Remove strict substring duplicates when a compound keyword has >= 75% of the subtoken score
  candidates.sort((a, b) => {
    if (b.explicitPriority !== a.explicitPriority) {
      return b.explicitPriority - a.explicitPriority;
    }
    if (b.score !== a.score) return b.score - a.score;
    return b.count - a.count;
  });

  const selected: TopicKeywordItem[] = [];
  for (const cand of candidates) {
    const candLower = cand.display.toLowerCase();
    const isRedundantSubstring = selected.some((picked) => {
      const pickedLower = picked.keyword.toLowerCase();
      if (pickedLower === candLower) return true;
      if (cand.explicitPriority > 0) return false;
      return (
        (pickedLower.includes(candLower) || candLower.includes(pickedLower)) &&
        cand.score <= picked.score * 0.85
      );
    });
    if (isRedundantSubstring) continue;

    selected.push({
      keyword: cand.display,
      score: Math.round(cand.score * 10) / 10,
      source: cand.source,
      count: cand.count,
    });
    if (selected.length >= maxTags) break;
  }

  return selected;
}

export function doesTextMatchKeyword(
  text: string | undefined | null,
  keyword: string | undefined | null
): boolean {
  const kw = normalizeKeywordLabel(keyword || '').toLowerCase();
  if (!kw) return true;
  if (!text) return false;
  return text.toLowerCase().includes(kw);
}

export function addCustomTopicKeyword(
  memo: MeetingMemo,
  rawKeyword: string
): {
  topicKeywords: string[];
  suppressedTopicKeywords: string[];
} {
  const cleaned = normalizeKeywordLabel(rawKeyword);
  const existingExplicit = Array.isArray(memo.topicKeywords)
    ? [...memo.topicKeywords]
    : [];
  const existingSuppressed = Array.isArray(memo.suppressedTopicKeywords)
    ? [...memo.suppressedTopicKeywords]
    : [];

  if (!cleaned || cleaned.length < 2) {
    return {
      topicKeywords: existingExplicit,
      suppressedTopicKeywords: existingSuppressed,
    };
  }

  const cleanedLower = cleaned.toLowerCase();
  const nextSuppressed = existingSuppressed.filter(
    (item) => normalizeKeywordLabel(item).toLowerCase() !== cleanedLower
  );

  const alreadyExists = existingExplicit.some(
    (item) => normalizeKeywordLabel(item).toLowerCase() === cleanedLower
  );
  const nextExplicit = alreadyExists
    ? existingExplicit
    : [cleaned, ...existingExplicit];

  return {
    topicKeywords: nextExplicit,
    suppressedTopicKeywords: nextSuppressed,
  };
}

export function removeTopicKeywordFromMemo(
  memo: MeetingMemo,
  keywordToRemove: string
): {
  topicKeywords: string[];
  suppressedTopicKeywords: string[];
} {
  const targetLower = normalizeKeywordLabel(keywordToRemove).toLowerCase();
  const existingExplicit = Array.isArray(memo.topicKeywords)
    ? memo.topicKeywords
    : [];
  const existingSuppressed = Array.isArray(memo.suppressedTopicKeywords)
    ? memo.suppressedTopicKeywords
    : [];

  const nextExplicit = existingExplicit.filter(
    (item) => normalizeKeywordLabel(item).toLowerCase() !== targetLower
  );

  const alreadySuppressed = existingSuppressed.some(
    (item) => normalizeKeywordLabel(item).toLowerCase() === targetLower
  );
  const nextSuppressed =
    targetLower && !alreadySuppressed
      ? [...existingSuppressed, normalizeKeywordLabel(keywordToRemove)]
      : existingSuppressed;

  return {
    topicKeywords: nextExplicit,
    suppressedTopicKeywords: nextSuppressed,
  };
}

export function resetTopicKeywordsFromMemo(): {
  topicKeywords: undefined;
  suppressedTopicKeywords: undefined;
} {
  return {
    topicKeywords: undefined,
    suppressedTopicKeywords: undefined,
  };
}
