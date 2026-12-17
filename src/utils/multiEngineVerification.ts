import type {
  DualAsrDiffPair,
  DualAsrEngineResult,
  DualAsrEngineStatus,
  DualAsrVerificationSummary,
  MeetingLanguageCode,
  TripleAnalysisEngineSnapshot,
  TripleAnalysisEngineStatus,
  TripleAnalysisSummary,
} from '../types/meeting.ts';

export interface DualAsrCandidateInput {
  engineId: string;
  engineLabel: string;
  modelName: string;
  status: DualAsrEngineStatus;
  transcriptText?: string;
  filteredHallucinationCount?: number;
  durationMs?: number;
  groqSlotIndex?: number;
  detectedLanguage?: MeetingLanguageCode;
  rawDetectedLanguage?: string;
  error?: string;
  preferenceRank?: number;
}

export interface DualAsrVerificationResult {
  verifiedTranscript: string;
  selectedEngineId: string;
  selectedEngineLabel: string;
  groqSlotIndex?: number;
  filteredHallucinationCount: number;
  detectedLanguage?: MeetingLanguageCode;
  rawDetectedLanguage?: string;
  summary: DualAsrVerificationSummary;
}

export interface TripleAnalysisCandidateInput {
  engineId: string;
  engineLabel: string;
  modelName: string;
  status: TripleAnalysisEngineStatus;
  durationMs?: number;
  groqSlotIndex?: number;
  analysis?: Record<string, unknown>;
  error?: string;
}

export interface TripleAnalysisSynthesisResult {
  mergedAnalysis: Record<string, unknown>;
  summary: TripleAnalysisSummary;
}

function stripAsrFormattingForCompare(text: string): string {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => stripSpeakerAndTimePrefix(line))
    .join(' ')
    .replace(/\[?\d{1,2}:\d{2}(?::\d{2})?\]?/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripSpeakerAndTimePrefix(line: string): string {
  return String(line || '')
    .replace(/^\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*/g, '')
    .replace(/^(?:화자\s*\d+|SPK-\d+|Speaker\s*\d+)\s*(?:\([^)]*\))?\s*[:：\-]\s*/i, '')
    .trim();
}

function buildCharBigrams(compact: string): Map<string, number> {
  const map = new Map<string, number>();
  if (compact.length < 2) {
    if (compact.length === 1) map.set(compact, 1);
    return map;
  }
  for (let i = 0; i < compact.length - 1; i += 1) {
    const bg = compact.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  return map;
}

export function computeTranscriptSimilarityPercent(
  textA: string,
  textB: string
): number {
  const normA = stripAsrFormattingForCompare(textA);
  const normB = stripAsrFormattingForCompare(textB);
  if (!normA && !normB) return 100;
  if (!normA || !normB) return 0;
  if (normA === normB) return 100;

  const tokensA = new Set(normA.split(' ').filter(Boolean));
  const tokensB = new Set(normB.split(' ').filter(Boolean));
  let tokenIntersect = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) tokenIntersect += 1;
  }
  const tokenUnion = new Set([...tokensA, ...tokensB]).size || 1;
  const tokenJaccard = tokenIntersect / tokenUnion;

  const compactA = normA.replace(/\s+/g, '');
  const compactB = normB.replace(/\s+/g, '');
  const bigramsA = buildCharBigrams(compactA);
  const bigramsB = buildCharBigrams(compactB);
  let totalA = 0;
  let totalB = 0;
  let bgOverlap = 0;
  for (const count of bigramsA.values()) totalA += count;
  for (const count of bigramsB.values()) totalB += count;
  for (const [bg, countA] of bigramsA.entries()) {
    const countB = bigramsB.get(bg) || 0;
    if (countB > 0) bgOverlap += Math.min(countA, countB);
  }
  const dice = totalA + totalB > 0 ? (2 * bgOverlap) / (totalA + totalB) : 0;

  const blended = 0.65 * dice + 0.35 * tokenJaccard;
  return Math.max(0, Math.min(100, Math.round(blended * 100)));
}

