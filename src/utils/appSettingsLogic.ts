import type {
  MeetingLanguageCode,
  RealtimeVoiceEngineId,
} from '../types/meeting.ts';

export type AppSpeedMode = 'fast' | 'balanced' | 'precision';
export type AppExportKind = 'combined' | 'mom' | 'summary';

export interface AppSettings {
  // 1. 처리 속도 · AI 엔진 제어
  speedMode: AppSpeedMode;
  parallelConcurrency: number;
  enableDualAsr: boolean;
  enableTripleAnalysis: boolean;
  audioChunkSeconds: 45 | 60 | 90;
  skipSilentSegments: boolean;
  autoDetectLanguage: boolean;
  defaultLanguage: MeetingLanguageCode;

  // 2. 화자 · 성문(F0) · 음성분석 제어
  enableAcousticDiarization: boolean;
  defaultExpectedSpeakerCount: number | null;
  defaultRealtimeEngine: RealtimeVoiceEngineId;
  acousticOfflineFallback: boolean;

  // 3. 원스톱 자동화 · SGW 그룹웨어 연동
  autoDownloadPdf: boolean;
  autoDispatchEmail: boolean;
  autoGenerateTts: boolean;
  autoSyncTodos: boolean;
  autoSyncSchedule: boolean;
  autoOpenMomAfterAnalysis: boolean;
  showPipelineTracker: boolean;

  // 4. 공식 MOM 문서 · 화면 표시 제어
  defaultOrganizationName: string;
  defaultDepartment: string;
  defaultAuthor: string;
  defaultHostCompany: string;
  defaultExportKind: AppExportKind;
  showTopicKeywordBar: boolean;
  showMomAgendaToc: boolean;
  showCategoryChart: boolean;
}

export const APP_SETTINGS_STORAGE_KEY = 'sgw.app.settings.v1';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  speedMode: 'balanced',
  parallelConcurrency: 3,
  enableDualAsr: true,
  enableTripleAnalysis: true,
  audioChunkSeconds: 60,
  skipSilentSegments: true,
  autoDetectLanguage: true,
  defaultLanguage: 'auto',

  enableAcousticDiarization: true,
  defaultExpectedSpeakerCount: null,
  defaultRealtimeEngine: 'dual-hybrid',
  acousticOfflineFallback: true,

  autoDownloadPdf: false,
  autoDispatchEmail: false,
  autoGenerateTts: false,
  autoSyncTodos: true,
  autoSyncSchedule: true,
  autoOpenMomAfterAnalysis: false,
  showPipelineTracker: true,

  defaultOrganizationName: 'SEASTAR',
  defaultDepartment: '',
  defaultAuthor: '',
  defaultHostCompany: '',
  defaultExportKind: 'mom',
  showTopicKeywordBar: true,
  showMomAgendaToc: true,
  showCategoryChart: true,
};

export interface SpeedModePresetMeta {
  mode: AppSpeedMode;
  label: string;
  badge: string;
  description: string;
  parallelConcurrency: number;
  enableDualAsr: boolean;
  enableTripleAnalysis: boolean;
  audioChunkSeconds: 45 | 60 | 90;
  autoDetectLanguage: boolean;
}

export const SPEED_MODE_PRESETS: Record<AppSpeedMode, SpeedModePresetMeta> = {
  fast: {
    mode: 'fast',
    label: '초고속 단일 엔진',
    badge: '최대 4~6x 빠름',
    description:
      '가장 빠른 단일 전사·요약 엔진 + 4병렬 처리로 대기 시간을 최소화합니다.',
    parallelConcurrency: 4,
    enableDualAsr: false,
    enableTripleAnalysis: false,
    audioChunkSeconds: 90,
    autoDetectLanguage: false,
  },
  balanced: {
    mode: 'balanced',
    label: '균형 스마트 검증',
    badge: '기본 추천',
    description:
      '3병렬 고속 처리에 제한시간 기반 2중/3중 교차 검증을 결합해 속도와 정확도를 함께 확보합니다.',
    parallelConcurrency: 3,
    enableDualAsr: true,
    enableTripleAnalysis: true,
    audioChunkSeconds: 60,
    autoDetectLanguage: true,
  },
  precision: {
    mode: 'precision',
    label: '정밀 2중/3중 전체검증',
    badge: '최고 정확도',
    description:
      '모든 구간 노이즈 제거·무음 정밀 분할·2중 ASR 및 3중 합의 분석을 끝까지 대기해 검증합니다.',
    parallelConcurrency: 2,
    enableDualAsr: true,
    enableTripleAnalysis: true,
    audioChunkSeconds: 45,
    autoDetectLanguage: true,
  },
};

