import type { AudioDebugSessionLog } from '../types/meeting.ts';

export type OneStopStepId =
  | 'audio-processing'
  | 'transcription'
  | 'analysis'
  | 'sgw-sync';

export type OneStopStepStatus =
  | 'pending'
  | 'active'
  | 'completed'
  | 'skipped'
  | 'error';

export type OneStopPipelineStage =
  | 'idle'
  | 'audio-processing'
  | 'transcription'
  | 'analysis'
  | 'sgw-sync'
  | 'completed'
  | 'error';

export type OneStopPipelineMode = 'audio' | 'text' | 'idle';

export interface OneStopSyncMetrics {
  docNumber: string;
  projectName: string;
  speakersCount: number;
  transcriptCount: number;
  discussionsCount: number;
  todosCreated: number;
  scheduleSynced: boolean;
  consistencyPercent?: number;
  completedAt?: string;
}

export interface OneStopStepSnapshot {
  id: OneStopStepId;
  order: number;
  label: string;
  shortLabel: string;
  detail: string;
  status: OneStopStepStatus;
}

export interface OneStopPipelineTrackerState {
  mode: OneStopPipelineMode;
  stage: OneStopPipelineStage;
  activeStepId: OneStopStepId | null;
  overallPercent: number;
  headline: string;
  detailText: string;
  steps: OneStopStepSnapshot[];
}

export interface BuildTrackerStateInput {
  stage: OneStopPipelineStage;
  mode: OneStopPipelineMode;
  isAnalyzing: boolean;
  detailText?: string | null;
  errorMessage?: string | null;
  audioDebugLog?: AudioDebugSessionLog | null;
  lastOneStopSync?: OneStopSyncMetrics | null;
}

const STEP_META: Array<{
  id: OneStopStepId;
  order: number;
  label: string;
  shortLabel: string;
  idleDetail: string;
}> = [
  {
    id: 'audio-processing',
    order: 1,
    label: '음성 전처리',
    shortLabel: '음성 처리',
    idleDetail: '청크·FFmpeg·주파수',
  },
  {
    id: 'transcription',
    order: 2,
    label: '음성 전사',
    shortLabel: '2중화 전사',
    idleDetail: '2중화 교차 검증',
  },
  {
    id: 'analysis',
    order: 3,
    label: 'AI 분석',
    shortLabel: '3중화 분석',
    idleDetail: '3중화 합의 요약',
  },
  {
    id: 'sgw-sync',
    order: 4,
    label: 'SGW 연동',
    shortLabel: 'SGW 연동',
    idleDetail: 'MOM·일정·할일',
  },
];

function inferEffectiveStage(input: BuildTrackerStateInput): OneStopPipelineStage {
  if (input.errorMessage || input.audioDebugLog?.stage === 'error') {
    return 'error';
  }
  if (input.stage !== 'idle') {
    return input.stage;
  }
  if (input.audioDebugLog) {
    switch (input.audioDebugLog.stage) {
      case 'init':
      case 'chunking':
      case 'preparing':
        return 'audio-processing';
      case 'transcribing':
        return 'transcription';
      case 'analyzing':
        return 'analysis';
      case 'completed':
        return input.lastOneStopSync ? 'completed' : 'sgw-sync';
      default:
        break;
    }
  }
  if (input.isAnalyzing) {
    return input.mode === 'text' ? 'analysis' : 'audio-processing';
  }
  if (input.lastOneStopSync) {
    return 'completed';
  }
  return 'idle';
}

function inferFailedStepId(input: BuildTrackerStateInput): OneStopStepId {
  if (input.stage === 'audio-processing' || input.stage === 'transcription' || input.stage === 'analysis' || input.stage === 'sgw-sync') {
    return input.stage;
  }
  if (input.audioDebugLog) {
    if (
      input.audioDebugLog.stage === 'init' ||
      input.audioDebugLog.stage === 'chunking' ||
      input.audioDebugLog.stage === 'preparing'
    ) {
      return 'audio-processing';
    }
    if (input.audioDebugLog.stage === 'transcribing') {
      return 'transcription';
    }
    if (input.audioDebugLog.stage === 'analyzing') {
      return 'analysis';
    }
  }
  return input.mode === 'text' ? 'analysis' : 'audio-processing';
}