export function scoreAsrTranscriptQuality(
  text: string,
  filteredHallucinationCount = 0
): number {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;

  const compact = trimmed.replace(/\s+/g, '');
  const meaningfulChars = (
    compact.match(/[가-힣A-Za-z0-9]/g) || []
  ).length;
  const meaningfulRatio = compact.length > 0 ? meaningfulChars / compact.length : 0;

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const normalizedLines = lines.map((l) => stripAsrFormattingForCompare(l)).filter(Boolean);
  const uniqueLineCount = new Set(normalizedLines).size;
  const uniqueLineRatio =
    normalizedLines.length > 0 ? uniqueLineCount / normalizedLines.length : 1;

  const hasTimestamps = /\[?\d{1,2}:\d{2}\]?/.test(trimmed) ? 6 : 0;
  const lengthBonus = Math.min(35, Math.log2(meaningfulChars + 1) * 4.5);
  const ratioScore = meaningfulRatio * 34;
  const diversityScore = uniqueLineRatio * 20;
  const hallucinationPenalty = Math.min(28, Math.max(0, filteredHallucinationCount) * 7);

  const raw = lengthBonus + ratioScore + diversityScore + hasTimestamps - hallucinationPenalty;
  return Math.max(1, Math.min(100, Math.round(raw)));
}

function extractDivergedLinePairs(
  primaryText: string,
  secondaryText: string,
  maxPairs = 5
): DualAsrDiffPair[] {
  const linesA = String(primaryText || '')
    .split(/\r?\n/)
    .map((l) => stripSpeakerAndTimePrefix(l))
    .filter(Boolean);
  const linesB = String(secondaryText || '')
    .split(/\r?\n/)
    .map((l) => stripSpeakerAndTimePrefix(l))
    .filter(Boolean);

  const count = Math.max(linesA.length, linesB.length);
  const pairs: DualAsrDiffPair[] = [];
  for (let i = 0; i < count && pairs.length < maxPairs; i += 1) {
    const a = linesA[i] || '';
    const b = linesB[i] || '';
    if (!a && !b) continue;
    const sim = computeTranscriptSimilarityPercent(a, b);
    if (sim < 82) {
      pairs.push({
        lineIndex: i + 1,
        primaryLine: a.slice(0, 140),
        secondaryLine: b.slice(0, 140),
        similarityPercent: sim,
      });
    }
  }
  return pairs;
}

