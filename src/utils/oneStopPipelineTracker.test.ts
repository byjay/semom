import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOneStopPipelineTrackerState } from './oneStopPipelineTracker';
import type { AudioDebugSessionLog } from '../types/meeting';

function makeDebugLog(
  overrides: Partial<AudioDebugSessionLog> = {}
): AudioDebugSessionLog {
  return {
    sessionId: 'aud-test',
    fileName: 'meeting.wav',
    mimeType: 'audio/wav',
    totalBytes: 204800,
    totalChunksPlanned: 2,
    stage: 'chunking',
    startedAt: '2026-11-28T05:00:00.000Z',
    chunks: [],
    segments: [],
    ...overrides,
  };
}

describe('buildOneStopPipelineTrackerState', () => {
  it('returns idle 4-step pending state when no pipeline has started', () => {
    const state = buildOneStopPipelineTrackerState({
      stage: 'idle',
      mode: 'idle',
      isAnalyzing: false,
    });
    assert.equal(state.stage, 'idle');
    assert.equal(state.overallPercent, 0);
    assert.equal(state.activeStepId, null);
    assert.equal(state.steps.length, 4);
    assert.ok(state.steps.every((s) => s.status === 'pending'));
  });

  it('tracks live audio-processing -> transcription -> analysis -> sgw-sync transitions', () => {
    const step1 = buildOneStopPipelineTrackerState({
      stage: 'audio-processing',
      mode: 'audio',
      isAnalyzing: true,
      audioDebugLog: makeDebugLog({
        stage: 'chunking',
        chunks: [
          {
            index: 0,
            bytes: 102400,
            receivedBytesAfter: 102400,
            httpStatus: 200,
            durationMs: 120,
            ok: true,
          },
        ],
      }),
    });
    assert.equal(step1.activeStepId, 'audio-processing');
    assert.equal(step1.steps[0].status, 'active');
    assert.equal(step1.steps[0].detail, '청크 1/2');
    assert.equal(step1.steps[1].status, 'pending');

    const step2 = buildOneStopPipelineTrackerState({
      stage: 'transcription',
      mode: 'audio',
      isAnalyzing: true,
      audioDebugLog: makeDebugLog({
        stage: 'transcribing',
        ffmpeg: {
          durationSeconds: 42,
          speechCutMode: 'silence-aligned',
          silentSkippedCount: 1,
        },
        segments: [
          {
            index: 0,
            offsetSeconds: 0,
            durationSeconds: 20,
            byteLength: 50000,
            isSilent: false,
            status: 'done',
          },
          {
            index: 1,
            offsetSeconds: 20,
            durationSeconds: 22,
            byteLength: 50000,
            isSilent: false,
            status: 'transcribing',
          },
        ],
      }),
    });
    assert.equal(step2.activeStepId, 'transcription');
    assert.equal(step2.steps[0].status, 'completed');
    assert.equal(step2.steps[1].status, 'active');
    assert.equal(step2.steps[1].detail, '구간 1/2');
    assert.equal(step2.steps[2].status, 'pending');

    const step4 = buildOneStopPipelineTrackerState({
      stage: 'sgw-sync',
      mode: 'audio',
      isAnalyzing: true,
      audioDebugLog: makeDebugLog({
        stage: 'completed',
        asrVerification: {
          isDualVerified: true,
          activeEngineCount: 2,
          targetEngineCount: 2,
          agreementPercent: 93,
          charDelta: 2,
          selectedEngineId: 'groq-whisper-turbo',
          selectedEngineLabel: 'Groq Whisper v3 Turbo',
          verdictSummary: '2중화 교차 검증 완료',
          engines: [],
          diffPairs: [],
        },
        tripleAnalysisSummary: {
          isTripleVerified: true,
          activeEngineCount: 3,
          targetEngineCount: 3,
          consensusScorePercent: 91,
          selectedPrimaryEngineId: 'groq-llama-70b',
          selectedPrimaryEngineLabel: 'Groq Llama 3.3 70B',
          mergedSummaryMethod: '3중화 교차 합의',
          corroboratedTakeawayCount: 2,
          totalMergedTakeaways: 3,
          engines: [],
        },
      }),
    });
    assert.equal(step4.activeStepId, 'sgw-sync');
    assert.equal(step4.steps[0].status, 'completed');
    assert.equal(step4.steps[1].status, 'completed');
    assert.equal(step4.steps[1].detail, '일치율 93%');
    assert.equal(step4.steps[2].status, 'completed');
    assert.equal(step4.steps[2].detail, '합의율 91% (3/3)');
    assert.equal(step4.steps[3].status, 'active');
    assert.ok(step4.overallPercent >= 80);
  });

  it('marks audio & transcription as skipped during text-only analysis and completes at 100%', () => {
    const analyzingText = buildOneStopPipelineTrackerState({
      stage: 'analysis',
      mode: 'text',
      isAnalyzing: true,
    });
    assert.equal(analyzingText.steps[0].status, 'skipped');
    assert.equal(analyzingText.steps[1].status, 'skipped');
    assert.equal(analyzingText.steps[2].status, 'active');
    assert.equal(analyzingText.steps[3].status, 'pending');

    const doneText = buildOneStopPipelineTrackerState({
      stage: 'completed',
      mode: 'text',
      isAnalyzing: false,
      lastOneStopSync: {
        docNumber: 'SGW-MOM-20261128-001',
        projectName: 'Sedms',
        speakersCount: 2,
        transcriptCount: 6,
        discussionsCount: 3,
        todosCreated: 2,
        scheduleSynced: true,
        consistencyPercent: 96,
      },
    });
    assert.equal(doneText.overallPercent, 100);
    assert.equal(doneText.steps[0].status, 'skipped');
    assert.equal(doneText.steps[1].status, 'skipped');
    assert.equal(doneText.steps[2].status, 'completed');
    assert.equal(doneText.steps[3].status, 'completed');
    assert.equal(doneText.steps[3].detail, '정합률 96%');
  });

  it('marks failing step as error while preserving completed previous steps', () => {
    const errState = buildOneStopPipelineTrackerState({
      stage: 'error',
      mode: 'audio',
      isAnalyzing: false,
      errorMessage: '전사 중 네트워크 오류가 발생했습니다.',
      audioDebugLog: makeDebugLog({ stage: 'transcribing' }),
    });
    assert.equal(errState.stage, 'error');
    assert.equal(errState.steps[0].status, 'completed');
    assert.equal(errState.steps[1].status, 'error');
    assert.equal(errState.steps[2].status, 'pending');
    assert.equal(errState.steps[3].status, 'pending');
  });
});
