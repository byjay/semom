import React, { useState } from 'react';
import {
  Activity,
  Check,
  Cpu,
  FileText,
  Gauge,
  RefreshCw,
  RotateCcw,
  Settings,
  Sliders,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import type {
  GroqRotationSnapshot,
  MeetingLanguageCode,
  RealtimeVoiceEngineId,
} from '../types/meeting';
import {
  applySpeedModePreset,
  type AppExportKind,
  type AppSettings,
  type AppSpeedMode,
  SPEED_MODE_PRESETS,
} from '../utils/appSettingsLogic';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  aiHealth: {
    aiConfigured: boolean;
    geminiConfigured: boolean;
    groqConfiguredCount: number;
  } | null;
  groqRotation: GroqRotationSnapshot | null;
  onRefreshStatus: () => Promise<void> | void;
  onUpdateSettings: (next: AppSettings) => void;
  onResetSettings: () => void;
  onClose: () => void;
}

type SettingsSectionTab = 'speed' | 'audio' | 'workflow' | 'status';

interface ToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({
  id,
  label,
  description,
  checked,
  onChange,
}) => (
  <label
    htmlFor={id}
    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3 cursor-pointer hover:border-blue-300 transition-colors min-h-[52px]"
  >
    <div className="min-w-0">
      <div className="text-xs font-bold text-slate-900">{label}</div>
      <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
        {description}
      </div>
    </div>
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={`setting-toggle-${id}`}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 ${
        checked ? 'bg-blue-700' : 'bg-slate-300'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  </label>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  aiHealth,
  groqRotation,
  onRefreshStatus,
  onUpdateSettings,
  onResetSettings,
  onClose,
}) => {
  const [section, setSection] = useState<SettingsSectionTab>('speed');
  const [isRefreshing, setIsRefreshing] = useState(false);

  if (!open) return null;

  const handleSpeedPreset = (mode: AppSpeedMode) => {
    onUpdateSettings(applySpeedModePreset(settings, mode));
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setIsRefreshing(false);
    }
  };

  const sectionTabs: Array<{
    id: SettingsSectionTab;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'speed', label: '속도 · 엔진', icon: Gauge },
    { id: 'audio', label: '음성 · 화자', icon: Users },
    { id: 'workflow', label: '원스톱 · MOM', icon: Workflow },
    { id: 'status', label: '서버 상태', icon: Activity },
  ];

  return (
    <div
      data-testid="settings-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 p-0 sm:p-4"
    >
      <div className="w-full max-w-[430px] max-h-[90vh] bg-slate-50 rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 bg-white border-b border-slate-200 px-4 py-3.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shrink-0">
              <Settings className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <h2
                id="settings-modal-title"
                className="text-sm font-extrabold text-slate-950 truncate"
              >
                전체 기능 제어 · 시스템 설정
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                속도 · 엔진 · 화자분리 · 원스톱 자동화 · MOM 문서 제어
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="settings-close-btn"
            onClick={onClose}
            aria-label="설정창 닫기"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="grid grid-cols-4 gap-1 bg-white border-b border-slate-200 px-3 py-2 shrink-0">
          {sectionTabs.map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`settings-tab-${tab.id}`}
                onClick={() => setSection(tab.id)}
                className={`min-h-[42px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 text-[11px] whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-blue-700 text-white font-bold shadow-xs'
                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100 font-medium'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
          {section === 'speed' && (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                    <Gauge className="h-3.5 w-3.5 text-blue-700" />
                    처리 속도 · AI 검증 프리셋
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-blue-700">
                    {SPEED_MODE_PRESETS[settings.speedMode].label}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {(['fast', 'balanced', 'precision'] as AppSpeedMode[]).map(
                    (modeKey) => {
                      const preset = SPEED_MODE_PRESETS[modeKey];
                      const selected = settings.speedMode === modeKey;
                      return (
                        <button
                          key={modeKey}
                          type="button"
                          data-testid={`speed-preset-${modeKey}`}
                          onClick={() => handleSpeedPreset(modeKey)}
                          className={`text-left rounded-xl border p-3 transition-all ${
                            selected
                              ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600'
                              : 'border-slate-200 bg-white hover:border-blue-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-slate-950">
                              {preset.label}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                                selected
                                  ? 'bg-blue-700 text-white'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {preset.badge}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-600 leading-snug">
                            {preset.description}
                          </p>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              {/* Parallel Concurrency */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    구간 병렬 처리 동시성
                  </span>
                  <span className="font-mono text-xs font-extrabold text-blue-700 tabular-nums">
                    {settings.parallelConcurrency}병렬
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      data-testid={`setting-concurrency-${n}`}
                      onClick={() =>
                        onUpdateSettings({ ...settings, parallelConcurrency: n })
                      }
                      className={`h-11 rounded-xl border text-xs font-bold tabular-nums transition-none ${
                        settings.parallelConcurrency === n
                          ? 'border-blue-700 bg-blue-700 text-white shadow-xs'
                          : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      {n}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Audio Chunk Duration */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    오디오 구간 분할 단위
                  </span>
                  <span className="text-[11px] text-slate-500">
                    길수록 호출 수 감소(빠름)
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([45, 60, 90] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      data-testid={`setting-chunk-${sec}`}
                      onClick={() =>
                        onUpdateSettings({ ...settings, audioChunkSeconds: sec })
                      }
                      className={`h-11 rounded-xl border text-xs font-bold tabular-nums transition-none ${
                        settings.audioChunkSeconds === sec
                          ? 'border-blue-700 bg-blue-700 text-white shadow-xs'
                          : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      {sec}초 단위
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <ToggleRow
                  id="dual-asr"
                  label="음성인식(ASR) 2중 교차 검증"
                  description="Groq Whisper와 Gemini 전사를 비교 검증합니다. 끄면 단일 엔진으로 즉시 전사됩니다."
                  checked={settings.enableDualAsr}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, enableDualAsr: v })
                  }
                />
                <ToggleRow
                  id="triple-analysis"
                  label="AI 요약 · MOM 3중 합의 분석"
                  description="Llama 70B · 8B · Gemini 3개 엔진을 교차 합의합니다. 끄면 주력 1개 엔진으로 고속 생성합니다."
                  checked={settings.enableTripleAnalysis}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, enableTripleAnalysis: v })
                  }
                />
                <ToggleRow
                  id="auto-lang-probe"
                  label="앞부분 음성 언어 사전 자동 감지"
                  description="장시간 녹음 시 앞 10초에서 회의 언어를 먼저 탐지해 전사 정확도를 높입니다."
                  checked={settings.autoDetectLanguage}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, autoDetectLanguage: v })
                  }
                />
                <ToggleRow
                  id="skip-silent"
                  label="무음 구간 자동 스킵"
                  description="발화가 없는 침묵 구간은 AI 전사를 건너뛰어 속도와 비용을 절감합니다."
                  checked={settings.skipSilentSegments}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, skipSilentSegments: v })
                  }
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                <label
                  htmlFor="setting-default-lang"
                  className="block text-xs font-bold text-slate-900"
                >
                  기본 회의 언어
                </label>
                <select
                  id="setting-default-lang"
                  value={settings.defaultLanguage}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      defaultLanguage: e.target.value as MeetingLanguageCode,
                    })
                  }
                  className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  <option value="auto">자동 감지 (Auto)</option>
                  <option value="ko">한국어 (ko)</option>
                  <option value="en">English (en)</option>
                  <option value="ja">日本語 (ja)</option>
                  <option value="zh">中文 (zh)</option>
                </select>
              </div>
            </>
          )}

          {section === 'audio' && (
            <div className="space-y-3">
              <ToggleRow
                id="acoustic-diarize"
                label="성문 주파수(F0) 정밀 화자 분리"
                description="FFmpeg YIN 기본주파수(Hz)와 스펙트럼 대역 분석으로 화자 수·발화 점유율을 분리합니다."
                checked={settings.enableAcousticDiarization}
                onChange={(v) =>
                  onUpdateSettings({ ...settings, enableAcousticDiarization: v })
                }
              />

              <ToggleRow
                id="acoustic-offline-fallback"
                label="오프라인 · API 키 미등록 시 성문 자동 분석 폴백"
                description="클라우드 전사 API 키가 없거나 네트워크가 지연되어도 오디오 디코딩·화자 분리·MOM 생성을 중단 없이 완료합니다."
                checked={settings.acousticOfflineFallback}
                onChange={(v) =>
                  onUpdateSettings({ ...settings, acousticOfflineFallback: v })
                }
              />

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    기본 예상 화자 수
                  </span>
                  <span className="text-[11px] font-semibold text-blue-700">
                    {settings.defaultExpectedSpeakerCount
                      ? `${settings.defaultExpectedSpeakerCount}명 고정`
                      : '자동 탐지'}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {[null, 2, 3, 4, 5, 6].map((cnt) => (
                    <button
                      key={String(cnt)}
                      type="button"
                      data-testid={`setting-speaker-${cnt ?? 'auto'}`}
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          defaultExpectedSpeakerCount: cnt,
                        })
                      }
                      className={`h-11 rounded-xl border text-xs font-bold transition-colors ${
                        settings.defaultExpectedSpeakerCount === cnt
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {cnt === null ? '자동' : `${cnt}명`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                <span className="block text-xs font-bold text-slate-900">
                  실시간 녹음 음성인식 엔진
                </span>
                <div className="grid grid-cols-1 gap-1.5">
                  {(
                    [
                      {
                        id: 'dual-hybrid',
                        title: '듀얼 하이브리드 (추천)',
                        desc: '브라우저 실시간 자막 + 서버 VAD 조각 전사를 동시에 활용합니다.',
                      },
                      {
                        id: 'webspeech',
                        title: '브라우저 W3C 실시간 자막 우선',
                        desc: '서버 호출 부담 없이 즉각적인 한국어/영어 자막을 기록합니다.',
                      },
                      {
                        id: 'vad-chunk',
                        title: '서버 VAD 무음 구간 분할 전사',
                        desc: '발화가 끝날 때마다 서버 Whisper로 고품질 전사를 누적합니다.',
                      },
                    ] as Array<{
                      id: RealtimeVoiceEngineId;
                      title: string;
                      desc: string;
                    }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          defaultRealtimeEngine: opt.id,
                        })
                      }
                      className={`text-left rounded-xl border px-3 py-2.5 transition-colors ${
                        settings.defaultRealtimeEngine === opt.id
                          ? 'border-blue-600 bg-blue-50/70'
                          : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900">
                        {opt.title}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {section === 'workflow' && (
            <div className="space-y-3">
              <div className="space-y-2">
                <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 px-0.5">
                  <Workflow className="h-3.5 w-3.5 text-blue-700" />
                  원스톱 파이프라인 · 자동 동기화
                </div>
                <ToggleRow
                  id="sync-todos"
                  label="실행 과제(To-Do) 자동 동기화"
                  description="분석 완료 즉시 회사별·날짜별 실행 과제를 할일 보드에 자동 등록합니다."
                  checked={settings.autoSyncTodos}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, autoSyncTodos: v })
                  }
                />
                <ToggleRow
                  id="sync-schedule"
                  label="프로젝트 캘린더 일정 자동 연동"
                  description="분석된 회의 일시와 참석자를 프로젝트 일정에 자동 연결합니다."
                  checked={settings.autoSyncSchedule}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, autoSyncSchedule: v })
                  }
                />
                <ToggleRow
                  id="auto-open-mom"
                  label="분석 완료 후 공식 MOM 탭 자동 이동"
                  description="음성/텍스트 분석 완료 즉시 공식 MINUTES of MEETING 양식 화면을 엽니다."
                  checked={settings.autoOpenMomAfterAnalysis}
                  onChange={(v) =>
                    onUpdateSettings({
                      ...settings,
                      autoOpenMomAfterAnalysis: v,
                    })
                  }
                />
                <ToggleRow
                  id="auto-pdf"
                  label="완료 후 공식 MOM PDF 자동 저장"
                  description="원스톱 완료 즉시 A4 공식 MOM PDF 다운로드를 실행합니다."
                  checked={settings.autoDownloadPdf}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, autoDownloadPdf: v })
                  }
                />
                <ToggleRow
                  id="auto-email"
                  label="완료 후 참석자 자동 이메일 송부"
                  description="참석자 이메일이 확보된 경우 공식 MOM과 요약 보고서를 자동 발송합니다."
                  checked={settings.autoDispatchEmail}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, autoDispatchEmail: v })
                  }
                />
                <ToggleRow
                  id="auto-tts"
                  label="완료 후 AI 음성 브리핑(TTS) 자동 생성"
                  description="회의 핵심 요약 음성 브리핑을 자동으로 합성합니다."
                  checked={settings.autoGenerateTts}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, autoGenerateTts: v })
                  }
                />
              </div>

              {/* UI Display Toggles */}
              <div className="space-y-2 pt-1">
                <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 px-0.5">
                  <Sliders className="h-3.5 w-3.5 text-blue-700" />
                  화면 표시 요소 제어
                </div>
                <ToggleRow
                  id="show-tracker"
                  label="원스톱 진행 상태 추적 바 표시"
                  description="오디오 처리 → 전사 → AI 분석 → SGW 연동 단계별 진행 상태를 표시합니다."
                  checked={settings.showPipelineTracker}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, showPipelineTracker: v })
                  }
                />
                <ToggleRow
                  id="show-toc"
                  label="MOM 주요 안건 목차(TOC) 내비게이션 표시"
                  description="공식 MOM 문서 상단에 클릭 가능한 주요 안건 목차 바를 표시합니다."
                  checked={settings.showMomAgendaToc}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, showMomAgendaToc: v })
                  }
                />
                <ToggleRow
                  id="show-topic-bar"
                  label="핵심 토픽 키워드 필터 바 표시"
                  description="상단 토픽 태그를 클릭해 관련 안건·발화·할일을 즉시 필터링합니다."
                  checked={settings.showTopicKeywordBar}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, showTopicKeywordBar: v })
                  }
                />
                <ToggleRow
                  id="show-chart"
                  label="MOM 회의 카테고리 차트 표시"
                  description="MOM 상단에 카테고리별 회의 분포 차트를 표시합니다."
                  checked={settings.showCategoryChart}
                  onChange={(v) =>
                    onUpdateSettings({ ...settings, showCategoryChart: v })
                  }
                />
              </div>

              {/* Document Defaults */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-blue-700" />
                  새 회의록 · 공식 MOM 기본값
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="def-org"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      기본 조직명
                    </label>
                    <input
                      id="def-org"
                      value={settings.defaultOrganizationName}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          defaultOrganizationName: e.target.value,
                        })
                      }
                      placeholder="SEASTAR"
                      className="w-full h-10 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="def-dept"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      기본 부서
                    </label>
                    <input
                      id="def-dept"
                      value={settings.defaultDepartment}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          defaultDepartment: e.target.value,
                        })
                      }
                      placeholder="예: 기술설계팀"
                      className="w-full h-10 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="def-author"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      기본 작성자
                    </label>
                    <input
                      id="def-author"
                      value={settings.defaultAuthor}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          defaultAuthor: e.target.value,
                        })
                      }
                      placeholder="예: 홍길동 수석"
                      className="w-full h-10 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="def-host"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      기본 주최사
                    </label>
                    <input
                      id="def-host"
                      value={settings.defaultHostCompany}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          defaultHostCompany: e.target.value,
                        })
                      }
                      placeholder="예: SEASTAR"
                      className="w-full h-10 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="def-export-kind"
                    className="block text-[11px] font-semibold text-slate-600 mb-1"
                  >
                    기본 원클릭 출력 문서 양식
                  </label>
                  <select
                    id="def-export-kind"
                    value={settings.defaultExportKind}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        defaultExportKind: e.target.value as AppExportKind,
                      })
                    }
                    className="w-full h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="mom">공식 MOM 양식 (SEASTAR)</option>
                    <option value="combined">통합본 (공식 MOM + AI 요약)</option>
                    <option value="summary">핵심 회의 요약 보고서</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {section === 'status' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                    <Cpu className="h-3.5 w-3.5 text-blue-700" />
                    실시간 음성 · AI 엔진 연결 상태
                  </span>
                  <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={isRefreshing}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                    />
                    <span>갱신</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <div className="text-[11px] text-slate-500">FFmpeg · 성문(F0)</div>
                    <div className="mt-0.5 font-extrabold text-emerald-700">
                      활성화 (로컬 정상)
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <div className="text-[11px] text-slate-500">클라우드 AI 키</div>
                    <div
                      className={`mt-0.5 font-extrabold ${
                        aiHealth?.aiConfigured
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {aiHealth?.aiConfigured
                        ? '연결됨'
                        : '미등록 (성문 폴백 활성)'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <div className="text-[11px] text-slate-500">Gemini 엔진</div>
                    <div className="mt-0.5 font-bold text-slate-800">
                      {aiHealth?.geminiConfigured ? '정상 구성됨' : '미등록'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <div className="text-[11px] text-slate-500">Groq 5슬롯 로테이션</div>
                    <div className="mt-0.5 font-bold text-slate-800 tabular-nums">
                      {groqRotation?.configuredCount ??
                        aiHealth?.groqConfiguredCount ??
                        0}
                      /5 슬롯 활성
                    </div>
                  </div>
                </div>

                {groqRotation && (
                  <div className="grid grid-cols-5 gap-1.5 pt-1">
                    {groqRotation.slots.map((slot) => (
                      <div
                        key={slot.slotIndex}
                        className={`rounded-lg border px-1.5 py-2 text-center text-[10px] ${
                          slot.configured && slot.status === 'ready'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : slot.configured
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-slate-200 bg-slate-50 text-slate-500'
                        }`}
                      >
                        <div className="font-mono font-bold">#{slot.slotIndex}</div>
                        <div className="truncate mt-0.5">
                          {!slot.configured
                            ? '대기'
                            : slot.status === 'ready'
                              ? '정상'
                              : slot.status}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-[11px] text-slate-500 leading-relaxed bg-slate-100 rounded-lg px-3 py-2">
                  보안 정책상 API 키는 UI에 직접 입력하지 않으며 서버 환경변수(Secrets)에서 안전하게 관리됩니다. 키가 미등록된 상태에서도 FFmpeg 음향 디코딩, 주파수(F0) 화자 분리, 실시간 자막, 로컬 MOM 구조화가 정상 작동합니다.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 bg-white border-t border-slate-200 px-4 py-3 shrink-0">
          <button
            type="button"
            data-testid="settings-reset-btn"
            onClick={onResetSettings}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>기본값 초기화</span>
          </button>
          <button
            type="button"
            data-testid="settings-done-btn"
            onClick={onClose}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Check className="h-4 w-4" />
            <span>적용 · 닫기</span>
          </button>
        </div>
      </div>
    </div>
  );
};