export function compareDualAsrResults(
  candidates: DualAsrCandidateInput[]
): DualAsrVerificationResult {
  const normalizedEngines: Array<
    DualAsrEngineResult & {
      detectedLanguage?: MeetingLanguageCode;
      rawDetectedLanguage?: string;
      preferenceRank: number;
    }
  > = candidates.map((c, idx) => {
    const cleanText = String(c.transcriptText || '').trim();
    const hallucinations = Math.max(0, Number(c.filteredHallucinationCount || 0));
    const qualityScore =
      c.status === 'ok' && cleanText
        ? scoreAsrTranscriptQuality(cleanText, hallucinations)
        : 0;
    return {
      engineId: c.engineId,
      engineLabel: c.engineLabel,
      modelName: c.modelName,
      status: c.status === 'ok' && !cleanText ? 'error' : c.status,
      transcriptText: cleanText,
      charCount: cleanText.replace(/\s+/g, '').length,
      filteredHallucinationCount: hallucinations,
      durationMs: Math.max(0, Math.round(Number(c.durationMs || 0))),
      groqSlotIndex: c.groqSlotIndex,
      qualityScore,
      error:
        c.error ||
        (c.status === 'ok' && !cleanText ? '빈 전사 결과 반환' : undefined),
      detectedLanguage: c.detectedLanguage,
      rawDetectedLanguage: c.rawDetectedLanguage,
      preferenceRank: c.preferenceRank ?? idx,
    };
  });

  const successful = normalizedEngines.filter(
    (e) => e.status === 'ok' && e.transcriptText.length > 0
  );

  if (successful.length === 0) {
    return {
      verifiedTranscript: '',
      selectedEngineId: normalizedEngines[0]?.engineId || 'none',
      selectedEngineLabel: normalizedEngines[0]?.engineLabel || '미실행',
      filteredHallucinationCount: 0,
      summary: {
        isDualVerified: false,
        activeEngineCount: 0,
        targetEngineCount: Math.max(2, normalizedEngines.length),
        agreementPercent: 0,
        charDelta: 0,
        selectedEngineId: normalizedEngines[0]?.engineId || 'none',
        selectedEngineLabel: normalizedEngines[0]?.engineLabel || '미실행',
        verdictSummary: '유효한 음성인식 엔진 결과를 확보하지 못했습니다.',
        engines: normalizedEngines.map(
          ({ detectedLanguage: _dl, rawDetectedLanguage: _rdl, preferenceRank: _pr, ...rest }) =>
            rest
        ),
        diffPairs: [],
      },
    };
  }

  const ranked = [...successful].sort((a, b) => {
    if (Math.abs(b.qualityScore - a.qualityScore) > 3) {
      return b.qualityScore - a.qualityScore;
    }
    if (a.filteredHallucinationCount !== b.filteredHallucinationCount) {
      return a.filteredHallucinationCount - b.filteredHallucinationCount;
    }
    if (b.charCount !== a.charCount) {
      return b.charCount - a.charCount;
    }
    return a.preferenceRank - b.preferenceRank;
  });

  const winner = ranked[0];
  const runnerUp = ranked[1];

  const isDualVerified = Boolean(winner && runnerUp);
  const agreementPercent = isDualVerified
    ? computeTranscriptSimilarityPercent(winner.transcriptText, runnerUp.transcriptText)
    : 100;
  const charDelta = isDualVerified
    ? Math.abs(winner.charCount - runnerUp.charCount)
    : 0;
  const diffPairs = isDualVerified
    ? extractDivergedLinePairs(winner.transcriptText, runnerUp.transcriptText, 5)
    : [];

  const verdictSummary = isDualVerified
    ? agreementPercent >= 80
      ? `2중화 교차 검증 완료 · 일치율 ${agreementPercent}% · ${winner.engineLabel} 채택`
      : `2중화 교차 검증(차이 감지 ${agreementPercent}%) · 품질점수 상위 ${winner.engineLabel} 채택`
    : `단일 엔진 전사(${winner.engineLabel}) 완료 · 보조 엔진 미응답/미구성`;

  const detectedLanguage =
    winner.detectedLanguage ||
    runnerUp?.detectedLanguage;
  const rawDetectedLanguage =
    winner.rawDetectedLanguage ||
    runnerUp?.rawDetectedLanguage;

  return {
    verifiedTranscript: winner.transcriptText,
    selectedEngineId: winner.engineId,
    selectedEngineLabel: winner.engineLabel,
    groqSlotIndex: winner.groqSlotIndex,
    filteredHallucinationCount: winner.filteredHallucinationCount,
    detectedLanguage,
    rawDetectedLanguage,
    summary: {
      isDualVerified,
      activeEngineCount: successful.length,
      targetEngineCount: Math.max(2, normalizedEngines.length),
      agreementPercent,
      charDelta,
      selectedEngineId: winner.engineId,
      selectedEngineLabel: winner.engineLabel,
      verdictSummary,
      engines: normalizedEngines.map(
        ({ detectedLanguage: _dl, rawDetectedLanguage: _rdl, preferenceRank: _pr, ...rest }) =>
          rest
      ),
      diffPairs,
    },
  };
}