function computeAudioStepDetail(
  debugLog?: AudioDebugSessionLog | null,
  status: OneStopStepStatus = 'pending'
): string {
  if (status === 'skipped') return '텍스트 직접 입력';
  if (!debugLog) return status === 'active' ? 'FFmpeg · 화자 주파수 분석' : '청크·FFmpeg·주파수';
  if (debugLog.ffmpeg) {
    const spk = debugLog.acoustic?.estimatedSpeakerCount;
    return `${debugLog.ffmpeg.durationSeconds}초 · ${
      spk ? `화자 ${spk}명` : `${debugLog.segments.length}구간`
    }`;
  }
  if (debugLog.chunks.length > 0) {
    return `청크 ${debugLog.chunks.length}/${debugLog.totalChunksPlanned}`;
  }
  return '세션 초기화 중';
}

function computeTranscriptionStepDetail(
  debugLog?: AudioDebugSessionLog | null,
  status: OneStopStepStatus = 'pending'
): string {
  if (status === 'skipped') return '전사 생략됨';
  if (debugLog?.asrVerification) {
    return debugLog.asrVerification.isDualVerified
      ? `일치율 ${debugLog.asrVerification.agreementPercent}%`
      : `단일 엔진 완료`;
  }
  if (debugLog && debugLog.segments.length > 0) {
    const done = debugLog.segments.filter(
      (s) => s.status === 'done' || s.status === 'skipped'
    ).length;
    return `구간 ${done}/${debugLog.segments.length}`;
  }
  return status === 'active' ? '2중화 전사 진행 중' : '2중화 교차 검증';
}

function computeAnalysisStepDetail(
  debugLog?: AudioDebugSessionLog | null,
  sync?: OneStopSyncMetrics | null,
  status: OneStopStepStatus = 'pending'
): string {
  const triple = debugLog?.tripleAnalysisSummary;
  if (triple && triple.activeEngineCount > 0) {
    return `합의율 ${triple.consensusScorePercent}% (${triple.activeEngineCount}/${triple.targetEngineCount})`;
  }
  if (triple && triple.activeEngineCount === 0) {
    return '로컬 구조화 완료';
  }
  if (status === 'completed' && sync) {
    return `안건 ${sync.discussionsCount} · 화자 ${sync.speakersCount}`;
  }
  return status === 'active' ? '3중화 요약 생성 중' : '3중화 합의 요약';
}

function computeSgwSyncStepDetail(
  sync?: OneStopSyncMetrics | null,
  status: OneStopStepStatus = 'pending'
): string {
  if (status === 'completed' && sync) {
    if (typeof sync.consistencyPercent === 'number') {
      return `정합률 ${sync.consistencyPercent}%`;
    }
    return `To-Do ${sync.todosCreated}건`;
  }
  return status === 'active' ? 'MOM·일정·To-Do 저장' : 'MOM·일정·할일';
}

