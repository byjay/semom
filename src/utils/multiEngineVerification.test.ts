import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateSessionDualAsrVerification,
  buildLocalTripleFallbackSummary,
  compareDualAsrResults,
  computeTranscriptSimilarityPercent,
  scoreAsrTranscriptQuality,
  synthesizeTripleEngineAnalysis,
} from './multiEngineVerification';

describe('computeTranscriptSimilarityPercent & scoreAsrTranscriptQuality', () => {
  it('returns 100 when transcripts match even with speaker/timestamp formatting diffs', () => {
    const a = '[00:05] 화자 1: Sedms 도면 일정은 금요일까지 확정합시다.';
    const b = '00:05 SPK-1: Sedms 도면 일정은 금요일까지 확정합시다!';
    assert.equal(computeTranscriptSimilarityPercent(a, b), 100);
  });

  it('returns 0 when one transcript is empty and penalizes filtered hallucinations', () => {
    assert.equal(computeTranscriptSimilarityPercent('회의 시작합니다', ''), 0);
    const cleanScore = scoreAsrTranscriptQuality(
      '[00:05] 오늘 공정 회의에서는 배관 도면 승인 일정을 검토하겠습니다.',
      0
    );
    const hallucinatedScore = scoreAsrTranscriptQuality(
      '[00:05] 오늘 공정 회의에서는 배관 도면 승인 일정을 검토하겠습니다.',
      3
    );
    assert.ok(cleanScore > hallucinatedScore);
  });
});

describe('compareDualAsrResults', () => {
  it('cross-verifies two engines, calculates agreement %, and picks the higher-quality clean transcript', () => {
    const res = compareDualAsrResults([
      {
        engineId: 'groq-whisper-turbo',
        engineLabel: 'Groq Whisper v3 Turbo',
        modelName: 'whisper-large-v3-turbo',
        status: 'ok',
        transcriptText: '[00:02] 오늘 배관 설계 검토 회의를 시작하겠습니다.\n[00:08] 납기는 금요일 오후 3시까지입니다.',
        filteredHallucinationCount: 0,
        durationMs: 420,
        groqSlotIndex: 2,
        detectedLanguage: 'ko',
      },
      {
        engineId: 'gemini-transcribe',
        engineLabel: 'Gemini 3.5 Transcribe',
        modelName: 'gemini-3.5-transcribe',
        status: 'ok',
        transcriptText: '[00:02] 오늘 배관 설계 검토 회의를 시작하겠습니다.\n[00:08] 납기는 토요일 오전까지입니다.',
        filteredHallucinationCount: 1,
        durationMs: 680,
        detectedLanguage: 'ko',
      },
    ]);

    assert.equal(res.summary.isDualVerified, true);
    assert.equal(res.summary.activeEngineCount, 2);
    assert.equal(res.selectedEngineId, 'groq-whisper-turbo');
    assert.equal(res.groqSlotIndex, 2);
    assert.ok(res.summary.agreementPercent >= 70 && res.summary.agreementPercent < 100);
    assert.equal(res.summary.diffPairs.length, 1);
    assert.equal(res.summary.diffPairs[0].lineIndex, 2);
  });

  it('gracefully falls back to single engine when secondary engine failed or is unconfigured', () => {
    const res = compareDualAsrResults([
      {
        engineId: 'groq-whisper-turbo',
        engineLabel: 'Groq Whisper v3 Turbo',
        modelName: 'whisper-large-v3-turbo',
        status: 'ok',
        transcriptText: '[00:01] 선박 블록 공정 일정 확인했습니다.',
        durationMs: 310,
        groqSlotIndex: 1,
      },
      {
        engineId: 'gemini-transcribe',
        engineLabel: 'Gemini 3.5 Transcribe',
        modelName: 'gemini-3.5-transcribe',
        status: 'unconfigured',
        error: 'GEMINI_API_KEY 미등록',
      },
    ]);

    assert.equal(res.summary.isDualVerified, false);
    assert.equal(res.summary.activeEngineCount, 1);
    assert.equal(res.selectedEngineId, 'groq-whisper-turbo');
    assert.equal(res.verifiedTranscript, '[00:01] 선박 블록 공정 일정 확인했습니다.');
  });

  it('aggregates multiple segment verifications cleanly across a streaming session', () => {
    const seg1 = compareDualAsrResults([
      {
        engineId: 'groq-whisper-turbo',
        engineLabel: 'Groq Whisper v3 Turbo',
        modelName: 'whisper-large-v3-turbo',
        status: 'ok',
        transcriptText: '[00:00] 첫 번째 구간 발화입니다.',
        durationMs: 300,
      },
      {
        engineId: 'groq-whisper-v3',
        engineLabel: 'Groq Whisper Large v3',
        modelName: 'whisper-large-v3',
        status: 'ok',
        transcriptText: '[00:00] 첫 번째 구간 발화입니다.',
        durationMs: 450,
      },
    ]);
    const seg2 = compareDualAsrResults([
      {
        engineId: 'groq-whisper-turbo',
        engineLabel: 'Groq Whisper v3 Turbo',
        modelName: 'whisper-large-v3-turbo',
        status: 'ok',
        transcriptText: '[00:30] 두 번째 구간에서는 납기 일정을 확정했습니다.',
        durationMs: 340,
      },
      {
        engineId: 'groq-whisper-v3',
        engineLabel: 'Groq Whisper Large v3',
        modelName: 'whisper-large-v3',
        status: 'ok',
        transcriptText: '[00:30] 두 번째 구간에서는 납기 일정을 확인했습니다.',
        durationMs: 500,
      },
    ]);

    const agg = aggregateSessionDualAsrVerification([seg1.summary, seg2.summary]);
    assert.ok(agg);
    assert.equal(agg.isDualVerified, true);
    assert.equal(agg.segmentCount, 2);
    assert.ok(agg.agreementPercent >= 85 && agg.agreementPercent <= 100);
    assert.equal(agg.engines.length, 2);
  });
});