export function aggregateSessionDualAsrVerification(
  segmentSummaries: Array<DualAsrVerificationSummary | undefined | null>
): DualAsrVerificationSummary | undefined {
  const valid = segmentSummaries.filter(
    (s): s is DualAsrVerificationSummary =>
      Boolean(s && Array.isArray(s.engines) && s.engines.length > 0)
  );
  if (valid.length === 0) return undefined;

  let weightedAgreementSum = 0;
  let weightTotal = 0;
  let totalCharDelta = 0;
  const winnerCounts = new Map<string, { label: string; count: number }>();

  const engineBuckets = new Map<
    string,
    {
      engineId: string;
      engineLabel: string;
      modelName: string;
      okCount: number;
      errorCount: number;
      unconfiguredCount: number;
      skippedCount: number;
      totalChars: number;
      totalHallucinations: number;
      totalDurationMs: number;
      qualitySum: number;
      qualityCount: number;
      snippets: string[];
      lastSlotIndex?: number;
      lastError?: string;
    }
  >();

  const mergedDiffPairs: DualAsrDiffPair[] = [];

  for (const seg of valid) {
    const segWeight = Math.max(
      1,
      seg.engines.reduce((maxC, e) => Math.max(maxC, e.charCount), 0)
    );
    if (seg.isDualVerified) {
      weightedAgreementSum += seg.agreementPercent * segWeight;
      weightTotal += segWeight;
    }
    totalCharDelta += seg.charDelta;

    const prevWin = winnerCounts.get(seg.selectedEngineId);
    winnerCounts.set(seg.selectedEngineId, {
      label: seg.selectedEngineLabel,
      count: (prevWin?.count || 0) + 1,
    });

    for (const pair of seg.diffPairs) {
      if (mergedDiffPairs.length < 6) {
        mergedDiffPairs.push({
          ...pair,
          lineIndex: mergedDiffPairs.length + 1,
        });
      }
    }

    for (const e of seg.engines) {
      const existing = engineBuckets.get(e.engineId) || {
        engineId: e.engineId,
        engineLabel: e.engineLabel,
        modelName: e.modelName,
        okCount: 0,
        errorCount: 0,
        unconfiguredCount: 0,
        skippedCount: 0,
        totalChars: 0,
        totalHallucinations: 0,
        totalDurationMs: 0,
        qualitySum: 0,
        qualityCount: 0,
        snippets: [],
      };
      if (e.status === 'ok') existing.okCount += 1;
      else if (e.status === 'error') existing.errorCount += 1;
      else if (e.status === 'unconfigured') existing.unconfiguredCount += 1;
      else existing.skippedCount += 1;

      existing.totalChars += e.charCount;
      existing.totalHallucinations += e.filteredHallucinationCount;
      existing.totalDurationMs += e.durationMs;
      if (e.qualityScore > 0) {
        existing.qualitySum += e.qualityScore;
        existing.qualityCount += 1;
      }
      if (e.transcriptText) {
        existing.snippets.push(e.transcriptText);
      }
      if (e.groqSlotIndex) existing.lastSlotIndex = e.groqSlotIndex;
      if (e.error) existing.lastError = e.error;
      engineBuckets.set(e.engineId, existing);
    }
  }

  const aggregatedEngines: DualAsrEngineResult[] = Array.from(
    engineBuckets.values()
  ).map((b) => {
    const status: DualAsrEngineStatus =
      b.okCount > 0
        ? 'ok'
        : b.errorCount > 0
          ? 'error'
          : b.unconfiguredCount > 0
            ? 'unconfigured'
            : 'skipped';
    return {
      engineId: b.engineId,
      engineLabel: b.engineLabel,
      modelName: b.modelName,
      status,
      transcriptText: b.snippets.join('\n').slice(0, 1200),
      charCount: b.totalChars,
      filteredHallucinationCount: b.totalHallucinations,
      durationMs: Math.round(b.totalDurationMs / Math.max(1, valid.length)),
      groqSlotIndex: b.lastSlotIndex,
      qualityScore:
        b.qualityCount > 0 ? Math.round(b.qualitySum / b.qualityCount) : 0,
      error: status === 'error' ? b.lastError : undefined,
    };
  });

  const activeEngineCount = aggregatedEngines.filter((e) => e.status === 'ok').length;
  const dualVerifiedSegments = valid.filter((s) => s.isDualVerified).length;
  const isDualVerified = dualVerifiedSegments > 0 && activeEngineCount >= 2;
  const agreementPercent =
    weightTotal > 0 ? Math.round(weightedAgreementSum / weightTotal) : 100;

  let topWinnerId = valid[0].selectedEngineId;
  let topWinnerLabel = valid[0].selectedEngineLabel;
  let topCount = -1;
  for (const [id, info] of winnerCounts.entries()) {
    if (info.count > topCount) {
      topCount = info.count;
      topWinnerId = id;
      topWinnerLabel = info.label;
    }
  }

  const verdictSummary = isDualVerified
    ? `전체 ${valid.length}개 구간 음성인식 2중화 검증 완료 · 평균 일치율 ${agreementPercent}% · 주 채택 ${topWinnerLabel}`
    : `전체 ${valid.length}개 구간 단일 엔진(${topWinnerLabel}) 전사 완료`;

  return {
    isDualVerified,
    activeEngineCount,
    targetEngineCount: Math.max(2, aggregatedEngines.length),
    agreementPercent,
    charDelta: totalCharDelta,
    selectedEngineId: topWinnerId,
    selectedEngineLabel: topWinnerLabel,
    verdictSummary,
    engines: aggregatedEngines,
    diffPairs: mergedDiffPairs,
    segmentCount: valid.length,
  };
}