function clampConcurrency(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_APP_SETTINGS.parallelConcurrency;
  return Math.max(1, Math.min(5, Math.round(num)));
}

function normalizeChunkSeconds(val: unknown): 45 | 60 | 90 {
  const num = Number(val);
  if (num === 45 || num === 60 || num === 90) return num;
  if (num <= 52) return 45;
  if (num >= 75) return 90;
  return 60;
}

function normalizeExpectedSpeakers(val: unknown): number | null {
  if (val === null || val === undefined || val === '' || val === 'auto') {
    return null;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num < 1) return null;
  return Math.min(12, Math.round(num));
}

export function normalizeAppSettings(
  raw?: Partial<AppSettings> | null
): AppSettings {
  const src = raw || {};
  const speedMode: AppSpeedMode =
    src.speedMode === 'fast' ||
    src.speedMode === 'balanced' ||
    src.speedMode === 'precision'
      ? src.speedMode
      : DEFAULT_APP_SETTINGS.speedMode;

  const defaultRealtimeEngine: RealtimeVoiceEngineId =
    src.defaultRealtimeEngine === 'webspeech' ||
    src.defaultRealtimeEngine === 'vad-chunk' ||
    src.defaultRealtimeEngine === 'dual-hybrid'
      ? src.defaultRealtimeEngine
      : DEFAULT_APP_SETTINGS.defaultRealtimeEngine;

  const defaultExportKind: AppExportKind =
    src.defaultExportKind === 'combined' ||
    src.defaultExportKind === 'mom' ||
    src.defaultExportKind === 'summary'
      ? src.defaultExportKind
      : DEFAULT_APP_SETTINGS.defaultExportKind;

  return {
    speedMode,
    parallelConcurrency: clampConcurrency(
      src.parallelConcurrency ?? DEFAULT_APP_SETTINGS.parallelConcurrency
    ),
    enableDualAsr:
      typeof src.enableDualAsr === 'boolean'
        ? src.enableDualAsr
        : DEFAULT_APP_SETTINGS.enableDualAsr,
    enableTripleAnalysis:
      typeof src.enableTripleAnalysis === 'boolean'
        ? src.enableTripleAnalysis
        : DEFAULT_APP_SETTINGS.enableTripleAnalysis,
    audioChunkSeconds: normalizeChunkSeconds(
      src.audioChunkSeconds ?? DEFAULT_APP_SETTINGS.audioChunkSeconds
    ),
    skipSilentSegments:
      typeof src.skipSilentSegments === 'boolean'
        ? src.skipSilentSegments
        : DEFAULT_APP_SETTINGS.skipSilentSegments,
    autoDetectLanguage:
      typeof src.autoDetectLanguage === 'boolean'
        ? src.autoDetectLanguage
        : DEFAULT_APP_SETTINGS.autoDetectLanguage,
    defaultLanguage:
      typeof src.defaultLanguage === 'string' && src.defaultLanguage.trim()
        ? src.defaultLanguage.trim()
        : DEFAULT_APP_SETTINGS.defaultLanguage,

    enableAcousticDiarization:
      typeof src.enableAcousticDiarization === 'boolean'
        ? src.enableAcousticDiarization
        : DEFAULT_APP_SETTINGS.enableAcousticDiarization,
    defaultExpectedSpeakerCount: normalizeExpectedSpeakers(
      src.defaultExpectedSpeakerCount
    ),
    defaultRealtimeEngine,
    acousticOfflineFallback:
      typeof src.acousticOfflineFallback === 'boolean'
        ? src.acousticOfflineFallback
        : DEFAULT_APP_SETTINGS.acousticOfflineFallback,

    autoDownloadPdf: Boolean(src.autoDownloadPdf),
    autoDispatchEmail: Boolean(src.autoDispatchEmail),
    autoGenerateTts: Boolean(src.autoGenerateTts),
    autoSyncTodos:
      typeof src.autoSyncTodos === 'boolean'
        ? src.autoSyncTodos
        : DEFAULT_APP_SETTINGS.autoSyncTodos,
    autoSyncSchedule:
      typeof src.autoSyncSchedule === 'boolean'
        ? src.autoSyncSchedule
        : DEFAULT_APP_SETTINGS.autoSyncSchedule,
    autoOpenMomAfterAnalysis: Boolean(src.autoOpenMomAfterAnalysis),
    showPipelineTracker:
      typeof src.showPipelineTracker === 'boolean'
        ? src.showPipelineTracker
        : DEFAULT_APP_SETTINGS.showPipelineTracker,

    defaultOrganizationName:
      typeof src.defaultOrganizationName === 'string'
        ? src.defaultOrganizationName.trim() || 'SEASTAR'
        : DEFAULT_APP_SETTINGS.defaultOrganizationName,
    defaultDepartment:
      typeof src.defaultDepartment === 'string' ? src.defaultDepartment.trim() : '',
    defaultAuthor:
      typeof src.defaultAuthor === 'string' ? src.defaultAuthor.trim() : '',
    defaultHostCompany:
      typeof src.defaultHostCompany === 'string'
        ? src.defaultHostCompany.trim()
        : '',
    defaultExportKind,
    showTopicKeywordBar:
      typeof src.showTopicKeywordBar === 'boolean'
        ? src.showTopicKeywordBar
        : DEFAULT_APP_SETTINGS.showTopicKeywordBar,
    showMomAgendaToc:
      typeof src.showMomAgendaToc === 'boolean'
        ? src.showMomAgendaToc
        : DEFAULT_APP_SETTINGS.showMomAgendaToc,
    showCategoryChart:
      typeof src.showCategoryChart === 'boolean'
        ? src.showCategoryChart
        : DEFAULT_APP_SETTINGS.showCategoryChart,
  };
}