export function buildOneStopPipelineTrackerState(
  input: BuildTrackerStateInput
): OneStopPipelineTrackerState {
  const effectiveStage = inferEffectiveStage(input);
  const effectiveMode: OneStopPipelineMode =
    input.mode !== 'idle'
      ? input.mode
      : input.audioDebugLog
        ? 'audio'
        : effectiveStage === 'idle'
          ? 'idle'
          : 'text';

  const textSkippedIds = new Set<OneStopStepId>(
    effectiveMode === 'text' ? ['audio-processing', 'transcription'] : []
  );

  const stageOrder: OneStopStepId[] = [
    'audio-processing',
    'transcription',
    'analysis',
    'sgw-sync',
  ];

  const failedStepId =
    effectiveStage === 'error' ? inferFailedStepId(input) : null;
  const activeStepId: OneStopStepId | null =
    effectiveStage === 'audio-processing' ||
    effectiveStage === 'transcription' ||
    effectiveStage === 'analysis' ||
    effectiveStage === 'sgw-sync'
      ? effectiveStage
      : null;

  const activeIdx = activeStepId ? stageOrder.indexOf(activeStepId) : -1;
  const failedIdx = failedStepId ? stageOrder.indexOf(failedStepId) : -1;

  const steps: OneStopStepSnapshot[] = STEP_META.map((meta, idx) => {
    let status: OneStopStepStatus = 'pending';

    if (effectiveStage === 'idle') {
      status = 'pending';
    } else if (effectiveStage === 'completed') {
      status = textSkippedIds.has(meta.id) ? 'skipped' : 'completed';
    } else if (effectiveStage === 'error') {
      if (textSkippedIds.has(meta.id)) {
        status = 'skipped';
      } else if (idx < failedIdx) {
        status = 'completed';
      } else if (idx === failedIdx) {
        status = 'error';
      } else {
        status = 'pending';
      }
    } else if (activeIdx >= 0) {
      if (textSkippedIds.has(meta.id)) {
        status = 'skipped';
      } else if (idx < activeIdx) {
        status = 'completed';
      } else if (idx === activeIdx) {
        status = 'active';
      } else {
        status = 'pending';
      }
    }

    let detail = meta.idleDetail;
    if (meta.id === 'audio-processing') {
      detail = computeAudioStepDetail(input.audioDebugLog, status);
    } else if (meta.id === 'transcription') {
      detail = computeTranscriptionStepDetail(input.audioDebugLog, status);
    } else if (meta.id === 'analysis') {
      detail = computeAnalysisStepDetail(
        input.audioDebugLog,
        input.lastOneStopSync,
        status
      );
    } else if (meta.id === 'sgw-sync') {
      detail = computeSgwSyncStepDetail(input.lastOneStopSync, status);
    }

    return {
      id: meta.id,
      order: meta.order,
      label: meta.label,
      shortLabel: meta.shortLabel,
      detail,
      status,
    };
  });

  // Compute percentage cleanly
  let overallPercent = 0;
  if (effectiveStage === 'completed') {
    overallPercent = 100;
  } else if (effectiveStage === 'audio-processing') {
    if (input.audioDebugLog?.stage === 'preparing') overallPercent = 22;
    else if (input.audioDebugLog && input.audioDebugLog.chunks.length > 0) {
      const ratio =
        input.audioDebugLog.chunks.length /
        Math.max(1, input.audioDebugLog.totalChunksPlanned);
      overallPercent = Math.round(8 + ratio * 12);
    } else {
      overallPercent = 10;
    }
  } else if (effectiveStage === 'transcription') {
    const segs = input.audioDebugLog?.segments || [];
    if (segs.length > 0) {
      const done = segs.filter(
        (s) => s.status === 'done' || s.status === 'skipped'
      ).length;
      overallPercent = Math.round(28 + (done / segs.length) * 24);
    } else {
      overallPercent = 36;
    }
  } else if (effectiveStage === 'analysis') {
    overallPercent = effectiveMode === 'text' ? 55 : 68;
  } else if (effectiveStage === 'sgw-sync') {
    overallPercent = 88;
  } else if (effectiveStage === 'error') {
    overallPercent =
      failedIdx <= 0 ? 15 : failedIdx === 1 ? 40 : failedIdx === 2 ? 68 : 88;
  }

  let headline = '원스톱 4단계 자동 파이프라인 대기';
  if (effectiveStage === 'audio-processing') {
    headline = '1단계 · 음성 전처리 및 주파수 화자 분석 중';
  } else if (effectiveStage === 'transcription') {
    headline = '2단계 · 2중화 병렬 음성 전사·검증 중';
  } else if (effectiveStage === 'analysis') {
    headline = '3단계 · 3중화 AI 합의 요약·구조화 중';
  } else if (effectiveStage === 'sgw-sync') {
    headline = '4단계 · SGW·캘린더·To-Do 통합 연동 중';
  } else if (effectiveStage === 'completed') {
    headline = input.lastOneStopSync
      ? `원스톱 파이프라인 완료 (${input.lastOneStopSync.docNumber})`
      : '원스톱 파이프라인 처리 완료';
  } else if (effectiveStage === 'error') {
    headline = '원스톱 파이프라인 중단 (재시도 가능)';
  }

  const detailText =
    input.errorMessage?.trim() ||
    input.detailText?.trim() ||
    (effectiveStage === 'completed' && input.lastOneStopSync
      ? `${input.lastOneStopSync.projectName} · 화자 ${input.lastOneStopSync.speakersCount}명 · 전사 ${input.lastOneStopSync.transcriptCount}건 · 안건 ${input.lastOneStopSync.discussionsCount}건`
      : effectiveStage === 'idle'
        ? '녹음·파일 업로드 또는 텍스트 분석을 시작하면 단계별 진행 상태가 실시간 표시됩니다.'
        : headline);

  return {
    mode: effectiveMode,
    stage: effectiveStage,
    activeStepId,
    overallPercent,
    headline,
    detailText,
    steps,
  };
}