describe('synthesizeTripleEngineAnalysis', () => {
  it('merges 3 engine outputs, prioritizes corroborated takeaways, preserves critical action items, and computes consensus score', () => {
    const result = synthesizeTripleEngineAnalysis([
      {
        engineId: 'groq-llama-70b',
        engineLabel: 'Groq Llama 3.3 70B',
        modelName: 'llama-3.3-70b-versatile',
        status: 'ok',
        durationMs: 820,
        groqSlotIndex: 1,
        analysis: {
          topic: 'Sedms 배관 도면 승인 및 납기 협의',
          projectName: 'Sedms',
          hostCompany: 'SEASTAR',
          hostPerson: '김부장',
          category: '공정·업무협의',
          executiveSummary:
            '금일 회의에서는 Sedms 배관 도면 3차 개정본 승인 일정을 논의했습니다. 금요일 오후 3시까지 최종 도면을 확정하기로 합의했습니다.',
          reportConclusion: '도면 확정 후 즉시 제작 공정에 착수할 예정입니다.',
          keyTakeaways: [
            '[핵심결정] 금요일 오후 3시까지 Sedms 배관 도면 최종 승인 완료',
            '[기술·사양] 2번 구역 플랜지 규격 변경 검토',
          ],
          takeawayTimestamps: ['00:12', '00:45'],
          topicKeywords: ['Sedms', '배관도면', '납기'],
          actionItems: [
            {
              task: '배관 도면 3차 개정본 최종 제출',
              assignee: '이과장',
              company: 'SEASTAR',
              dueDate: '2026-11-30',
              priority: '높음',
              status: '진행',
            },
          ],
          discussions: [
            {
              order: 1,
              text: 'Sedms 배관 도면 승인 일정',
              status: 'OPEN',
              isCritical: false,
            },
          ],
        },
      },
      {
        engineId: 'groq-llama-8b',
        engineLabel: 'Groq Llama 3.1 8B',
        modelName: 'llama-3.1-8b-instant',
        status: 'ok',
        durationMs: 410,
        groqSlotIndex: 2,
        analysis: {
          topic: 'Sedms 배관 도면 납기 점검',
          executiveSummary:
            '금일 회의에서는 Sedms 배관 도면 3차 개정본 승인 일정을 논의했습니다. 또한 선주사 검사 입회 일정을 차주 화요일로 잠정 배정했습니다.',
          keyTakeaways: [
            '[핵심결정] 금요일 오후 3시까지 Sedms 배관 도면 최종 승인 완료',
            '[일정·마감] 선주사 검사 입회 차주 화요일 잠정 배정',
          ],
          takeawayTimestamps: ['00:12', '01:05'],
          topicKeywords: ['Sedms', '선주검사'],
          actionItems: [
            {
              task: '배관 도면 3차 개정본 최종 제출',
              assignee: '이과장',
              company: 'SEASTAR',
              dueDate: '2026-11-30',
              priority: '긴급',
              recipientEmail: 'lee@seastar.co.kr',
              status: '진행',
            },
          ],
          discussions: [
            {
              order: 1,
              text: 'Sedms 배관 도면 승인 일정',
              status: 'OPEN',
              isCritical: true,
              sourceTimestamp: '00:12',
            },
          ],
        },
      },
      {
        engineId: 'gemini-hydrogen',
        engineLabel: 'Gemini 4 Hydrogen',
        modelName: 'gemini-4-hydrogen',
        status: 'ok',
        durationMs: 1120,
        analysis: {
          topic: 'Sedms 배관 도면 승인 및 발주 점검',
          executiveSummary:
            '금요일까지 배관 도면 승인을 마치고 자재 발주 리스크를 사전에 차단하기로 결정했습니다.',
          keyTakeaways: [
            '[핵심결정] 금요일 오후 3시까지 Sedms 배관 도면 최종 승인 완료',
            '[리스크·보완] 긴급 밸브 자재 납기 2주 소요 리스크 관리',
          ],
          takeawayTimestamps: ['00:12', '01:30'],
          topicKeywords: ['Sedms', '자재납기'],
          actionItems: [
            {
              task: '긴급 밸브 자재 재고 확인 및 발주서 송부',
              assignee: '박대리',
              company: '협력사',
              dueDate: '2026-12-01',
              priority: '높음',
              status: '진행',
            },
          ],
          discussions: [
            {
              order: 1,
              text: '긴급 밸브 자재 발주 리스크',
              status: 'OPEN',
              isCritical: true,
              sourceTimestamp: '01:30',
            },
          ],
        },
      },
    ]);

    assert.equal(result.summary.isTripleVerified, true);
    assert.equal(result.summary.activeEngineCount, 3);
    assert.ok(result.summary.consensusScorePercent >= 40);
    assert.ok(result.summary.corroboratedTakeawayCount >= 1);

    // Merged takeaways should place the 3-engine corroborated item first
    const takeaways = result.mergedAnalysis.keyTakeaways as string[];
    assert.match(takeaways[0], /배관 도면 최종 승인/);
    assert.ok(takeaways.some((t) => /밸브 자재/.test(t)));

    // Complementary sentence from Engine 2 / Engine 3 should enrich summary
    const summaryText = String(result.mergedAnalysis.executiveSummary);
    assert.match(summaryText, /선주사 검사 입회|자재 발주 리스크/);

    // Action items merged & highest priority ('긴급') + recipientEmail preserved
    const actions = result.mergedAnalysis.actionItems as Array<Record<string, unknown>>;
    assert.equal(actions.length, 2);
    assert.equal(actions[0].priority, '긴급');
    assert.equal(actions[0].recipientEmail, 'lee@seastar.co.kr');

    // Discussions merged & isCritical preserved
    const discussions = result.mergedAnalysis.discussions as Array<Record<string, unknown>>;
    assert.equal(discussions.length, 2);
    assert.equal(discussions[0].isCritical, true);
  });

  it('works cleanly when only 2 of 3 engines succeed and builds transparent fallback metadata when 0 keys exist', () => {
    const partial = synthesizeTripleEngineAnalysis([
      {
        engineId: 'groq-llama-70b',
        engineLabel: 'Groq Llama 3.3 70B',
        modelName: 'llama-3.3-70b-versatile',
        status: 'ok',
        analysis: {
          topic: '주간 점검',
          executiveSummary: '주간 공정 점검 회의를 진행했습니다.',
          keyTakeaways: ['[핵심결정] 주간 보고서 금요일 취합'],
          actionItems: [],
          discussions: [{ order: 1, text: '공정 점검', status: 'CLOSE' }],
        },
      },
      {
        engineId: 'groq-llama-8b',
        engineLabel: 'Groq Llama 3.1 8B',
        modelName: 'llama-3.1-8b-instant',
        status: 'ok',
        analysis: {
          topic: '주간 점검',
          executiveSummary: '주간 공정 점검 회의를 진행했습니다.',
          keyTakeaways: ['[핵심결정] 주간 보고서 금요일 취합'],
          actionItems: [],
          discussions: [{ order: 1, text: '공정 점검', status: 'CLOSE' }],
        },
      },
      {
        engineId: 'gemini-hydrogen',
        engineLabel: 'Gemini 4 Hydrogen',
        modelName: 'gemini-4-hydrogen',
        status: 'unconfigured',
        error: 'GEMINI_API_KEY 미등록',
      },
    ]);

    assert.equal(partial.summary.isTripleVerified, false);
    assert.equal(partial.summary.activeEngineCount, 2);
    assert.equal(partial.summary.engines.length, 3);
    assert.equal(partial.summary.engines[2].status, 'unconfigured');

    const localSummary = buildLocalTripleFallbackSummary({
      topic: '오프라인 회의',
      executiveSummary: '로컬 요약 텍스트입니다.',
      keyTakeaways: ['[핵심] 로컬 확인'],
      actionItems: [],
      discussions: [],
    });
    assert.equal(localSummary.activeEngineCount, 0);
    assert.equal(localSummary.selectedPrimaryEngineId, 'local-fallback');
  });
});