export function applySpeedModePreset(
  current: AppSettings,
  mode: AppSpeedMode
): AppSettings {
  const preset = SPEED_MODE_PRESETS[mode];
  return normalizeAppSettings({
    ...current,
    speedMode: mode,
    parallelConcurrency: preset.parallelConcurrency,
    enableDualAsr: preset.enableDualAsr,
    enableTripleAnalysis: preset.enableTripleAnalysis,
    audioChunkSeconds: preset.audioChunkSeconds,
    autoDetectLanguage: preset.autoDetectLanguage,
  });
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore SSR or restricted storage
  }
  return null;
}

export function loadAppSettings(storage?: StorageLike | null): AppSettings {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return { ...DEFAULT_APP_SETTINGS };
  try {
    const raw = store.getItem(APP_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return normalizeAppSettings(parsed);
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export function saveAppSettings(
  settings: AppSettings,
  storage?: StorageLike | null
): AppSettings {
  const normalized = normalizeAppSettings(settings);
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (store) {
    try {
      store.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore quota or privacy mode errors
    }
  }
  return normalized;
}

export function resetAppSettings(storage?: StorageLike | null): AppSettings {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (store?.removeItem) {
    try {
      store.removeItem(APP_SETTINGS_STORAGE_KEY);
    } catch {
      // Ignore
    }
  } else if (store) {
    saveAppSettings(DEFAULT_APP_SETTINGS, store);
  }
  return { ...DEFAULT_APP_SETTINGS };
}