function normalizeSentenceForCompare(sentence: string): string {
  return String(sentence || '')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function splitSentences(text: string): string[] {
  return String(text || '')
    .split(/(?<=[.!?다요음])\s+|\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

function scoreAnalysisRichness(analysis: Record<string, unknown> | undefined): number {
  if (!analysis) return 0;
  const summary = String(analysis.executiveSummary || '').trim();
  const conclusion = String(analysis.reportConclusion || '').trim();
  const takeaways = Array.isArray(analysis.keyTakeaways)
    ? analysis.keyTakeaways.filter((k) => String(k || '').trim().length > 0)
    : [];
  const actionItems = Array.isArray(analysis.actionItems)
    ? analysis.actionItems.filter((a) => Boolean(a && typeof a === 'object'))
    : [];
  const discussions = Array.isArray(analysis.discussions)
    ? analysis.discussions.filter((d) => Boolean(d && typeof d === 'object'))
    : [];
  const topic = String(analysis.topic || '').trim();

  let score = 0;
  if (topic.length >= 4) score += 10;
  score += Math.min(28, Math.round(summary.length / 10));
  score += Math.min(12, Math.round(conclusion.length / 14));
  score += Math.min(22, takeaways.length * 3.5);
  score += Math.min(14, actionItems.length * 4);
  score += Math.min(14, discussions.length * 4);
  return Math.max(1, Math.min(100, Math.round(score)));
}

const PRIORITY_WEIGHT: Record<string, number> = {
  긴급: 3,
  높음: 2,
  보통: 1,
};

export function synthesizeTripleEngineAnalysis(
  candidates: TripleAnalysisCandidateInput[],
  _transcriptText = ''
): TripleAnalysisSynthesisResult {
  const evaluated = candidates.map((c) => {
    const hasAnalysis = Boolean(
      c.analysis &&
        (String(c.analysis.executiveSummary || '').trim() ||
          (Array.isArray(c.analysis.keyTakeaways) && c.analysis.keyTakeaways.length > 0) ||
          (Array.isArray(c.analysis.discussions) && c.analysis.discussions.length > 0))
    );
    const qualityScore =
      c.status === 'ok' && hasAnalysis ? scoreAnalysisRichness(c.analysis) : 0;
    const effectiveStatus: TripleAnalysisEngineStatus =
      c.status === 'ok' && !hasAnalysis ? 'error' : c.status;

    const executiveSummary = String(c.analysis?.executiveSummary || '').trim();
    const reportConclusion = String(c.analysis?.reportConclusion || '').trim();
    const topic = String(c.analysis?.topic || '').trim();
    const keyTakeaways = Array.isArray(c.analysis?.keyTakeaways)
      ? c.analysis!.keyTakeaways
          .map((t) => String(t || '').trim())
          .filter(Boolean)
      : [];
    const actionItemCount = Array.isArray(c.analysis?.actionItems)
      ? c.analysis!.actionItems.length
      : 0;
    const discussionCount = Array.isArray(c.analysis?.discussions)
      ? c.analysis!.discussions.length
      : 0;

    return {
      raw: c,
      status: effectiveStatus,
      qualityScore,
      topic,
      executiveSummary,
      reportConclusion,
      keyTakeaways,
      actionItemCount,
      discussionCount,
    };
  });

  const active = evaluated.filter((e) => e.status === 'ok' && e.raw.analysis);
  if (active.length === 0) {
    throw new Error('유효한 AI 회의 분석 결과가 생성되지 않았습니다.');
  }

  const ranked = [...active].sort((a, b) => b.qualityScore - a.qualityScore);
  const primary = ranked[0];
  const primaryAnalysis = primary.raw.analysis!;

  // 1. Consensus Executive Summary (primary base + unique complementary facts from secondary engines)
  const baseSentences = splitSentences(primary.executiveSummary);
  const mergedSummarySentences = [...baseSentences];
  for (const other of ranked.slice(1)) {
    const otherSentences = splitSentences(other.executiveSummary);
    let addedFromEngine = 0;
    for (const s of otherSentences) {
      if (addedFromEngine >= 1 || mergedSummarySentences.length >= 8) break;
      const isDuplicate = mergedSummarySentences.some(
        (existing) =>
          computeTranscriptSimilarityPercent(
            normalizeSentenceForCompare(existing),
            normalizeSentenceForCompare(s)
          ) >= 58
      );
      if (!isDuplicate) {
        mergedSummarySentences.push(s);
        addedFromEngine += 1;
      }
    }
  }
  const mergedExecutiveSummary =
    mergedSummarySentences.join(' ').trim() || primary.executiveSummary;

  // 2. Consensus Key Takeaways (cluster similar takeaways across engines; rank >=2 corroborated first)
  interface TakeawayCluster {
    text: string;
    timestamp: string;
    engineIds: Set<string>;
    orderHint: number;
  }
  const takeawayClusters: TakeawayCluster[] = [];
  ranked.forEach((engine, engineIdx) => {
    const rawTs = Array.isArray(engine.raw.analysis?.takeawayTimestamps)
      ? (engine.raw.analysis!.takeawayTimestamps as unknown[])
      : [];
    engine.keyTakeaways.forEach((item, idx) => {
      const ts = String(rawTs[idx] || '').trim();
      const match = takeawayClusters.find(
        (c) =>
          computeTranscriptSimilarityPercent(
            normalizeSentenceForCompare(c.text),
            normalizeSentenceForCompare(item)
          ) >= 62
      );
      if (match) {
        match.engineIds.add(engine.raw.engineId);
        if (!match.timestamp && ts) match.timestamp = ts;
        if (item.length > match.text.length && item.startsWith('[') && !match.text.startsWith('[')) {
          match.text = item;
        }
      } else {
        takeawayClusters.push({
          text: item,
          timestamp: ts,
          engineIds: new Set([engine.raw.engineId]),
          orderHint: engineIdx * 100 + idx,
        });
      }
    });
  });

  takeawayClusters.sort((a, b) => {
    if (b.engineIds.size !== a.engineIds.size) {
      return b.engineIds.size - a.engineIds.size;
    }
    return a.orderHint - b.orderHint;
  });
  const selectedTakeawayClusters = takeawayClusters.slice(0, 12);
  const corroboratedTakeawayCount = selectedTakeawayClusters.filter(
    (c) => c.engineIds.size >= 2
  ).length;
  const mergedKeyTakeaways = selectedTakeawayClusters.map((c) => c.text);
  const mergedTakeawayTimestamps = selectedTakeawayClusters.map((c) => c.timestamp);

  // 3. Consensus Action Items (merge unique items across engines, keep highest priority & email/timestamp)
  const mergedActionItems: Array<Record<string, unknown>> = [];
  for (const engine of ranked) {
    const list = Array.isArray(engine.raw.analysis?.actionItems)
      ? (engine.raw.analysis!.actionItems as Array<Record<string, unknown>>)
      : [];
    for (const item of list) {
      const task = String(item.task || '').trim();
      if (!task) continue;
      const existingIdx = mergedActionItems.findIndex(
        (m) =>
          computeTranscriptSimilarityPercent(
            normalizeSentenceForCompare(String(m.task || '')),
            normalizeSentenceForCompare(task)
          ) >= 64
      );
      if (existingIdx >= 0) {
        const cur = mergedActionItems[existingIdx];
        const curP = PRIORITY_WEIGHT[String(cur.priority || '보통')] || 1;
        const newP = PRIORITY_WEIGHT[String(item.priority || '보통')] || 1;
        if (newP > curP) cur.priority = item.priority;
        if (!String(cur.recipientEmail || '').trim() && String(item.recipientEmail || '').trim()) {
          cur.recipientEmail = item.recipientEmail;
        }
        if (!String(cur.sourceTimestamp || '').trim() && String(item.sourceTimestamp || '').trim()) {
          cur.sourceTimestamp = item.sourceTimestamp;
        }
      } else {
        mergedActionItems.push({ ...item });
      }
    }
  }

  // 4. Consensus Discussions (merge unique items across engines, preserve isCritical & timestamps)
  const mergedDiscussions: Array<Record<string, unknown>> = [];
  for (const engine of ranked) {
    const list = Array.isArray(engine.raw.analysis?.discussions)
      ? (engine.raw.analysis!.discussions as Array<Record<string, unknown>>)
      : [];
    for (const d of list) {
      const text = String(d.text || '').trim();
      if (!text) continue;
      const existingIdx = mergedDiscussions.findIndex(
        (m) =>
          computeTranscriptSimilarityPercent(
            normalizeSentenceForCompare(String(m.text || '')),
            normalizeSentenceForCompare(text)
          ) >= 62
      );
      if (existingIdx >= 0) {
        const cur = mergedDiscussions[existingIdx];
        if (d.isCritical) cur.isCritical = true;
        if (
          (!Array.isArray(cur.subLines) || cur.subLines.length === 0) &&
          Array.isArray(d.subLines) &&
          d.subLines.length > 0
        ) {
          cur.subLines = d.subLines;
        }
        if (!String(cur.sourceTimestamp || '').trim() && String(d.sourceTimestamp || '').trim()) {
          cur.sourceTimestamp = d.sourceTimestamp;
        }
      } else {
        mergedDiscussions.push({
          ...d,
          order: mergedDiscussions.length + 1,
        });
      }
    }
  }

  // 5. Topic Keywords (rank by cross-engine votes)
  const kwVotes = new Map<string, { label: string; count: number }>();
  for (const engine of ranked) {
    const kws = Array.isArray(engine.raw.analysis?.topicKeywords)
      ? (engine.raw.analysis!.topicKeywords as unknown[])
      : [];
    for (const rawKw of kws) {
      const clean = String(rawKw || '').trim().replace(/^#/, '');
      if (clean.length < 2) continue;
      const key = clean.toLowerCase();
      const prev = kwVotes.get(key);
      kwVotes.set(key, {
        label: prev?.label || clean,
        count: (prev?.count || 0) + 1,
      });
    }
  }
  const mergedTopicKeywords = Array.from(kwVotes.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((k) => k.label);

  // 6. Report conclusion
  const mergedConclusion =
    primary.reportConclusion ||
    ranked.find((e) => e.reportConclusion)?.reportConclusion ||
    '';

  // 7. Compute consensus agreement score for each engine vs final merged output
  const snapshots: TripleAnalysisEngineSnapshot[] = evaluated.map((e) => {
    let agreementPercent = 0;
    if (e.status === 'ok') {
      const summarySim = computeTranscriptSimilarityPercent(
        e.executiveSummary,
        mergedExecutiveSummary
      );
      const takeawayBlob = e.keyTakeaways.join(' ');
      const mergedTakeawayBlob = mergedKeyTakeaways.join(' ');
      const takeawaySim =
        takeawayBlob && mergedTakeawayBlob
          ? computeTranscriptSimilarityPercent(takeawayBlob, mergedTakeawayBlob)
          : summarySim;
      agreementPercent = Math.round(0.6 * summarySim + 0.4 * takeawaySim);
    }
    return {
      engineId: e.raw.engineId,
      engineLabel: e.raw.engineLabel,
      modelName: e.raw.modelName,
      status: e.status,
      durationMs: Math.max(0, Math.round(Number(e.raw.durationMs || 0))),
      groqSlotIndex: e.raw.groqSlotIndex,
      topic: e.topic,
      executiveSummary: e.executiveSummary,
      reportConclusion: e.reportConclusion || undefined,
      keyTakeaways: e.keyTakeaways,
      actionItemCount: e.actionItemCount,
      discussionCount: e.discussionCount,
      agreementPercent,
      qualityScore: e.qualityScore,
      error: e.raw.error,
    };
  });

  const activeSnapshots = snapshots.filter((s) => s.status === 'ok');
  const consensusScorePercent =
    activeSnapshots.length >= 2
      ? Math.round(
          activeSnapshots.reduce((sum, s) => sum + s.agreementPercent, 0) /
            activeSnapshots.length
        )
      : activeSnapshots[0]?.agreementPercent || 100;

  const isTripleVerified = activeSnapshots.length >= 3;
  const mergedSummaryMethod =
    activeSnapshots.length >= 3
      ? `3중화 교차 합의 요약 (${activeSnapshots.length}/3 엔진 병렬 검증)`
      : activeSnapshots.length === 2
        ? `2중화 교차 합의 요약 (${activeSnapshots.length}/3 엔진 응답)`
        : `단일 엔진 분석 (${primary.raw.engineLabel})`;

  const summary: TripleAnalysisSummary = {
    isTripleVerified,
    activeEngineCount: activeSnapshots.length,
    targetEngineCount: Math.max(3, snapshots.length),
    consensusScorePercent,
    selectedPrimaryEngineId: primary.raw.engineId,
    selectedPrimaryEngineLabel: primary.raw.engineLabel,
    mergedSummaryMethod,
    corroboratedTakeawayCount,
    totalMergedTakeaways: mergedKeyTakeaways.length,
    engines: snapshots,
  };

  const mergedAnalysis: Record<string, unknown> = {
    ...primaryAnalysis,
    topic:
      primary.topic ||
      ranked.find((e) => e.topic)?.topic ||
      primaryAnalysis.topic,
    projectName:
      String(primaryAnalysis.projectName || '').trim() ||
      ranked
        .map((e) => String(e.raw.analysis?.projectName || '').trim())
        .find(Boolean) ||
      '',
    hostCompany:
      String(primaryAnalysis.hostCompany || '').trim() ||
      ranked
        .map((e) => String(e.raw.analysis?.hostCompany || '').trim())
        .find(Boolean) ||
      '',
    hostPerson:
      String(primaryAnalysis.hostPerson || '').trim() ||
      ranked
        .map((e) => String(e.raw.analysis?.hostPerson || '').trim())
        .find(Boolean) ||
      '',
    executiveSummary: mergedExecutiveSummary,
    reportConclusion: mergedConclusion,
    keyTakeaways: mergedKeyTakeaways,
    takeawayTimestamps: mergedTakeawayTimestamps,
    actionItems: mergedActionItems,
    discussions: mergedDiscussions,
    ...(mergedTopicKeywords.length > 0
      ? { topicKeywords: mergedTopicKeywords }
      : {}),
    tripleAnalysisSummary: summary,
  };

  return { mergedAnalysis, summary };
}

export function buildLocalTripleFallbackSummary(
  localAnalysis: Record<string, unknown>,
  reason = '서버 AI 키(GROQ_API_KEY_1~5 / GEMINI_API_KEY)가 미등록 상태여서 로컬 구조화 분석을 사용했습니다.'
): TripleAnalysisSummary {
  const executiveSummary = String(localAnalysis.executiveSummary || '').trim();
  const keyTakeaways = Array.isArray(localAnalysis.keyTakeaways)
    ? localAnalysis.keyTakeaways.map((k) => String(k || '').trim()).filter(Boolean)
    : [];
  const actionItemCount = Array.isArray(localAnalysis.actionItems)
    ? localAnalysis.actionItems.length
    : 0;
  const discussionCount = Array.isArray(localAnalysis.discussions)
    ? localAnalysis.discussions.length
    : 0;

  return {
    isTripleVerified: false,
    activeEngineCount: 0,
    targetEngineCount: 3,
    consensusScorePercent: 0,
    selectedPrimaryEngineId: 'local-fallback',
    selectedPrimaryEngineLabel: '로컬 구조화 엔진',
    mergedSummaryMethod: reason,
    corroboratedTakeawayCount: 0,
    totalMergedTakeaways: keyTakeaways.length,
    engines: [
      {
        engineId: 'groq-llama-70b',
        engineLabel: 'Groq Llama 3.3 70B',
        modelName: 'llama-3.3-70b-versatile',
        status: 'unconfigured',
        durationMs: 0,
        topic: String(localAnalysis.topic || ''),
        executiveSummary: '',
        keyTakeaways: [],
        actionItemCount: 0,
        discussionCount: 0,
        agreementPercent: 0,
        qualityScore: 0,
        error: 'GROQ_API_KEY_1~5 미등록',
      },
      {
        engineId: 'groq-llama-8b',
        engineLabel: 'Groq Llama 3.1 8B',
        modelName: 'llama-3.1-8b-instant',
        status: 'unconfigured',
        durationMs: 0,
        topic: String(localAnalysis.topic || ''),
        executiveSummary: '',
        keyTakeaways: [],
        actionItemCount: 0,
        discussionCount: 0,
        agreementPercent: 0,
        qualityScore: 0,
        error: 'GROQ_API_KEY_1~5 미등록',
      },
      {
        engineId: 'gemini-hydrogen',
        engineLabel: 'Gemini 4 Hydrogen',
        modelName: 'gemini-4-hydrogen',
        status: 'unconfigured',
        durationMs: 0,
        topic: String(localAnalysis.topic || ''),
        executiveSummary: '',
        keyTakeaways: [],
        actionItemCount: 0,
        discussionCount: 0,
        agreementPercent: 0,
        qualityScore: 0,
        error: 'GEMINI_API_KEY 미등록',
      },
      {
        engineId: 'local-fallback',
        engineLabel: '로컬 발화 구조화 백업',
        modelName: 'deterministic-mom-v1',
        status: 'fallback',
        durationMs: 1,
        topic: String(localAnalysis.topic || ''),
        executiveSummary,
        keyTakeaways,
        actionItemCount,
        discussionCount,
        agreementPercent: 100,
        qualityScore: scoreAnalysisRichness(localAnalysis),
      },
    ],
  };
}
