import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  FileAudio,
  FileText,
  Keyboard,
  ListTodo,
  Loader2,
  Mail,
  MessageSquareText,
  Mic,
  Play,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Square,
  Star,
  Table2,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import type {
  AudioDebugSessionLog,
  DirectoryContact,
  GroqRotationSnapshot,
  GroupwareCategory,
  KeyActionItem,
  MeetingLanguageCode,
  MeetingMemo,
  RealtimeVoiceEngineId,
  TranscriptTurn,
  VoiceAcousticAnalysis,
} from '../types/meeting';
import {
  chooseSupportedRecorderMimeType,
  formatDetectedLanguageLabel,
  normalizeAudioMimeType,
  safeParseJsonResponse,
  verifyTranscriptQuality,
} from '../utils/audioAnalysisLogic';
import {
  createWebAudioVadMonitor,
  type LiveAcousticSample,
  REALTIME_VOICE_ENGINE_REVIEWS,
  SELECTABLE_REALTIME_ENGINES,
  type WebAudioVadController,
} from '../utils/realtimeSpeechEngines';
import { analyzeAcousticSpeakersFromSamples } from '../utils/voiceAcousticDiarizer';
import {
  buildQuickShareEmailDraft,
  buildTtsScriptFromMemo,
  classifyDiscussionSentiment,
  type DiscussionFilterMode,
  filterDiscussionsForView,
  type FollowUpEmailDraft,
  formatAutoDocDate,
  formatAutoMeetingDateTime,
  generateMarkdownReport,
  sortActionItemsByDate,
  type TtsBriefingMode,
} from '../utils/momLogic';
import {
  buildSummarySyncLinks,
  findActiveTranscriptTurnId,
  formatSecondsToTimestamp,
  matchTextToBestTranscriptTurn,
  parseTimestampToSeconds,
  type TranscriptSyncMatch,
} from '../utils/transcriptSyncLogic';
import { doesTextMatchKeyword } from '../utils/topicKeywordLogic';
import { downloadMomAsPdf } from '../utils/momPdfExport';
import { AcousticSpeakerPanel } from './AcousticSpeakerPanel';
import { ActionScheduleBoard } from './ActionScheduleBoard';
import { DiscussionStatusDashboard } from './DiscussionStatusDashboard';
import {
  DualAsrVerificationCard,
  TripleAnalysisConsensusCard,
} from './EngineVerificationPanel';
import { OneClickOutputBar } from './OneClickOutputBar';
import { OneStopPipelineTracker } from './OneStopPipelineTracker';
import { RelatedProjectMeetingsSidebar } from './RelatedProjectMeetingsSidebar';
import { SyncedAudioBar } from './SyncedAudioBar';
import {
  buildOneStopPipelineTrackerState,
  type OneStopPipelineMode,
  type OneStopPipelineStage,
} from '../utils/oneStopPipelineTracker';
import type { AppSettings } from '../utils/appSettingsLogic';
import {
  AppIconAnalyze,
  AppIconBusinessCard,
  AppIconCalendarSort,
  AppIconPdfDownload,
  AppIconRecord,
  AppIconUploadAudio,
} from './SgwIcons';

const CATEGORY_OPTIONS: GroupwareCategory[] = [
  '공정·업무협의',
  '기술·설계미팅',
  '주간정기회의',
  '경영·계약협의',
];

type StudioSectionFilter = 'all' | 'transcript' | 'analysis' | 'actions' | 'tts';

export interface OneStopAutomationOptions {
  autoDownloadPdf: boolean;
  autoDispatchEmail: boolean;
  autoGenerateTts: boolean;
}

export interface OneStopPipelineSummary {
  meetingId: string;
  docNumber: string;
  projectName: string;
  speakersCount: number;
  transcriptCount: number;
  discussionsCount: number;
  todosCreated: number;
  todosReconciled?: number;
  directoryAdded: number;
  scheduleSynced: boolean;
  consistencyPercent?: number;
  missingEmailCount?: number;
  pdfAutoSaved?: boolean;
  emailAutoDispatched?: boolean;
  ttsAutoRequested?: boolean;
  completedAt?: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface VoiceTextStudioProps {
  memo: MeetingMemo;
  meetings?: MeetingMemo[];
  directory: DirectoryContact[];
  onUpdateMemo: (updater: (prev: MeetingMemo) => MeetingMemo) => void;
  onSelectMeeting?: (meeting: MeetingMemo) => void;
  onRunTextAnalysis: (
    rawText: string,
    overrideAcoustic?: VoiceAcousticAnalysis | null
  ) => Promise<void>;
  onRunAudioAnalysis: (
    audioBase64: string,
    mimeType: string,
    options?: {
      fileName?: string;
      liveTranscriptHint?: string;
      expectedSpeakerCount?: number | null;
      language?: MeetingLanguageCode;
    }
  ) => Promise<void>;
  onRunStreamingAudioAnalysis?: (params: {
    fileOrBlob: Blob;
    mimeType: string;
    fileName: string;
    liveTranscriptHint?: string;
    expectedSpeakerCount?: number | null;
    language?: MeetingLanguageCode;
    onProgress?: (stage: string) => void;
  }) => Promise<void>;
  onOpenBusinessCardModal: () => void;
  onGoToSpeakersTab: () => void;
  onGoToMomTab: () => void;
  onGoToCalendarTab?: () => void;
  onGoToTodosTab?: () => void;
  onOpenEmailModal: () => void;
  onOpenEmailWithDraft?: (draft: FollowUpEmailDraft) => void;
  onSyncActionItemsToTodos: () => Promise<void>;
  onSyncToSchedule?: () => Promise<void>;
  onTriggerFollowUpEmail: (
    item: KeyActionItem,
    kind: '재반송·확인요청' | '리마인드'
  ) => void;
  lastOneStopSync?: OneStopPipelineSummary | null;
  oneStopStage?: OneStopPipelineStage;
  oneStopMode?: OneStopPipelineMode;
  automationOptions?: OneStopAutomationOptions;
  onChangeAutomationOptions?: (next: OneStopAutomationOptions) => void;
  pendingAudioFile?: File | null;
  onConsumePendingAudioFile?: () => void;
  pendingAutoRecord?: boolean;
  onConsumePendingAutoRecord?: () => void;
  audioDebugLog?: AudioDebugSessionLog | null;
  onClearAudioDebugLog?: () => void;
  groqRotation?: GroqRotationSnapshot | null;
  aiHealth?: {
    aiConfigured: boolean;
    geminiConfigured: boolean;
    groqConfiguredCount: number;
  } | null;
  onRefreshGroqStatus?: () => void;
  activeTopicKeyword?: string | null;
  onSelectTopicKeyword?: (kw: string | null) => void;
  appSettings?: AppSettings;
  onOpenSettings?: () => void;
  isAnalyzing: boolean;
  analysisError: string | null;
  onDismissError: () => void;
}

export const VoiceTextStudio: React.FC<VoiceTextStudioProps> = ({
  memo,
  meetings = [],
  directory,
  onUpdateMemo,
  onSelectMeeting,
  onRunTextAnalysis,
  onRunAudioAnalysis,
  onRunStreamingAudioAnalysis,
  onOpenBusinessCardModal,
  onGoToSpeakersTab,
  onGoToMomTab,
  onGoToCalendarTab,
  onGoToTodosTab,
  onOpenEmailModal,
  onOpenEmailWithDraft,
  onSyncActionItemsToTodos,
  onSyncToSchedule,
  onTriggerFollowUpEmail,
  lastOneStopSync = null,
  oneStopStage = 'idle',
  oneStopMode = 'idle',
  automationOptions = {
    autoDownloadPdf: false,
    autoDispatchEmail: false,
    autoGenerateTts: false,
  },
  onChangeAutomationOptions,
  pendingAudioFile = null,
  onConsumePendingAudioFile,
  pendingAutoRecord = false,
  onConsumePendingAutoRecord,
  audioDebugLog = null,
  onClearAudioDebugLog,
  groqRotation = null,
  aiHealth = null,
  onRefreshGroqStatus,
  activeTopicKeyword = null,
  onSelectTopicKeyword,
  appSettings,
  onOpenSettings,
  isAnalyzing,
  analysisError,
  onDismissError,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedInfo, setRecordedInfo] = useState<string | null>(null);
  const [liveCaption, setLiveCaption] = useState<string>('');
  const [analysisStage, setAnalysisStage] = useState<string | null>(null);
  const [sectionFilter, setSectionFilter] = useState<StudioSectionFilter>('all');
  const [discussionFilter, setDiscussionFilter] =
    useState<DiscussionFilterMode>('ALL');
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [isSyncingTodos, setIsSyncingTodos] = useState(false);
  const [isSyncingSchedule, setIsSyncingSchedule] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [showMetaForm, setShowMetaForm] = useState(false);
  const [showSummaryEdit, setShowSummaryEdit] = useState(false);
  const [dateOrganizedNotice, setDateOrganizedNotice] = useState<string | null>(
    null
  );
  const [ttsMode, setTtsMode] = useState<TtsBriefingMode>('summary');
  const [isSynthesizingTts, setIsSynthesizingTts] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [isDragOverAudio, setIsDragOverAudio] = useState(false);

  // Source audio + bidirectional transcript-summary synchronization state
  const [sourceAudioUrl, setSourceAudioUrl] = useState<string | null>(null);
  const [sourceAudioLabel, setSourceAudioLabel] = useState<string | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[] | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isPlayingSource, setIsPlayingSource] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [autoScrollTranscript, setAutoScrollTranscript] = useState(true);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [activeSummaryAnchorKey, setActiveSummaryAnchorKey] = useState<string | null>(null);
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [speakerFilterId, setSpeakerFilterId] = useState<string>('ALL');

  // Real-time voice typing engines & Audio server diagnostics
  const [voiceEngine, setVoiceEngine] = useState<RealtimeVoiceEngineId>(
    appSettings?.defaultRealtimeEngine || 'dual-hybrid'
  );
  const [speechLang, setSpeechLang] = useState<'auto' | 'ko-KR' | 'en-US'>(() =>
    appSettings?.defaultLanguage === 'en'
      ? 'en-US'
      : appSettings?.defaultLanguage === 'ko'
        ? 'ko-KR'
        : 'auto'
  );
  const [expectedSpeakerCount, setExpectedSpeakerCount] = useState<number | null>(
    appSettings?.defaultExpectedSpeakerCount ?? null
  );
  const [vadLevel, setVadLevel] = useState(0);
  const [vadSpeaking, setVadSpeaking] = useState(false);
  const [vadChunksSent, setVadChunksSent] = useState(0);
  const [liveAcoustic, setLiveAcoustic] = useState<LiveAcousticSample | null>(null);
  const [isRecalibrating, setIsRecalibrating] = useState(false);
  const [showEngineReview, setShowEngineReview] = useState(false);
  const [showDebugPanel, setShowDebugPanel] = useState(false);
  const [copiedDebugLog, setCopiedDebugLog] = useState(false);
  const [hasRetryAudio, setHasRetryAudio] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const vadSubRecorderRef = useRef<MediaRecorder | null>(null);
  const vadMonitorRef = useRef<WebAudioVadController | null>(null);
  const shouldUseVadSubRecorderRef = useRef<boolean>(false);
  const isRecordingRef = useRef<boolean>(false);
  const vadCapturedLinesRef = useRef<string[]>([]);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordStartTimeRef = useRef<number>(0);
  const liveCapturedRef = useRef<string>('');
  const lastAudioInputRef = useRef<{
    blob: Blob;
    mimeType: string;
    fileName: string;
    liveTranscriptHint?: string;
    expectedSpeakerCount?: number | null;
    language: MeetingLanguageCode;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoTtsSyncRef = useRef<string | null>(null);
  const sourceAudioRef = useRef<HTMLAudioElement | null>(null);
  const sourceAudioUrlRef = useRef<string | null>(null);
  const decodedSamplesRef = useRef<{
    samples: Float32Array;
    sampleRate: number;
  } | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);
  const summaryPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (audioDebugLog?.stage === 'error') {
      setShowDebugPanel(true);
    }
  }, [audioDebugLog?.stage]);

  useEffect(() => {
    if (!appSettings || isRecording || isAnalyzing) return;
    setVoiceEngine(appSettings.defaultRealtimeEngine);
    setSpeechLang(
      appSettings.defaultLanguage === 'en'
        ? 'en-US'
        : appSettings.defaultLanguage === 'ko'
          ? 'ko-KR'
          : 'auto'
    );
    setExpectedSpeakerCount(appSettings.defaultExpectedSpeakerCount);
  }, [
    appSettings?.defaultRealtimeEngine,
    appSettings?.defaultLanguage,
    appSettings?.defaultExpectedSpeakerCount,
  ]);

  useEffect(() => {
    return () => {
      isRecordingRef.current = false;
      if (timerRef.current) window.clearInterval(timerRef.current);
      vadMonitorRef.current?.stop();
      try {
        speechRecRef.current?.stop();
      } catch {
        // Ignore cleanup errors
      }
      if (ttsAudioUrl) URL.revokeObjectURL(ttsAudioUrl);
    };
  }, [ttsAudioUrl]);

  useEffect(() => {
    return () => {
      if (sourceAudioUrlRef.current) {
        URL.revokeObjectURL(sourceAudioUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (sourceAudioRef.current) {
      sourceAudioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, sourceAudioUrl]);

  const attachSourceAudioBlob = async (blob: Blob, label: string) => {
    if (sourceAudioUrlRef.current) {
      URL.revokeObjectURL(sourceAudioUrlRef.current);
    }
    const objectUrl = URL.createObjectURL(blob);
    sourceAudioUrlRef.current = objectUrl;
    setSourceAudioUrl(objectUrl);
    setSourceAudioLabel(label);
    setAudioCurrentTime(0);
    setAudioDuration(0);
    setIsPlayingSource(false);
    setWaveformPeaks(null);

    if (blob.size > 15 * 1024 * 1024) {
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      try {
        const buffer = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buffer.slice(0));
        if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
          setAudioDuration(decoded.duration);
        }
        const channel = decoded.getChannelData(0);
        decodedSamplesRef.current = {
          samples: new Float32Array(channel),
          sampleRate: decoded.sampleRate,
        };
        const barCount = 56;
        const step = Math.max(1, Math.floor(channel.length / barCount));
        const peaks: number[] = [];
        for (let i = 0; i < barCount; i += 1) {
          let maxVal = 0;
          const start = i * step;
          const end = Math.min(channel.length, start + step);
          for (let j = start; j < end; j += 1) {
            const abs = Math.abs(channel[j]);
            if (abs > maxVal) maxVal = abs;
          }
          peaks.push(Math.max(0.18, Math.min(1, Number(maxVal.toFixed(2)))));
        }
        setWaveformPeaks(peaks);
      } finally {
        await ctx.close().catch(() => undefined);
      }
    } catch {
      // Fallback waveform bars derived from transcript lengths automatically
    }
  };

  const handleRecalibrateSpeakerCount = (nextCount: number | null) => {
    setExpectedSpeakerCount(nextCount);
    const cached = decodedSamplesRef.current;
    if (!cached) return;
    const updated = analyzeAcousticSpeakersFromSamples(cached.samples, {
      sampleRate: cached.sampleRate,
      expectedSpeakerCount: nextCount,
    });
    onUpdateMemo((prev) => ({
      ...prev,
      acousticAnalysis: updated,
    }));
  };

  const handleReapplyAcousticToAi = async () => {
    if (!memo.rawInputText.trim()) return;
    setIsRecalibrating(true);
    try {
      await onRunTextAnalysis(
        memo.rawInputText,
        memo.acousticAnalysis || audioDebugLog?.acoustic || null
      );
    } finally {
      setIsRecalibrating(false);
    }
  };

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });

  const startLiveSpeechRecognition = (langCode: 'auto' | 'ko-KR' | 'en-US') => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRecCtor) return;

    const resolvedSpeechLocale =
      langCode === 'auto'
        ? typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('en')
          ? 'en-US'
          : 'ko-KR'
        : langCode;

    try {
      const rec = new SpeechRecCtor();
      rec.lang = resolvedSpeechLocale;
      rec.continuous = true;
      rec.interimResults = true;

      let committedText = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const piece = ev.results[i][0]?.transcript || '';
          if (ev.results[i].isFinal) {
            committedText = `${committedText} ${piece}`.trim();
          } else {
            interim += piece;
          }
        }
        const combined = [committedText, interim.trim()].filter(Boolean).join(' ');
        liveCapturedRef.current = combined;
        setLiveCaption(combined);
        if (combined) {
          onUpdateMemo((prev) => ({
            ...prev,
            rawInputText:
              vadCapturedLinesRef.current.length > 0 && voiceEngine === 'dual-hybrid'
                ? `${vadCapturedLinesRef.current.join('\n')}\n[실시간 자막] ${combined}`
                : combined,
          }));
        }
      };
      rec.onerror = () => {
        // Non-fatal; MediaRecorder & VAD continue safely
      };
      rec.onend = () => {
        if (isRecordingRef.current) {
          try {
            rec.start();
          } catch {
            // Browser throttled restart
          }
        }
      };
      rec.start();
      speechRecRef.current = rec;
    } catch {
      // SpeechRecognition optional enhancement only
    }
  };

  const spawnRollingVadSubRecorder = (
    stream: MediaStream,
    recorderMime: string | undefined,
    resolvedMime: string
  ) => {
    if (!isRecordingRef.current || stream.getAudioTracks().every((t) => t.readyState !== 'live')) {
      return;
    }
    try {
      const subChunks: Blob[] = [];
      const subStartedOffset = Math.max(
        0,
        Math.round((Date.now() - recordStartTimeRef.current) / 1000)
      );
      const subRec = recorderMime
        ? new MediaRecorder(stream, { mimeType: recorderMime })
        : new MediaRecorder(stream);

      subRec.ondataavailable = (ev) => {
        if (ev.data.size > 0) subChunks.push(ev.data);
      };
      subRec.onstop = async () => {
        const subBlob = new Blob(subChunks, { type: resolvedMime });
        if (subBlob.size >= 1200) {
          try {
            const res = await fetch('/api/ai/transcribe-chunk', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-mime-type': resolvedMime,
                'x-file-name': `vad-chunk-${subStartedOffset}s.webm`,
                'x-offset-seconds': String(subStartedOffset),
              },
              body: await subBlob.arrayBuffer(),
            });
            const data = await safeParseJsonResponse<{
              transcriptText?: string;
            }>(res);
            if (res.ok && data.transcriptText?.trim()) {
              vadCapturedLinesRef.current.push(data.transcriptText.trim());
              setVadChunksSent((c) => c + 1);
              const mergedVad = vadCapturedLinesRef.current.join('\n');
              liveCapturedRef.current = mergedVad;
              setLiveCaption(data.transcriptText.trim());
              onUpdateMemo((prev) => ({
                ...prev,
                rawInputText: mergedVad,
              }));
            }
          } catch {
            // Keep main full recording unaffected if interim VAD chunk fails
          }
        }
        if (isRecordingRef.current) {
          spawnRollingVadSubRecorder(stream, recorderMime, resolvedMime);
        }
      };

      vadSubRecorderRef.current = subRec;
      subRec.start(250);
    } catch {
      // Optional rolling chunk fallback
    }
  };

  const startRecording = async () => {
    onDismissError();
    if (!navigator.mediaDevices?.getUserMedia) {
      setRecordedInfo(
        '현재 브라우저에서 마이크 녹음을 지원하지 않습니다. 기존 녹음파일을 올려주세요.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const { recorderMime, uploadMime } = chooseSupportedRecorderMimeType((m) =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
      );
      const recorder = recorderMime
        ? new MediaRecorder(stream, { mimeType: recorderMime })
        : new MediaRecorder(stream);
      const resolvedMime = normalizeAudioMimeType(
        recorder.mimeType || uploadMime
      );
      chunksRef.current = [];
      vadCapturedLinesRef.current = [];
      liveCapturedRef.current = '';
      setLiveCaption('');
      setVadChunksSent(0);
      isRecordingRef.current = true;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        isRecordingRef.current = false;
        vadMonitorRef.current?.stop();
        vadMonitorRef.current = null;
        setVadLevel(0);
        setVadSpeaking(false);
        setLiveAcoustic(null);
        if (vadSubRecorderRef.current && vadSubRecorderRef.current.state !== 'inactive') {
          try {
            vadSubRecorderRef.current.stop();
          } catch {
            // Ignore sub-recorder stop error
          }
        }
        vadSubRecorderRef.current = null;

        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        try {
          speechRecRef.current?.stop();
        } catch {
          // Ignore stop errors
        }
        speechRecRef.current = null;

        const elapsedSec = Math.max(
          1,
          Math.round((Date.now() - recordStartTimeRef.current) / 1000)
        );
        const blob = new Blob(chunksRef.current, { type: resolvedMime });
        setRecordedInfo(
          `녹음 완료 (${formatTimer(elapsedSec)} · ${(blob.size / 1024).toFixed(
            1
          )} KB · ${resolvedMime})`
        );

        if (blob.size < 64) {
          setRecordedInfo(
            '녹음된 오디오 데이터가 비어 있습니다. 마이크 입력 장치를 확인한 뒤 다시 녹음해 주세요.'
          );
          return;
        }

        void attachSourceAudioBlob(
          blob,
          `실시간 녹음 (${formatTimer(elapsedSec)})`
        );

        setAnalysisStage(
          '서버 FFmpeg 음성 최적화 · 주파수 화자 수 분석 및 AI 전사 작성 중...'
        );
        const targetLang: MeetingLanguageCode =
          speechLang === 'auto' ? 'auto' : speechLang === 'en-US' ? 'en' : 'ko';
        const capturedHint = liveCapturedRef.current.trim() || undefined;
        lastAudioInputRef.current = {
          blob,
          mimeType: resolvedMime,
          fileName: 'live-recording.webm',
          liveTranscriptHint: capturedHint,
          expectedSpeakerCount,
          language: targetLang,
        };
        setHasRetryAudio(true);

        try {
          if (onRunStreamingAudioAnalysis) {
            await onRunStreamingAudioAnalysis({
              fileOrBlob: blob,
              mimeType: resolvedMime,
              fileName: 'live-recording.webm',
              liveTranscriptHint: capturedHint,
              expectedSpeakerCount,
              language: targetLang,
              onProgress: (stage: string) => setAnalysisStage(stage),
            });
          } else {
            const base64 = await blobToBase64(blob);
            await onRunAudioAnalysis(base64, resolvedMime, {
              fileName: 'live-recording.webm',
              liveTranscriptHint: capturedHint,
              expectedSpeakerCount,
              language: targetLang,
            });
          }
        } finally {
          setAnalysisStage(null);
        }
      };

      mediaRecorderRef.current = recorder;
      recordStartTimeRef.current = Date.now();
      recorder.start(250);

      const winSpeech = window as unknown as {
        SpeechRecognition?: unknown;
        webkitSpeechRecognition?: unknown;
      };
      const hasNativeSpeechRec = Boolean(
        winSpeech.SpeechRecognition || winSpeech.webkitSpeechRecognition
      );
      // Avoid launching a 2nd concurrent MediaRecorder on Android/mobile browsers when native SpeechRecognition is already running
      const shouldUseVadSubRecorder =
        voiceEngine === 'vad-chunk' ||
        (voiceEngine === 'dual-hybrid' &&
          aiHealth?.aiConfigured !== false &&
          !hasNativeSpeechRec);
      shouldUseVadSubRecorderRef.current = shouldUseVadSubRecorder;

      if (voiceEngine === 'webspeech' || voiceEngine === 'dual-hybrid') {
        startLiveSpeechRecognition(speechLang);
      }
      if (shouldUseVadSubRecorder) {
        spawnRollingVadSubRecorder(stream, recorderMime, resolvedMime);
      }

      vadMonitorRef.current = createWebAudioVadMonitor({
        stream,
        speechThreshold: 9,
        silenceMsToFlush: 750,
        maxUtteranceMs: 6500,
        onEnergyLevel: (lvl, speaking) => {
          setVadLevel(lvl);
          setVadSpeaking(speaking);
        },
        onAcousticSample: (sample) => {
          setLiveAcoustic(sample);
        },
        onSpeechSegmentFlush: () => {
          if (
            shouldUseVadSubRecorderRef.current &&
            vadSubRecorderRef.current &&
            vadSubRecorderRef.current.state === 'recording'
          ) {
            try {
              vadSubRecorderRef.current.stop();
            } catch {
              // Ignore flush errors
            }
          }
        },
      });

      setIsRecording(true);
      setRecordSeconds(0);
      setRecordedInfo(null);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds(
          Math.max(
            0,
            Math.floor((Date.now() - recordStartTimeRef.current) / 1000)
          )
        );
      }, 500);
    } catch {
      isRecordingRef.current = false;
      setRecordedInfo(
        '마이크 권한이 거부되었거나 장치를 찾을 수 없습니다. 브라우저 마이크 권한을 허용하거나 기존 녹음파일을 올려주세요.'
      );
    }
  };

  const stopRecording = () => {
    isRecordingRef.current = false;
    vadMonitorRef.current?.stop();
    if (vadSubRecorderRef.current && vadSubRecorderRef.current.state !== 'inactive') {
      try {
        vadSubRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // Ignore
    }
    setIsRecording(false);
  };

  const processAudioFile = async (file: File) => {
    onDismissError();
    if (file.size > 100 * 1024 * 1024) {
      setRecordedInfo(
        `파일 크기(${(file.size / (1024 * 1024)).toFixed(
          1
        )}MB)가 너무 큽니다. 100MB 이하의 음성 파일을 선택해 주세요.`
      );
      return;
    }

    const normalizedMime = normalizeAudioMimeType(file.type, file.name);
    void attachSourceAudioBlob(file, file.name);
    setRecordedInfo(
      `녹음파일 업로드: ${file.name} (${(file.size / 1024).toFixed(
        1
      )} KB · ${normalizedMime})`
    );
    setAnalysisStage(
      `${file.name} 분할 전송 → FFmpeg 16kHz 변환 · 보고서/MOM/To-Do 원스톱 분석 중...`
    );
    const targetLang: MeetingLanguageCode =
      speechLang === 'auto' ? 'auto' : speechLang === 'en-US' ? 'en' : 'ko';
    lastAudioInputRef.current = {
      blob: file,
      mimeType: normalizedMime,
      fileName: file.name,
      expectedSpeakerCount,
      language: targetLang,
    };
    setHasRetryAudio(true);

    try {
      if (onRunStreamingAudioAnalysis) {
        await onRunStreamingAudioAnalysis({
          fileOrBlob: file,
          mimeType: normalizedMime,
          fileName: file.name,
          expectedSpeakerCount,
          language: targetLang,
          onProgress: (stage: string) => setAnalysisStage(stage),
        });
      } else {
        const base64 = await blobToBase64(file);
        await onRunAudioAnalysis(base64, normalizedMime, {
          fileName: file.name,
          expectedSpeakerCount,
          language: targetLang,
        });
      }
    } finally {
      setAnalysisStage(null);
    }
  };

  const handleRetryLastAudioAnalysis = async () => {
    const saved = lastAudioInputRef.current;
    if (!saved || isAnalyzing || isRecording) return;
    onDismissError();
    setAnalysisStage(`${saved.fileName} 재시도 중...`);
    try {
      if (onRunStreamingAudioAnalysis) {
        await onRunStreamingAudioAnalysis({
          fileOrBlob: saved.blob,
          mimeType: saved.mimeType,
          fileName: saved.fileName,
          liveTranscriptHint: saved.liveTranscriptHint,
          expectedSpeakerCount: saved.expectedSpeakerCount,
          language: saved.language,
          onProgress: (stage: string) => setAnalysisStage(stage),
        });
      } else {
        const base64 = await blobToBase64(saved.blob);
        await onRunAudioAnalysis(base64, saved.mimeType, {
          fileName: saved.fileName,
          liveTranscriptHint: saved.liveTranscriptHint,
          expectedSpeakerCount: saved.expectedSpeakerCount,
          language: saved.language,
        });
      }
    } finally {
      setAnalysisStage(null);
    }
  };

  const handleAudioFileUpload = async (
    ev: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      await processAudioFile(file);
    } finally {
      ev.target.value = '';
    }
  };

  useEffect(() => {
    if (!pendingAudioFile || isAnalyzing) return;
    const targetFile = pendingAudioFile;
    onConsumePendingAudioFile?.();
    void processAudioFile(targetFile);
  }, [pendingAudioFile]);

  useEffect(() => {
    if (!pendingAutoRecord || isRecording || isAnalyzing) return;
    onConsumePendingAutoRecord?.();
    void startRecording();
  }, [pendingAutoRecord]);

  const handleCopyTranscript = async () => {
    const text =
      memo.transcript.length > 0
        ? memo.transcript
            .map(
              (t) =>
                `[${t.timestamp}] ${t.speakerName}${
                  t.speakerTitle ? ` ${t.speakerTitle}` : ''
                } (${t.company}): ${t.text}`
            )
            .join('\n')
        : memo.rawInputText;
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 2000);
    } catch {
      // Clipboard unsupported
    }
  };

  const handleSyncTodosClick = async () => {
    setIsSyncingTodos(true);
    try {
      await onSyncActionItemsToTodos();
    } finally {
      setIsSyncingTodos(false);
    }
  };

  const handleSyncScheduleClick = async () => {
    if (!onSyncToSchedule) return;
    setIsSyncingSchedule(true);
    try {
      await onSyncToSchedule();
    } finally {
      setIsSyncingSchedule(false);
    }
  };

  const handleCopyMarkdownReport = async () => {
    try {
      await navigator.clipboard.writeText(generateMarkdownReport(memo));
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      // Clipboard unsupported
    }
  };

  const [pdfExportError, setPdfExportError] = useState<string | null>(null);

  const handleDownloadMomPdf = async () => {
    setPdfExportError(null);
    setIsExportingPdf(true);
    try {
      const result = await downloadMomAsPdf(memo);
      setDateOrganizedNotice(
        `${result.filename} (${result.pageCount}페이지) 공식 MOM PDF가 저장되었습니다.`
      );
      window.setTimeout(() => setDateOrganizedNotice(null), 4000);
    } catch (err) {
      setPdfExportError(
        err instanceof Error
          ? err.message
          : 'PDF 저장 중 오류가 발생했습니다.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleOpenProjectInput = () => {
    setShowMetaForm(true);
    window.setTimeout(() => {
      const el = document.getElementById('gf-project') as HTMLInputElement | null;
      el?.focus();
    }, 60);
  };

  const toggleDiscussionCritical = (itemId: string) => {
    onUpdateMemo((prev) => ({
      ...prev,
      discussions: prev.discussions.map((d) =>
        d.id === itemId ? { ...d, isCritical: !d.isCritical } : d
      ),
    }));
  };

  const handleOrganizeMeetingDate = () => {
    const now = new Date();
    const autoCreated = formatAutoDocDate(now);
    const autoMeetingDt = formatAutoMeetingDateTime(now);
    onUpdateMemo((prev) => ({
      ...prev,
      createdDate: autoCreated,
      meetingDateTime: autoMeetingDt,
      actionItems: sortActionItemsByDate(prev.actionItems),
    }));
    setDateOrganizedNotice(
      `회의일자(${autoMeetingDt}) 동기화 및 할일 날짜순 정리가 완료되었습니다.`
    );
    window.setTimeout(() => setDateOrganizedNotice(null), 3500);
  };

  const handleGenerateTts = async () => {
    setTtsError(null);
    setIsSynthesizingTts(true);
    try {
      const prepared = buildTtsScriptFromMemo(memo, ttsMode);
      const response = await fetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prepared),
      });
      const data = await safeParseJsonResponse<{
        error?: string;
        audioBase64?: string;
        mimeType?: string;
      }>(response);
      if (!response.ok || !data.audioBase64) {
        throw new Error(data.error || '음성 변환에 실패했습니다.');
      }
      const binary = atob(data.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const wavBlob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
      if (ttsAudioUrl) URL.revokeObjectURL(ttsAudioUrl);
      const nextUrl = URL.createObjectURL(wavBlob);
      setTtsAudioUrl(nextUrl);
    } catch (err) {
      setTtsError(
        err instanceof Error ? err.message : '음성 변환 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSynthesizingTts(false);
    }
  };

  useEffect(() => {
    const syncToken = lastOneStopSync?.completedAt || lastOneStopSync?.meetingId;
    if (
      !lastOneStopSync?.ttsAutoRequested ||
      !syncToken ||
      lastOneStopSync.meetingId !== memo.id ||
      autoTtsSyncRef.current === syncToken
    ) {
      return;
    }
    const preview = buildTtsScriptFromMemo(memo, ttsMode);
    if (!preview.singleText.trim()) return;
    autoTtsSyncRef.current = syncToken;
    void handleGenerateTts();
  }, [lastOneStopSync, memo.id]);

  const transcriptVerification = useMemo(
    () => verifyTranscriptQuality(memo.rawInputText),
    [memo.rawInputText]
  );

  const visibleDiscussions = useMemo(
    () => filterDiscussionsForView(memo.discussions, discussionFilter),
    [memo.discussions, discussionFilter]
  );

  const summarySyncIndex = useMemo(
    () => buildSummarySyncLinks(memo),
    [memo]
  );

  const filteredTranscript = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return memo.transcript.filter((turn) => {
      if (speakerFilterId !== 'ALL' && turn.speakerId !== speakerFilterId) {
        return false;
      }
      if (!q) return true;
      return (
        turn.text.toLowerCase().includes(q) ||
        turn.speakerName.toLowerCase().includes(q) ||
        turn.company.toLowerCase().includes(q) ||
        turn.timestamp.toLowerCase().includes(q)
      );
    });
  }, [memo.transcript, speakerFilterId, transcriptQuery]);

  const activeTurn = useMemo(
    () => memo.transcript.find((t) => t.id === activeTurnId) || null,
    [memo.transcript, activeTurnId]
  );

  useEffect(() => {
    if (memo.transcript.length === 0) {
      setActiveTurnId(null);
      setActiveSummaryAnchorKey(null);
      return;
    }
    setActiveTurnId((prev) =>
      prev && memo.transcript.some((t) => t.id === prev)
        ? prev
        : memo.transcript[0].id
    );
  }, [memo.id, memo.transcript]);

  const scrollTurnIntoView = (turnId: string) => {
    window.requestAnimationFrame(() => {
      const container = transcriptContainerRef.current;
      const el = container?.querySelector<HTMLElement>(
        `[data-turn-id="${turnId}"]`
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const scrollSummaryAnchorIntoView = (anchorKey: string) => {
    window.requestAnimationFrame(() => {
      const el = summaryPanelRef.current?.querySelector<HTMLElement>(
        `[data-anchor-key="${anchorKey}"]`
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const seekAudioToSeconds = (seconds: number, autoPlay = true) => {
    const safeSec = Math.max(0, seconds);
    setAudioCurrentTime(safeSec);
    const matchedTurnId = findActiveTranscriptTurnId(memo.transcript, safeSec);
    if (matchedTurnId) {
      setActiveTurnId(matchedTurnId);
      if (autoScrollTranscript) {
        scrollTurnIntoView(matchedTurnId);
      }
    }
    const audioEl = sourceAudioRef.current;
    if (audioEl) {
      try {
        if (
          Number.isFinite(audioEl.duration) &&
          audioEl.duration > 0 &&
          safeSec <= audioEl.duration
        ) {
          audioEl.currentTime = safeSec;
        } else {
          audioEl.currentTime = safeSec;
        }
        if (autoPlay) {
          void audioEl.play().catch(() => undefined);
        }
      } catch {
        // Ignore seek errors on unbuffered streams
      }
    }
  };

  const jumpToTurn = (
    turn: TranscriptTurn,
    options?: { summaryAnchorKey?: string; autoPlay?: boolean }
  ) => {
    const parsedSec = parseTimestampToSeconds(turn.timestamp);
    const fallbackIdx = Math.max(
      0,
      memo.transcript.findIndex((t) => t.id === turn.id)
    );
    const targetSec = parsedSec >= 0 ? parsedSec : fallbackIdx * 12;

    if (speakerFilterId !== 'ALL' && turn.speakerId !== speakerFilterId) {
      setSpeakerFilterId('ALL');
    }
    if (transcriptQuery.trim()) {
      setTranscriptQuery('');
    }
    if (sectionFilter === 'analysis') {
      setSectionFilter('all');
    }

    setActiveTurnId(turn.id);
    if (options?.summaryAnchorKey) {
      setActiveSummaryAnchorKey(options.summaryAnchorKey);
    } else {
      const linked = summarySyncIndex.reverseTurnMap[turn.id]?.[0];
      setActiveSummaryAnchorKey(linked ? linked.key : null);
      if (linked) {
        scrollSummaryAnchorIntoView(linked.key);
      }
    }

    scrollTurnIntoView(turn.id);
    seekAudioToSeconds(targetSec, options?.autoPlay ?? Boolean(sourceAudioUrl));
  };

  const jumpFromSummaryMatch = (
    match: TranscriptSyncMatch | null,
    anchorKey: string
  ) => {
    if (!match) return;
    const turn =
      memo.transcript.find((t) => t.id === match.turnId) ||
      memo.transcript[match.turnIndex];
    if (!turn) return;
    jumpToTurn(turn, {
      summaryAnchorKey: anchorKey,
      autoPlay: Boolean(sourceAudioUrl),
    });
  };

  const jumpFromTimestampString = (timestamp: string) => {
    const match = matchTextToBestTranscriptTurn('', memo.transcript, timestamp);
    if (match) {
      jumpFromSummaryMatch(match, `action-ts-${timestamp}`);
    }
  };

  const handleToggleSourcePlay = () => {
    const audioEl = sourceAudioRef.current;
    if (!audioEl || !sourceAudioUrl) {
      // Virtual timeline step when audio file isn't attached
      if (memo.transcript.length > 0) {
        const currentIdx = memo.transcript.findIndex((t) => t.id === activeTurnId);
        const nextTurn =
          memo.transcript[(currentIdx + 1) % memo.transcript.length];
        jumpToTurn(nextTurn, { autoPlay: false });
      }
      return;
    }
    if (audioEl.paused) {
      void audioEl.play().catch(() => undefined);
    } else {
      audioEl.pause();
    }
  };

  const handleSourceTimeUpdate = () => {
    const audioEl = sourceAudioRef.current;
    if (!audioEl) return;
    const cur = audioEl.currentTime;
    setAudioCurrentTime(cur);
    const nextId = findActiveTranscriptTurnId(memo.transcript, cur);
    if (nextId && nextId !== activeTurnId) {
      setActiveTurnId(nextId);
      const linked = summarySyncIndex.reverseTurnMap[nextId]?.[0];
      if (linked) {
        setActiveSummaryAnchorKey(linked.key);
      }
      if (autoScrollTranscript) {
        scrollTurnIntoView(nextId);
      }
    }
  };

  const handleCyclePlaybackRate = () => {
    const rates = [1, 1.25, 1.5, 2];
    const nextIdx = (rates.indexOf(playbackRate) + 1) % rates.length;
    setPlaybackRate(rates[nextIdx]);
  };

  const preparedPreview = buildTtsScriptFromMemo(memo, ttsMode);
  const recipientCount = Array.from(
    new Set([
      ...memo.attendees
        .filter((a) => !a.isInternal && a.email)
        .map((a) => a.email!.trim().toLowerCase()),
      ...(memo.extraRecipientEmails || []).map((e) => e.trim().toLowerCase()),
      ...(memo.targetEmailDefault ? [memo.targetEmailDefault.trim().toLowerCase()] : []),
    ])
  ).length;

  const matchingOneStopSync =
    lastOneStopSync && lastOneStopSync.meetingId === memo.id
      ? lastOneStopSync
      : null;

  const pipelineTracker = useMemo(
    () =>
      buildOneStopPipelineTrackerState({
        stage: oneStopStage,
        mode: oneStopMode,
        isAnalyzing,
        detailText: analysisStage,
        errorMessage: analysisError,
        audioDebugLog:
          oneStopStage === 'idle' && !isAnalyzing && !matchingOneStopSync
            ? null
            : audioDebugLog,
        lastOneStopSync: matchingOneStopSync,
      }),
    [
      oneStopStage,
      oneStopMode,
      isAnalyzing,
      analysisStage,
      analysisError,
      audioDebugLog,
      matchingOneStopSync,
    ]
  );

  const handleCopyAudioDebugLog = async () => {
    if (!audioDebugLog) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(audioDebugLog, null, 2));
      setCopiedDebugLog(true);
      window.setTimeout(() => setCopiedDebugLog(false), 2000);
    } catch {
      // Clipboard unsupported
    }
  };

  const handleQuickShareFromStudio = () => {
    const draft = buildQuickShareEmailDraft(memo, directory);
    if (onOpenEmailWithDraft) {
      onOpenEmailWithDraft(draft);
    } else {
      onOpenEmailModal();
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 items-start">
        <div className="min-w-0 space-y-4">
      {/* 1. Simple Google-Form Style Top Capture & App Icon Toolbar */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragOverAudio) setIsDragOverAudio(true);
        }}
        onDragLeave={() => setIsDragOverAudio(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOverAudio(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped && !isAnalyzing && !isRecording) {
            void processAudioFile(dropped);
          }
        }}
        className={`rounded-xl border bg-white p-3.5 space-y-3.5 transition-colors ${
          isDragOverAudio
            ? 'border-blue-500 ring-2 ring-blue-200 bg-blue-50/30'
            : 'border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-950 tracking-tight">
              SGW 회의 녹음 · 원스톱 통합 분석
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              음성 파일 드롭/녹음 시 전사·요약·bmail·SGW·캘린더·To-Do 자동 연동 · 작성일 {memo.createdDate}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenSettings && (
              <button
                type="button"
                data-testid="studio-open-settings-btn"
                onClick={onOpenSettings}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Settings className="h-4 w-4 text-slate-600 shrink-0" />
                <span>설정</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenBusinessCardModal}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
            >
              <AppIconBusinessCard className="h-4 w-4 shrink-0" />
              명함 사진 OCR 등록
            </button>
          </div>
        </div>

        {aiHealth && !aiHealth.aiConfigured && (
          <div
            role="status"
            data-testid="ai-key-missing-banner"
            className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50/80 px-3 py-2 text-[11px] leading-relaxed text-amber-950"
          >
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              클라우드 AI 키(<strong>GROQ_API_KEY_1~5</strong> · <strong>GEMINI_API_KEY</strong>) 미등록 상태 — 녹음 및 파일 업로드 시 <strong>FFmpeg 음향 정규화 + 주파수(F0) 성문 화자분석</strong> 기반으로 즉시 분석됩니다.
            </span>
          </div>
        )}

        {/* 4 Simple App-Style Icon Tiles (녹음 / 기존 녹음파일 / 분석 / 회의일자 정리) */}
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*,.m4a,.m4b,.m4v,.mp3,.mp4,.wav,.wave,.webm,.weba,.ogg,.oga,.opus,.spx,.aac,.adts,.flac,.aiff,.aif,.wma,.amr,.awb,.3gp,.3g2,.caf,.alac,.ac3,.dts,.mov,.mkv,.mka,.avi,.ts,.mts,.wmv,.flv"
          onChange={handleAudioFileUpload}
          className="hidden"
        />
        <div className="grid grid-cols-2 gap-2.5">
          {!isRecording ? (
            <button
              type="button"
              onClick={startRecording}
              disabled={isAnalyzing}
              className="group flex flex-col items-center justify-center gap-2 rounded-xl bg-blue-700 px-3 py-3.5 text-xs font-semibold text-white hover:bg-blue-800 active:scale-[0.99] transition-all disabled:opacity-50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white">
                <AppIconRecord className="h-6 w-6" />
              </span>
              <span className="whitespace-nowrap">녹음</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="flex flex-col items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-3.5 text-xs font-semibold text-white hover:bg-red-700 transition-all"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white">
                <Square className="h-5 w-5 fill-current" />
              </span>
              <span className="whitespace-nowrap tabular-nums">
                녹음 중지 ({formatTimer(recordSeconds)})
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isAnalyzing || isRecording}
            className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 active:scale-[0.99] transition-all disabled:opacity-50"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-slate-200">
              <AppIconUploadAudio className="h-6 w-6" />
            </span>
            <span className="whitespace-nowrap">기존 녹음파일 올리기</span>
          </button>

          <button
            type="button"
            onClick={() => onRunTextAnalysis(memo.rawInputText)}
            disabled={isAnalyzing || !memo.rawInputText.trim()}
            className="flex flex-col items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 py-3.5 text-xs font-semibold text-white hover:bg-slate-800 active:scale-[0.99] transition-all disabled:opacity-50"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/12 text-white">
              {isAnalyzing ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <AppIconAnalyze className="h-6 w-6" />
              )}
            </span>
            <span className="whitespace-nowrap">
              {isAnalyzing ? '분석 중...' : '분석'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleOrganizeMeetingDate}
            className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 active:scale-[0.99] transition-all"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-slate-200">
              <AppIconCalendarSort className="h-6 w-6" />
            </span>
            <span className="whitespace-nowrap">회의일자 정리</span>
          </button>
        </div>

        {/* One-Stop Auto-Execution Strip */}
        <div
          data-testid="one-stop-automation-bar"
          className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs"
        >
          <div className="text-[11px] font-semibold text-slate-700">
            음성 원스톱 자동 처리: <span className="text-blue-700">전사·요약·bmail·SGW·캘린더·To-Do 기본 포함</span>
          </div>
          {onChangeAutomationOptions && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={automationOptions.autoDownloadPdf}
                  onChange={(e) =>
                    onChangeAutomationOptions({
                      ...automationOptions,
                      autoDownloadPdf: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                />
                <span>공식 MOM PDF 자동 저장</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={automationOptions.autoDispatchEmail}
                  onChange={(e) =>
                    onChangeAutomationOptions({
                      ...automationOptions,
                      autoDispatchEmail: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                />
                <span>Quick Share 메일 자동 발송</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={automationOptions.autoGenerateTts}
                  onChange={(e) =>
                    onChangeAutomationOptions({
                      ...automationOptions,
                      autoGenerateTts: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                />
                <span>음성 브리핑(TTS) 자동 생성</span>
              </label>
            </div>
          )}
        </div>

        {/* 4-Step One-Stop Pipeline Visual Progress Tracker */}
        {appSettings?.showPipelineTracker !== false && (
          <OneStopPipelineTracker tracker={pipelineTracker} />
        )}

        {/* Real-Time Voice Typing Engine Selector (3 Integrated Engines + 5 Open-Source Benchmark Review) */}
        <div
          data-testid="realtime-stt-engine-panel"
          className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 space-y-2 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Mic className="h-3.5 w-3.5 text-blue-700 shrink-0" />
              <span>실시간 음성 타이핑 엔진</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="화자 수 감지 모드"
                data-testid="preanalysis-speaker-count-select"
                value={expectedSpeakerCount ?? 'auto'}
                onChange={(e) => {
                  const v = e.target.value;
                  setExpectedSpeakerCount(v === 'auto' ? null : Number(v));
                }}
                disabled={isRecording || isAnalyzing}
                className="h-7 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700"
              >
                <option value="auto">화자: 주파수 자동감지</option>
                <option value="1">화자 1명 지정</option>
                <option value="2">화자 2명 지정</option>
                <option value="3">화자 3명 지정</option>
                <option value="4">화자 4명 지정</option>
                <option value="5">화자 5명 지정</option>
              </select>
              <select
                aria-label="음성 인식 언어"
                data-testid="preanalysis-language-select"
                value={speechLang}
                onChange={(e) => {
                  const v = e.target.value;
                  setSpeechLang(v === 'en-US' ? 'en-US' : v === 'ko-KR' ? 'ko-KR' : 'auto');
                }}
                disabled={isRecording}
                className="h-7 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700"
              >
                <option value="auto">언어: 자동 감지</option>
                <option value="ko-KR">한국어 (ko-KR)</option>
                <option value="en-US">English (en-US)</option>
              </select>
              <button
                type="button"
                data-testid="toggle-stt-review-btn"
                onClick={() => setShowEngineReview((v) => !v)}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Cpu className="h-3 w-3 text-blue-700" />
                <span>오픈소스 검토 ({REALTIME_VOICE_ENGINE_REVIEWS.length}종)</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {SELECTABLE_REALTIME_ENGINES.map((eng) => {
              const id = eng.selectableEngineId;
              const isSelected = voiceEngine === id;
              const shortTitle =
                id === 'dual-hybrid'
                  ? '듀얼 하이브리드'
                  : id === 'webspeech'
                    ? 'Web Speech'
                    : 'Web Audio VAD';
              const subCaption =
                id === 'dual-hybrid'
                  ? '즉시자막+서버보정'
                  : id === 'webspeech'
                    ? '초저지연 브라우저'
                    : '전브라우저 VAD청크';
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`stt-engine-btn-${id}`}
                  disabled={isRecording}
                  onClick={() => setVoiceEngine(id)}
                  className={`rounded-xl border px-2 py-1.5 text-left transition-colors disabled:opacity-60 ${
                    isSelected
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="text-[11px] font-bold truncate">{shortTitle}</div>
                  <div
                    className={`text-[10px] truncate ${
                      isSelected ? 'text-blue-100' : 'text-slate-500'
                    }`}
                  >
                    {subCaption}
                  </div>
                </button>
              );
            })}
          </div>

          {showEngineReview && (
            <div
              data-testid="opensource-stt-comparison"
              className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 text-[11px]"
            >
              <div className="font-bold text-slate-900">
                실시간 음성 타이핑 오픈소스 5종 비교 검토 결과
              </div>
              <div className="space-y-1.5">
                {REALTIME_VOICE_ENGINE_REVIEWS.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-2 space-y-0.5 ${
                      item.adoptionStatus === 'adopted'
                        ? 'border-blue-200 bg-blue-50/40'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{item.name}</span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          item.adoptionStatus === 'adopted'
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {item.adoptionStatus === 'adopted' ? '앱 반영됨' : '검토 완료'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-600">
                      라이선스: {item.license} · 지연: {item.latencyProfile} · 메모리:{' '}
                      {item.memoryFootprint}
                    </div>
                    <div className="text-[10px] text-slate-700">{item.summary}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {dateOrganizedNotice && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800"
          >
            {dateOrganizedNotice}
          </div>
        )}

        {isRecording && (
          <div
            role="status"
            className="rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs space-y-2"
          >
            <div className="flex items-center justify-between text-red-700 font-semibold tabular-nums">
              <span>
                실시간 녹음 ·{' '}
                {voiceEngine === 'dual-hybrid'
                  ? '듀얼 하이브리드'
                  : voiceEngine === 'vad-chunk'
                    ? 'Web Audio VAD'
                    : 'Web Speech'}{' '}
                ({formatTimer(recordSeconds)})
              </span>
              <span>
                {vadSpeaking ? '발화 감지중' : '대기'} · VAD 청크 {vadChunksSent}건
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-red-100 overflow-hidden">
              <div
                className={`h-full transition-all duration-100 ${
                  vadSpeaking ? 'bg-red-600' : 'bg-red-300'
                }`}
                style={{ width: `${Math.max(4, vadLevel)}%` }}
              />
            </div>
            {liveAcoustic && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Waves className="h-3.5 w-3.5 text-blue-700" />
                  실시간 주파수 F0:{' '}
                  <strong>
                    {liveAcoustic.pitchHz ? `${liveAcoustic.pitchHz}Hz` : '-'}
                  </strong>{' '}
                  ({liveAcoustic.vocalRegister}) · 중심 {liveAcoustic.spectralCentroidHz}Hz
                </span>
                <span className="font-semibold text-blue-800">
                  실시간 감지 화자 {liveAcoustic.estimatedLiveVoices}명
                </span>
              </div>
            )}
            {liveCaption && (
              <p className="text-slate-800 leading-relaxed">{liveCaption}</p>
            )}
          </div>
        )}

        {recordedInfo && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
            <FileAudio className="h-4 w-4 text-blue-700 shrink-0" />
            <span>{recordedInfo}</span>
          </div>
        )}

        {/* Audio Server Session Chunk & FFmpeg Optimization Debug Monitor */}
        <section
          data-testid="audio-debug-panel"
          className="rounded-xl border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden text-xs"
        >
          <button
            type="button"
            data-testid="toggle-audio-debug-btn"
            onClick={() => setShowDebugPanel((v) => !v)}
            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-900 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Activity className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
              <span className="font-semibold text-[11px] truncate">
                오디오 서버 세션 · 청크 · FFmpeg 모니터
              </span>
              {audioDebugLog && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                    audioDebugLog.stage === 'error'
                      ? 'bg-red-500/20 text-red-300'
                      : audioDebugLog.stage === 'completed'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-cyan-500/20 text-cyan-300'
                  }`}
                >
                  {audioDebugLog.stage.toUpperCase()}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[10px] text-slate-400 tabular-nums">
              {(() => {
                const activeGroq = audioDebugLog?.groqRotation ?? groqRotation;
                return activeGroq ? (
                  <span className="text-cyan-300">
                    Groq {activeGroq.activeHealthyCount}/{activeGroq.totalSlots} · 2병렬
                  </span>
                ) : null;
              })()}
              {audioDebugLog ? (
                <span>
                  청크 {audioDebugLog.chunks.length}/{audioDebugLog.totalChunksPlanned} · 구간{' '}
                  {audioDebugLog.segments.length}
                </span>
              ) : (
                <span>대기 중</span>
              )}
              {showDebugPanel ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </div>
          </button>

          {showDebugPanel && (
            <div className="border-t border-slate-800 p-3 space-y-2.5 text-[11px]">
              {/* 5-Slot Groq API Key Rotation + 2-Way Parallel Execution Strip */}
              {(() => {
                const rot = audioDebugLog?.groqRotation ?? groqRotation;
                const slots =
                  rot?.slots ||
                  [1, 2, 3, 4, 5].map((slotIndex) => ({
                    slotIndex,
                    envName: `GROQ_API_KEY_${slotIndex}`,
                    configured: false,
                    status: 'unconfigured' as const,
                    cooldownRemainingSec: 0,
                    requestsUsed: 0,
                    successCount: 0,
                    failureCount: 0,
                  }));
                return (
                  <div
                    data-testid="groq-rotation-monitor"
                    className="rounded-lg border border-slate-800 bg-slate-900/80 p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-semibold text-cyan-300">
                        Groq 5키 로테이션 · 2개씩 병렬처리 (동시 {audioDebugLog?.parallelConcurrency || rot?.parallelBatchSize || 2}건)
                      </span>
                      <div className="flex items-center gap-2 text-slate-400 tabular-nums">
                        <span>
                          활성 {rot?.activeHealthyCount ?? 0}/{rot?.configuredCount ?? 0}키
                        </span>
                        {onRefreshGroqStatus && (
                          <button
                            type="button"
                            onClick={onRefreshGroqStatus}
                            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-700"
                          >
                            갱신
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                      {slots.map((slot) => {
                        const statusText = !slot.configured
                          ? '미등록'
                          : slot.status === 'ready'
                            ? '준비'
                            : slot.status === 'cooldown'
                              ? `${slot.cooldownRemainingSec}s`
                              : slot.status === 'auth_error'
                                ? '인증오류'
                                : '대기';
                        const tone = !slot.configured
                          ? 'border-slate-800 bg-slate-950/60 text-slate-500'
                          : slot.status === 'ready'
                            ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                            : slot.status === 'cooldown'
                              ? 'border-amber-500/40 bg-amber-950/40 text-amber-300'
                              : 'border-red-500/40 bg-red-950/40 text-red-300';
                        return (
                          <div
                            key={slot.slotIndex}
                            className={`rounded border px-1.5 py-1 text-center font-mono text-[9px] tabular-nums ${tone}`}
                          >
                            <div className="font-bold">#{slot.slotIndex}</div>
                            <div>{statusText}</div>
                            <div className="text-[8px] opacity-80">
                              {slot.requestsUsed}회
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {!audioDebugLog ? (
                <p className="text-slate-400 leading-relaxed">
                  어떤 오디오/비디오 파일(.mp3, .m4a, .wav, .ogg, .webm, .wma, .amr, .3gp, .mp4, .mov, .mkv 등)이든 업로드하면 2개씩 병렬 청크 전송 및 Groq 5키 로테이션·FFmpeg 코덱 디코딩 로그가 실시간 표시됩니다.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 rounded-lg px-2.5 py-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-mono text-[10px] text-cyan-300 truncate">
                        세션: {audioDebugLog.sessionId}
                      </div>
                      <div className="text-[10px] text-slate-300 truncate">
                        파일: {audioDebugLog.fileName} ({(audioDebugLog.totalBytes / 1024).toFixed(1)} KB ·{' '}
                        {audioDebugLog.mimeType})
                      </div>
                      {audioDebugLog.detectedLanguage && (
                        <div
                          data-testid="audio-debug-detected-language"
                          className="text-[10px] text-emerald-300 truncate"
                        >
                          감지 언어:{' '}
                          {formatDetectedLanguageLabel(
                            audioDebugLog.detectedLanguage.code,
                            audioDebugLog.detectedLanguage.rawLabel
                          )}{' '}
                          ({audioDebugLog.detectedLanguage.source}
                          {audioDebugLog.detectedLanguage.probeSeconds
                            ? ` · ${audioDebugLog.detectedLanguage.probeSeconds}s`
                            : ''}
                          )
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleCopyAudioDebugLog}
                        className="inline-flex h-6 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 text-[10px] text-slate-200 hover:bg-slate-700"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedDebugLog ? '복사됨' : '로그 복사'}
                      </button>
                      {onClearAudioDebugLog && (
                        <button
                          type="button"
                          onClick={onClearAudioDebugLog}
                          className="inline-flex h-6 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 text-[10px] text-slate-300 hover:bg-slate-700"
                        >
                          <Trash2 className="h-3 w-3" />
                          지우기
                        </button>
                      )}
                    </div>
                  </div>

                  {audioDebugLog.error && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/40 bg-red-950/60 px-2.5 py-2 text-red-200 text-[10px]">
                      <span>실패 원인: {audioDebugLog.error}</span>
                      {hasRetryAudio && !isAnalyzing && (
                        <button
                          type="button"
                          onClick={handleRetryLastAudioAnalysis}
                          className="inline-flex h-6 items-center gap-1 rounded border border-red-400/50 bg-red-900/70 px-2 text-[10px] font-semibold text-white hover:bg-red-800 shrink-0"
                        >
                          <RotateCcw className="h-3 w-3" />
                          다시 분석 시도
                        </button>
                      )}
                    </div>
                  )}

                  {/* Chunk Transfer Table */}
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold text-slate-400">
                      1. 조각(Chunk) 업로드 상태 ({audioDebugLog.chunks.length}/
                      {audioDebugLog.totalChunksPlanned})
                    </div>
                    {audioDebugLog.chunks.length === 0 ? (
                      <div className="text-[10px] text-slate-500">청크 전송 대기...</div>
                    ) : (
                      <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                        {audioDebugLog.chunks.map((c) => (
                          <div
                            key={c.index}
                            className="flex items-center justify-between gap-2 rounded bg-slate-900/90 px-2 py-1 font-mono text-[10px] tabular-nums"
                          >
                            <span className="text-slate-200">
                              Chunk #{c.index + 1} · {(c.bytes / 1024).toFixed(0)}KB
                            </span>
                            <span
                              className={c.ok ? 'text-emerald-300' : 'text-red-300'}
                            >
                              HTTP {c.httpStatus || 'ERR'} · {c.durationMs}ms ·{' '}
                              {c.ok ? 'OK' : c.error || 'FAIL'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* FFmpeg Optimization Results */}
                  {audioDebugLog.ffmpeg && (
                    <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                      <div className="text-[10px] font-semibold text-cyan-300">
                        2. FFmpeg 포맷 디코딩 · 음성 최적화 결과
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-slate-300 tabular-nums">
                        <span>
                          입력 코덱:{' '}
                          <strong className="text-white">
                            {audioDebugLog.ffmpeg.inputCodec || 'auto'} (
                            {audioDebugLog.ffmpeg.inputSampleRate
                              ? `${audioDebugLog.ffmpeg.inputSampleRate}Hz`
                              : '-'}
                            /{audioDebugLog.ffmpeg.inputChannels || '-'}ch)
                          </strong>
                        </span>
                        <span>
                          출력 규격:{' '}
                          <strong className="text-white">
                            {audioDebugLog.ffmpeg.outputSpec || '16kHz Mono MP3'}
                          </strong>
                        </span>
                        <span>
                          총 길이:{' '}
                          <strong className="text-white">
                            {audioDebugLog.ffmpeg.durationSeconds}초
                          </strong>
                        </span>
                        <span>
                          분할 모드:{' '}
                          <strong className="text-white">
                            {audioDebugLog.ffmpeg.speechCutMode} (무음스킵{' '}
                            {audioDebugLog.ffmpeg.silentSkippedCount}
                            {typeof audioDebugLog.verbatimCoveragePercent === 'number'
                              ? ` · 100% 보존율 ${audioDebugLog.verbatimCoveragePercent}%`
                              : ''}
                            )
                          </strong>
                        </span>
                      </div>
                      {audioDebugLog.ffmpeg.filterChain && (
                        <div className="font-mono text-[9px] text-slate-400 break-all">
                          필터: {audioDebugLog.ffmpeg.filterChain}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Per-Segment Acoustic & STT Log */}
                  {audioDebugLog.segments.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold text-slate-400">
                        3. 구간별 음량(dB) · AI 전사 상태
                      </div>
                      <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                        {audioDebugLog.segments.map((seg) => (
                          <div
                            key={seg.index}
                            className="flex flex-wrap items-center justify-between gap-1 rounded bg-slate-900/90 px-2 py-1 font-mono text-[10px] tabular-nums"
                          >
                            <span className="text-slate-200">
                              Seg #{seg.index + 1} ({formatTimer(seg.offsetSeconds)}~
                              {formatTimer(seg.offsetSeconds + seg.durationSeconds)} ·{' '}
                              {(seg.byteLength / 1024).toFixed(0)}KB · mean{' '}
                              {seg.meanVolumeDb ?? '-'}dB)
                            </span>
                            <span
                              className={
                                seg.status === 'error'
                                  ? 'text-red-300'
                                  : seg.status === 'skipped'
                                    ? 'text-amber-300'
                                    : seg.status === 'done'
                                      ? 'text-emerald-300'
                                      : 'text-cyan-300'
                              }
                            >
                              {seg.status === 'done'
                                ? `완료 ${seg.transcriptChars ?? 0}자 · ${seg.groqSlotIndex ? `Groq#${seg.groqSlotIndex}` : seg.engineUsed || 'AI'}${seg.asrVerification?.isDualVerified ? ` · 2중화 ${seg.asrVerification.agreementPercent}%` : ''} (${seg.durationMs ?? 0}ms${(seg.retryCount || 0) > 0 ? ` · 재시도 ${seg.retryCount}` : ''}${(seg.filteredHallucinationCount || 0) > 0 ? ` · 환각제거 ${seg.filteredHallucinationCount}` : ''})`
                                : seg.status === 'skipped'
                                  ? '무음 자동스킵'
                                  : seg.status === 'error'
                                    ? `${seg.error || '오류'}${(seg.retryCount || 0) > 0 ? ` (재시도 ${seg.retryCount})` : ''}`
                                    : seg.status === 'transcribing'
                                      ? '병렬 전사 중...'
                                      : '대기'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* Acoustic Frequency Speaker Count Result */}
                  {audioDebugLog.acoustic && audioDebugLog.acoustic.clusters.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                      <div className="text-[10px] font-semibold text-emerald-300">
                        4. 음성 주파수(F0) · 스펙트럼 성문 화자 수 판별 ({audioDebugLog.acoustic.estimatedSpeakerCount}명 · 신뢰도{' '}
                        {Math.round(audioDebugLog.acoustic.confidenceScore * 100)}%)
                      </div>
                      <div className="space-y-0.5 text-[10px] text-slate-300 font-mono tabular-nums">
                        {audioDebugLog.acoustic.clusters.map((c) => (
                          <div key={c.speakerId}>
                            {c.speakerId}: F0 {c.medianPitchHz}Hz ({c.pitchMinHz}~{c.pitchMaxHz}Hz) · 중심 {c.spectralCentroidHz}Hz · {c.vocalRegister} · 비중 {c.speakingSharePercent}%
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {audioDebugLog.asrVerification && (
                    <DualAsrVerificationCard
                      verification={audioDebugLog.asrVerification}
                      variant="debug"
                    />
                  )}
                  {audioDebugLog.tripleAnalysisSummary && (
                    <TripleAnalysisConsensusCard
                      summary={audioDebugLog.tripleAnalysisSummary}
                      variant="debug"
                    />
                  )}
                </>
              )}
            </div>
          )}
        </section>

        {/* Simple Google-Form Metadata & Attendees Bar (Compact by default, clean form inputs inside) */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-2 gap-y-1">
              {memo.projectName && (
                <>
                  <span className="font-semibold text-blue-700">
                    프로젝트 {memo.projectName}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className="font-semibold text-slate-900">
                {memo.organizationName || '발행 회사 미입력'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{memo.department || '부서 미입력'}</span>
              <span aria-hidden="true">·</span>
              <span>작성 {memo.author || '미입력'}</span>
              <span aria-hidden="true">·</span>
              <span>{memo.location || '장소 미입력'}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                참석자 {memo.attendees.length}명 / 수신인 {recipientCount}명
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onGoToSpeakersTab}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Users className="h-3.5 w-3.5 text-slate-500" />
                참석자 관리
              </button>
              <button
                type="button"
                onClick={() => setShowMetaForm((v) => !v)}
                aria-expanded={showMetaForm}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                {showMetaForm ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    접기
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    작성자·부서 입력
                  </>
                )}
              </button>
            </div>
          </div>

          {showMetaForm && (
            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
              <div className="col-span-2">
                <label
                  htmlFor="gf-topic"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  회의 안건 (Topic)
                </label>
                <input
                  id="gf-topic"
                  value={memo.topic}
                  onChange={(e) =>
                    onUpdateMemo((prev) => ({ ...prev, topic: e.target.value }))
                  }
                  placeholder="회의 안건 입력 (미입력 시 AI가 자동 추출)"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="gf-org"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  발행 회사명
                </label>
                <input
                  id="gf-org"
                  value={memo.organizationName || ''}
                  onChange={(e) =>
                    onUpdateMemo((prev) => ({
                      ...prev,
                      organizationName: e.target.value,
                    }))
                  }
                  placeholder="MOM 헤더 회사명"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="gf-category"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  회의 유형
                </label>
                <select
                  id="gf-category"
                  value={memo.category}
                  onChange={(e) =>
                    onUpdateMemo((prev) => ({
                      ...prev,
                      category: e.target.value as GroupwareCategory,
                    }))
                  }
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs focus:border-blue-700 focus:outline-none"
                >
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="gf-dept"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  부서
                </label>
                <input
                  id="gf-dept"
                  value={memo.department}
                  onChange={(e) =>
                    onUpdateMemo((prev) => ({
                      ...prev,
                      department: e.target.value,
                    }))
                  }
                  placeholder="소속 부서"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="gf-author"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  작성자
                </label>
                <input
                  id="gf-author"
                  value={memo.author}
                  onChange={(e) =>
                    onUpdateMemo((prev) => ({ ...prev, author: e.target.value }))
                  }
                  placeholder="작성자 성명"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>
              <div className="col-span-2">
                <label
                  htmlFor="gf-location"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  회의 장소
                </label>
                <input
                  id="gf-location"
                  value={memo.location}
                  onChange={(e) =>
                    onUpdateMemo((prev) => ({
                      ...prev,
                      location: e.target.value,
                    }))
                  }
                  placeholder="회의실 또는 화상회의"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>
              <div className="col-span-2">
                <label
                  htmlFor="gf-project"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  연계 프로젝트
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="gf-project"
                    value={memo.projectName || ''}
                    onChange={(e) =>
                      onUpdateMemo((prev) => ({
                        ...prev,
                        projectName: e.target.value,
                      }))
                    }
                    placeholder="프로젝트명 (예: Sedms, WWDMS)"
                    className="flex-1 h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                  />
                  {(['Sedms', 'WWDMS'] as const).map((proj) => (
                    <button
                      key={proj}
                      type="button"
                      onClick={() =>
                        onUpdateMemo((prev) => ({
                          ...prev,
                          projectName: prev.projectName === proj ? '' : proj,
                        }))
                      }
                      className={`h-9 rounded-xl border px-2.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        memo.projectName === proj
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {proj}
                    </button>
                  ))}
                </div>
              </div>
              <div className="col-span-2 flex flex-wrap items-end justify-between gap-2">
                <div className="text-[11px] text-slate-600">
                  등록 참석자:{' '}
                  <span className="font-medium text-slate-900">
                    {memo.attendees
                      .map((a) => `${a.company} ${a.name}`)
                      .join(', ') || '없음'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onOpenBusinessCardModal}
                  className="inline-flex h-8 items-center gap-1 rounded-xl bg-slate-900 px-3 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  명함으로 참석자·수신인 추가
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Clean Google-Form Style Transcript / Note Input */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="raw-meeting-text"
              className="text-xs font-semibold text-slate-800"
            >
              회의 내용 · 녹음 전사 원문
            </label>
          </div>

          <textarea
            id="raw-meeting-text"
            rows={5}
            value={memo.rawInputText}
            onChange={(e) =>
              onUpdateMemo((prev) => ({
                ...prev,
                rawInputText: e.target.value,
              }))
            }
            placeholder="위 '녹음' 또는 '기존 녹음파일 올리기' 버튼을 누르거나 회의 메모를 직접 입력한 뒤 '분석' 버튼을 눌러주세요."
            className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-700 focus:outline-none"
          />

          {/* Post-STT Text Conversion Verification Gate */}
          {transcriptVerification.status !== 'empty' && (
            <div
              data-testid="transcript-verification-card"
              className={`rounded-xl border px-3 py-2.5 space-y-2 text-xs ${
                transcriptVerification.status === 'pass'
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : 'border-amber-300 bg-amber-50/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold">
                  {transcriptVerification.status === 'pass' ? (
                    <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                  )}
                  <span
                    className={
                      transcriptVerification.status === 'pass'
                        ? 'text-emerald-950'
                        : 'text-amber-950'
                    }
                  >
                    {transcriptVerification.summaryMessage}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {transcriptVerification.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="flex items-center justify-between gap-1.5 rounded-lg bg-white/85 border border-slate-200/80 px-2 py-1 text-[10px]"
                  >
                    <span className="font-semibold text-slate-700 truncate">
                      {chk.label}
                    </span>
                    <span
                      className={`font-medium shrink-0 ${
                        chk.passed ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {chk.detail}
                    </span>
                  </div>
                ))}
              </div>

              {(memo.asrVerification || audioDebugLog?.asrVerification) && (
                <DualAsrVerificationCard
                  verification={(memo.asrVerification || audioDebugLog?.asrVerification)!}
                  variant="studio"
                />
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="verify-and-analyze-btn"
                  disabled={isAnalyzing}
                  onClick={() => onRunTextAnalysis(memo.rawInputText)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  텍스트 검증 완료 → 보고서·MOM 생성
                </button>
              </div>
            </div>
          )}
        </div>

        {analysisError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
          >
            <span className="flex-1 min-w-[180px]">{analysisError}</span>
            <div className="flex items-center gap-2 shrink-0">
              {hasRetryAudio && !isAnalyzing && (
                <button
                  type="button"
                  data-testid="retry-audio-analysis-btn"
                  onClick={handleRetryLastAudioAnalysis}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-red-300 bg-white px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  다시 분석 시도
                </button>
              )}
              <button
                type="button"
                onClick={onDismissError}
                className="font-semibold underline shrink-0"
              >
                닫기
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Unified One-Stop Pipeline Summary Hub */}
      {matchingOneStopSync && lastOneStopSync && (
        <div
          data-testid="one-stop-sync-summary"
          className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3.5 space-y-2.5 text-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <div className="font-bold text-emerald-950">
                  음성·기록 원스톱 전체 연동 완료 ({lastOneStopSync.docNumber})
                </div>
                <div className="text-[11px] text-emerald-900/90 tabular-nums">
                  화자 분리 {lastOneStopSync.speakersCount}명 · 전사{' '}
                  {lastOneStopSync.transcriptCount}건 · 안건{' '}
                  {lastOneStopSync.discussionsCount}건 · SGW 등록
                  {lastOneStopSync.scheduleSynced
                    ? ` · ${lastOneStopSync.projectName} 일정 연결`
                    : ''}
                  {lastOneStopSync.todosCreated > 0
                    ? ` · 회사별 To-Do ${lastOneStopSync.todosCreated}건 등록`
                    : ''}
                  {(lastOneStopSync.todosReconciled || 0) > 0
                    ? ` · 상태정합 ${lastOneStopSync.todosReconciled}건`
                    : ''}
                  {lastOneStopSync.directoryAdded > 0
                    ? ` · bmail ${lastOneStopSync.directoryAdded}명 추가`
                    : ''}
                  {typeof lastOneStopSync.consistencyPercent === 'number'
                    ? ` · SGW 정합률 ${lastOneStopSync.consistencyPercent}%`
                    : ''}
                  {lastOneStopSync.pdfAutoSaved ? ' · PDF 저장됨' : ''}
                  {lastOneStopSync.emailAutoDispatched ? ' · 메일 발송완료' : ''}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-emerald-200/70">
            <button
              type="button"
              onClick={onGoToMomTab}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-blue-700 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <FileText className="h-3 w-3" />
              공식 SEASTAR MOM 보고서 확인
            </button>
            <button
              type="button"
              onClick={handleDownloadMomPdf}
              disabled={isExportingPdf}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-[11px] font-semibold text-emerald-950 hover:bg-emerald-50 whitespace-nowrap"
            >
              <Download className="h-3 w-3" />
              PDF 저장
            </button>
            <button
              type="button"
              onClick={handleQuickShareFromStudio}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Send className="h-3 w-3" />
              Quick Share · 빠른 공유
            </button>
            <button
              type="button"
              onClick={() => {
                void handleGenerateTts();
                document
                  .querySelector('[data-testid="tts-briefing-panel"]')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              }}
              disabled={isSynthesizingTts || !preparedPreview.singleText.trim()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-[11px] font-semibold text-emerald-950 hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Volume2 className="h-3 w-3" />
              음성 브리핑 생성
            </button>
            {onGoToCalendarTab && (
              <button
                type="button"
                onClick={onGoToCalendarTab}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-[11px] font-semibold text-emerald-950 hover:bg-emerald-50 whitespace-nowrap"
              >
                <CalendarDays className="h-3 w-3" />
                캘린더 확인
              </button>
            )}
            {onGoToTodosTab && (
              <button
                type="button"
                onClick={onGoToTodosTab}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-[11px] font-semibold text-emerald-950 hover:bg-emerald-50 whitespace-nowrap"
              >
                <ListTodo className="h-3 w-3" />
                회사별 To-Do · 동질화 확인
              </button>
            )}
            {(lastOneStopSync.missingEmailCount || 0) > 0 && (
              <button
                type="button"
                onClick={onOpenBusinessCardModal}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                <UserPlus className="h-3 w-3" />
                이메일 미등록 명함 등록 ({lastOneStopSync.missingEmailCount}명)
              </button>
            )}
          </div>
        </div>
      )}
        </div>

        {/* Studio Related Meetings Summary */}
        <div>
          <RelatedProjectMeetingsSidebar
            activeMemo={memo}
            meetings={meetings}
            onSelectMeeting={onSelectMeeting}
            onAssignProjectName={(projectName) =>
              onUpdateMemo((prev) => ({ ...prev, projectName }))
            }
            onOpenProjectInput={handleOpenProjectInput}
          />
        </div>
      </div>

      {/* Result Navigation Strip inside Voice Studio (Full Width Above Split View) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
          {(
            [
              { id: 'all', label: '좌우 동기화 · 전체 보기' },
              {
                id: 'transcript',
                label: `화자 분리 전사 (${memo.transcript.length})`,
              },
              {
                id: 'analysis',
                label: `200% 요약 · 도표 (${memo.keyTakeaways.length + memo.discussions.length})`,
              },
              {
                id: 'actions',
                label: `날짜별 할일 (${memo.actionItems.length})`,
              },
              { id: 'tts', label: '음성 브리핑 (TTS)' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSectionFilter(tab.id)}
              className={`h-8 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                sectionFilter === tab.id
                  ? 'bg-white text-slate-950 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {memo.actionItems.length > 0 && (
            <button
              type="button"
              onClick={handleSyncTodosClick}
              disabled={isSyncingTodos}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
            >
              <ListTodo className="h-3.5 w-3.5" />
              {isSyncingTodos ? '등록 중...' : '회사별 To-Do 일괄 등록'}
            </button>
          )}
          {onSyncToSchedule && (
            <button
              type="button"
              onClick={handleSyncScheduleClick}
              disabled={isSyncingSchedule}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              {isSyncingSchedule ? '등록 중...' : '프로젝트 일정 등록'}
            </button>
          )}
          <button
            type="button"
            onClick={onGoToMomTab}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5 text-blue-700" />
            MOM 양식 보기
          </button>
          <button
            type="button"
            onClick={onOpenEmailModal}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Mail className="h-3.5 w-3.5" />
            참석자 바로 송부
          </button>
        </div>
      </div>

      {pdfExportError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700"
        >
          {pdfExportError}
        </div>
      )}

      {/* Unified One-Click Output Hub (Combined MOM+Summary / MOM / Summary) */}
      <OneClickOutputBar
        memo={memo}
        defaultKind={appSettings?.defaultExportKind || 'combined'}
        onOpenEmailModal={onOpenEmailModal}
        onGoToMomTab={onGoToMomTab}
      />

      {/* Side-by-Side Synchronized Workspace: Left = Transcript + Waveform Player | Right = Summary + Citation Links + Discussions */}
      {(sectionFilter === 'all' ||
        sectionFilter === 'transcript' ||
        sectionFilter === 'analysis') && (
        <div
          data-testid="transcript-summary-split"
          className="grid grid-cols-1 gap-4 items-stretch"
        >
          {/* TOP PANE: Speaker-Separated 100% Verbatim Transcript + Synced Audio Player */}
          {(sectionFilter === 'all' || sectionFilter === 'transcript') && (
            <section
              data-testid="speaker-transcript-section"
              className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col gap-3.5 min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-700 shrink-0">
                    <MessageSquareText className="h-4 w-4" strokeWidth={1.9} />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-900 truncate">
                      화자 구분 100% 전체 텍스트 변환
                    </h2>
                    <p className="text-xs text-slate-500 tabular-nums">
                      감지 화자{' '}
                      {memo.speakers.length > 0
                        ? memo.speakers.length
                        : memo.acousticAnalysis?.estimatedSpeakerCount ||
                          audioDebugLog?.acoustic?.estimatedSpeakerCount ||
                          0}
                      명 · 전체 발화 {memo.transcript.length}건 · 클릭 시 요약·음성 시점 동기화
                    </p>
                    {activeTopicKeyword && onSelectTopicKeyword && (
                      <button
                        type="button"
                        onClick={() => onSelectTopicKeyword(null)}
                        className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-200"
                      >
                        <span>#{activeTopicKeyword} 강조 중</span>
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyTranscript}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {copiedTranscript ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        복사됨
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        전사 원문 복사
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="transcript-quick-share-btn"
                    onClick={handleQuickShareFromStudio}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Quick Share · 빠른 공유
                  </button>
                  <button
                    type="button"
                    onClick={onGoToSpeakersTab}
                    className="inline-flex h-8 items-center gap-1 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                  >
                    <Users className="h-3.5 w-3.5" />
                    화자 지정
                  </button>
                </div>
              </div>

              {/* Acoustic Frequency & Voiceprint Speaker Count Visualization */}
              {(memo.acousticAnalysis || audioDebugLog?.acoustic) && (
                <AcousticSpeakerPanel
                  acoustic={(memo.acousticAnalysis || audioDebugLog?.acoustic)!}
                  speakers={memo.speakers}
                  canRecalibrate={Boolean(
                    decodedSamplesRef.current && memo.rawInputText.trim()
                  )}
                  isRecalibrating={isRecalibrating}
                  expectedSpeakerCount={expectedSpeakerCount}
                  onChangeExpectedSpeakerCount={handleRecalibrateSpeakerCount}
                  onReapplyToAi={handleReapplyAcousticToAi}
                  onSeekSeconds={seekAudioToSeconds}
                />
              )}

              {/* Synchronized Waveform Audio Player Bar */}
              <SyncedAudioBar
                audioRef={sourceAudioRef}
                audioUrl={sourceAudioUrl}
                audioLabel={sourceAudioLabel}
                waveformPeaks={waveformPeaks}
                transcript={memo.transcript}
                currentTime={audioCurrentTime}
                duration={audioDuration}
                isPlaying={isPlayingSource}
                playbackRate={playbackRate}
                autoScroll={autoScrollTranscript}
                activeTurn={activeTurn}
                onTogglePlay={handleToggleSourcePlay}
                onSeekSeconds={seekAudioToSeconds}
                onCyclePlaybackRate={handleCyclePlaybackRate}
                onToggleAutoScroll={() => setAutoScrollTranscript((v) => !v)}
                onTimeUpdate={handleSourceTimeUpdate}
                onLoadedMetadata={() => {
                  const dur = sourceAudioRef.current?.duration;
                  if (dur && Number.isFinite(dur)) setAudioDuration(dur);
                }}
                onEnded={() => setIsPlayingSource(false)}
                onPlayStateChange={setIsPlayingSource}
              />

              {/* Speaker Cards Compact Strip */}
              {memo.speakers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSpeakerFilterId('ALL')}
                    className={`h-7 rounded-lg px-2.5 text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                      speakerFilterId === 'ALL'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    전체 화자 ({memo.transcript.length})
                  </button>
                  {memo.speakers.map((spk) => {
                    const selected = speakerFilterId === spk.speakerId;
                    return (
                      <button
                        key={spk.speakerId}
                        type="button"
                        onClick={() =>
                          setSpeakerFilterId(selected ? 'ALL' : spk.speakerId)
                        }
                        className={`h-7 rounded-lg px-2.5 text-[11px] font-medium border transition-colors whitespace-nowrap tabular-nums ${
                          selected
                            ? 'border-blue-700 bg-blue-700 text-white font-semibold'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {spk.assignedName}
                        {spk.assignedCompany && spk.assignedCompany !== '미지정'
                          ? ` (${spk.assignedCompany})`
                          : ''}{' '}
                        · {spk.utteranceCount}회
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Live Transcript Search Input */}
              {memo.transcript.length > 0 && (
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="전사 내용 검색"
                    value={transcriptQuery}
                    onChange={(e) => setTranscriptQuery(e.target.value)}
                    placeholder="발화 내용, 화자, 회사, 타임스탬프 검색..."
                    className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-700 focus:bg-white focus:outline-none"
                  />
                  {transcriptQuery && (
                    <button
                      type="button"
                      onClick={() => setTranscriptQuery('')}
                      aria-label="검색어 지우기"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {memo.transcript.length === 0 ? (
                <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                  음성 녹음 또는 기존 녹음파일을 업로드해 분석하면 화자별로 구분된 전체 녹취와 동기화 플레이어가 여기에 표시됩니다.
                </div>
              ) : filteredTranscript.length === 0 ? (
                <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                  검색 조건에 맞는 발화가 없습니다.
                </div>
              ) : (
                <div
                  ref={transcriptContainerRef}
                  data-testid="transcript-turn-list"
                  className="divide-y divide-slate-100 rounded-xl border border-slate-200 max-h-[600px] overflow-y-auto flex-1"
                >
                  {filteredTranscript.map((turn) => {
                    const matchedSpk = memo.speakers.find(
                      (s) => s.speakerId === turn.speakerId
                    );
                    const isActive = activeTurnId === turn.id;
                    const isKeywordMatch =
                      Boolean(activeTopicKeyword) &&
                      doesTextMatchKeyword(
                        `${turn.speakerName} ${turn.company} ${turn.text}`,
                        activeTopicKeyword
                      );
                    const reverseLinks =
                      summarySyncIndex.reverseTurnMap[turn.id] || [];

                    return (
                      <div
                        key={turn.id}
                        data-turn-id={turn.id}
                        data-active-turn={isActive ? 'true' : 'false'}
                        data-topic-match={isKeywordMatch ? 'true' : 'false'}
                        className={`p-3.5 space-y-1.5 transition-colors ${
                          isActive
                            ? 'bg-blue-50/80 ring-1 ring-inset ring-blue-300'
                            : isKeywordMatch
                              ? 'bg-amber-50/80 border-l-4 border-l-amber-500'
                              : 'bg-white hover:bg-slate-50/70'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-bold text-slate-950">
                              {turn.speakerName}
                              {turn.speakerTitle ? ` ${turn.speakerTitle}` : ''}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-semibold text-blue-700">
                              {turn.company}
                            </span>
                            {matchedSpk?.detectedLabel && (
                              <span className="text-[11px] text-slate-500 truncate max-w-[160px]">
                                ({matchedSpk.detectedLabel})
                              </span>
                            )}
                            {isKeywordMatch && activeTopicKeyword && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                #{activeTopicKeyword}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {reverseLinks.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const firstLink = reverseLinks[0];
                                  setActiveTurnId(turn.id);
                                  setActiveSummaryAnchorKey(firstLink.key);
                                  scrollSummaryAnchorIntoView(firstLink.key);
                                }}
                                className="text-[11px] font-medium text-emerald-700 hover:underline tabular-nums whitespace-nowrap"
                              >
                                연결 요약 {reverseLinks.length}건
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                jumpToTurn(turn, { autoPlay: Boolean(sourceAudioUrl) })
                              }
                              aria-label={`${turn.speakerName} ${turn.timestamp} 시점으로 이동`}
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                                isActive
                                  ? 'border-blue-700 bg-blue-700 text-white'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700'
                              }`}
                            >
                              <Play className="h-2.5 w-2.5 fill-current" />
                              {turn.timestamp ||
                                formatSecondsToTimestamp(
                                  Math.max(0, parseTimestampToSeconds(turn.timestamp))
                                )}
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            jumpToTurn(turn, { autoPlay: Boolean(sourceAudioUrl) })
                          }
                          className="w-full text-left text-xs leading-relaxed text-slate-800 whitespace-pre-wrap focus:outline-none focus-visible:underline"
                        >
                          {turn.text}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* BOTTOM PANE: Generated Summary, Key Takeaways, Discussion Dashboard & Timestamped Table */}
          {(sectionFilter === 'all' || sectionFilter === 'analysis') && (
            <section
              ref={summaryPanelRef}
              data-testid="summary-sync-panel"
              className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col gap-3.5 min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 shrink-0">
                    <Table2 className="h-4 w-4" strokeWidth={1.9} />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-900 truncate">
                      생성된 요약 · 200% 핵심 정리 (시점 동기화)
                    </h2>
                    <p className="text-xs text-slate-500 tabular-nums">
                      핵심 포인트 {memo.keyTakeaways.length}건 · 상세 안건{' '}
                      {memo.discussions.length}건 · 클릭 시 왼쪽 발화 시점으로 이동
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowSummaryEdit((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  {showSummaryEdit ? '완료' : '요약 수정'}
                </button>
              </div>

              {/* Interactive Sentence-Synced Executive Summary + Editable Takeaways/Conclusion */}
              {showSummaryEdit ? (
                <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/30 p-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="edit-executive-summary"
                      className="text-[11px] font-bold text-slate-800"
                    >
                      1. 전체 회의 핵심 요약 (Executive Summary)
                    </label>
                    <textarea
                      id="edit-executive-summary"
                      aria-label="전체 회의 핵심 요약 (수정 가능)"
                      rows={4}
                      value={memo.executiveSummary}
                      onChange={(e) =>
                        onUpdateMemo((prev) => ({
                          ...prev,
                          executiveSummary: e.target.value,
                        }))
                      }
                      className="w-full rounded-xl border border-blue-300 bg-white p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-700 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="edit-key-takeaways"
                      className="text-[11px] font-bold text-slate-800"
                    >
                      2. 핵심 정리 포인트 (줄바꿈으로 항목 구분)
                    </label>
                    <textarea
                      id="edit-key-takeaways"
                      aria-label="핵심 정리 포인트 (수정 가능)"
                      rows={3}
                      value={memo.keyTakeaways.join('\n')}
                      onChange={(e) => {
                        const lines = e.target.value
                          .split(/\r?\n/)
                          .map((s) => s.trim())
                          .filter(Boolean);
                        onUpdateMemo((prev) => ({
                          ...prev,
                          keyTakeaways: lines,
                        }));
                      }}
                      placeholder="한 줄에 하나씩 핵심 결정사항을 입력하세요."
                      className="w-full rounded-xl border border-blue-300 bg-white p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-700 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="edit-report-conclusion"
                      className="text-[11px] font-bold text-slate-800"
                    >
                      3. 보고서 종합 결론 및 권고사항
                    </label>
                    <textarea
                      id="edit-report-conclusion"
                      aria-label="보고서 종합 결론 및 권고사항 (수정 가능)"
                      rows={3}
                      value={memo.reportConclusion || ''}
                      onChange={(e) =>
                        onUpdateMemo((prev) => ({
                          ...prev,
                          reportConclusion: e.target.value,
                        }))
                      }
                      placeholder="경영진 보고용 종합 결론 및 후속 권고사항을 입력하세요."
                      className="w-full rounded-xl border border-blue-300 bg-white p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-700 focus:outline-none"
                    />
                  </div>
                </div>
              ) : summarySyncIndex.executiveSentences.length > 0 ? (
                <div
                  data-testid="summary-sync-executive"
                  className="rounded-xl border border-slate-200 bg-slate-50/70 divide-y divide-slate-200/70"
                >
                  {summarySyncIndex.executiveSentences.map((sent) => {
                    const isLinkedActive =
                      activeSummaryAnchorKey === sent.key ||
                      (Boolean(sent.match) && sent.match?.turnId === activeTurnId);
                    return (
                      <button
                        key={sent.key}
                        type="button"
                        data-anchor-key={sent.key}
                        data-testid={`summary-sync-${sent.key}`}
                        data-linked-active={isLinkedActive ? 'true' : 'false'}
                        onClick={() => jumpFromSummaryMatch(sent.match, sent.key)}
                        disabled={!sent.match}
                        className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2.5 text-xs transition-colors first:rounded-t-xl last:rounded-b-xl ${
                          isLinkedActive
                            ? 'bg-blue-50/90 text-slate-950 font-medium'
                            : 'hover:bg-white text-slate-800'
                        }`}
                      >
                        <span className="leading-relaxed">{sent.text}</span>
                        {sent.match && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums shrink-0 mt-0.5 ${
                              isLinkedActive
                                ? 'border-blue-700 bg-blue-700 text-white'
                                : 'border-slate-200 bg-white text-blue-700'
                            }`}
                          >
                            <Play className="h-2.5 w-2.5 fill-current" />
                            {sent.match.timestamp}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs leading-relaxed text-slate-500">
                  상단 분석 버튼을 실행하거나 음성 파일을 올리면 회의 배경·핵심 결정·일정·리스크 요약이 생성되고 각 문장이 왼쪽 발화 시점과 연결됩니다.
                </div>
              )}

              {(memo.tripleAnalysisSummary || audioDebugLog?.tripleAnalysisSummary) && (
                <TripleAnalysisConsensusCard
                  summary={(memo.tripleAnalysisSummary || audioDebugLog?.tripleAnalysisSummary)!}
                  variant="studio"
                />
              )}

              {/* Current Tab Discussion Status Dashboard (긍정/부정/진행 중/완료 & 중요 필터) */}
              <DiscussionStatusDashboard
                discussions={memo.discussions}
                activeFilter={discussionFilter}
                onSelectFilter={setDiscussionFilter}
                topic={memo.topic}
                projectName={memo.projectName}
              />

              {/* Synchronized Content Analysis & Citation-Linked Summary Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200 max-h-[430px] overflow-y-auto">
                <table
                  data-testid="content-analysis-table"
                  className="w-full text-xs text-left border-collapse"
                >
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2.5 w-24 font-semibold whitespace-nowrap">
                        구분
                      </th>
                      <th className="px-3 py-2.5 min-w-[200px] font-semibold whitespace-nowrap">
                        요약 · 안건 내용
                      </th>
                      <th className="px-2.5 py-2.5 w-20 text-center font-semibold whitespace-nowrap">
                        시점
                      </th>
                      <th className="px-2.5 py-2.5 w-20 text-center font-semibold whitespace-nowrap">
                        중요 · 상태
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {discussionFilter === 'ALL' &&
                      summarySyncIndex.takeaways.map((tk) => {
                        const isLinkedActive =
                          activeSummaryAnchorKey === tk.key ||
                          (Boolean(tk.match) && tk.match?.turnId === activeTurnId);
                        const isKeywordMatch =
                          Boolean(activeTopicKeyword) &&
                          doesTextMatchKeyword(tk.text, activeTopicKeyword);
                        return (
                          <tr
                            key={tk.key}
                            data-anchor-key={tk.key}
                            data-linked-active={isLinkedActive ? 'true' : 'false'}
                            data-topic-match={isKeywordMatch ? 'true' : 'false'}
                            className={`transition-colors ${
                              isLinkedActive
                                ? 'bg-blue-50/90'
                                : isKeywordMatch
                                  ? 'bg-amber-50/85 hover:bg-amber-100/70'
                                  : 'bg-blue-50/25 hover:bg-blue-50/60'
                            }`}
                          >
                            <td className="px-3 py-2.5 align-top whitespace-nowrap">
                              <div className="font-mono text-[11px] font-bold text-blue-700 tabular-nums">
                                핵심 {tk.index + 1}
                              </div>
                              <div className="mt-0.5 text-[11px] font-semibold text-blue-800">
                                핵심 정리
                              </div>
                            </td>
                            <td className="px-3 py-2.5 align-top leading-relaxed">
                              <button
                                type="button"
                                data-testid={`summary-sync-takeaway-${tk.index}`}
                                onClick={() =>
                                  jumpFromSummaryMatch(tk.match, tk.key)
                                }
                                disabled={!tk.match}
                                className="w-full text-left font-medium text-slate-900 hover:text-blue-800 focus:outline-none focus-visible:underline"
                              >
                                {tk.text}
                              </button>
                              {tk.match && (
                                <div className="mt-0.5 text-[11px] text-slate-500">
                                  발화: {tk.match.speakerName}
                                  {tk.match.company &&
                                  tk.match.company !== '미지정'
                                    ? ` · ${tk.match.company}`
                                    : ''}
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-2.5 align-top text-center whitespace-nowrap">
                              {tk.match ? (
                                <button
                                  type="button"
                                  data-testid={`summary-jump-takeaway-${tk.index}`}
                                  onClick={() =>
                                    jumpFromSummaryMatch(tk.match, tk.key)
                                  }
                                  aria-label={`핵심 ${tk.index + 1} 발화 시점 ${tk.match.timestamp} 이동`}
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap transition-colors ${
                                    isLinkedActive
                                      ? 'border-blue-700 bg-blue-700 text-white'
                                      : 'border-blue-200 bg-white text-blue-700 hover:bg-blue-50'
                                  }`}
                                >
                                  <Play className="h-2.5 w-2.5 fill-current shrink-0" />
                                  {tk.match.timestamp}
                                </button>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2.5 align-top text-center font-semibold text-blue-700 whitespace-nowrap">
                              요약
                            </td>
                          </tr>
                        );
                      })}
                    {visibleDiscussions.map((d) => {
                      const sentiment = classifyDiscussionSentiment(d);
                      const sentimentColor =
                        sentiment === '긍정'
                          ? 'text-emerald-700'
                          : sentiment === '부정'
                            ? 'text-red-600'
                            : sentiment === '완료'
                              ? 'text-teal-700'
                              : 'text-blue-700';
                      const match = summarySyncIndex.discussionsById[d.id] || null;
                      const anchorKey = `discussion-${d.id}`;
                      const isLinkedActive =
                        activeSummaryAnchorKey === anchorKey ||
                        (Boolean(match) && match?.turnId === activeTurnId);
                      const isKeywordMatch =
                        Boolean(activeTopicKeyword) &&
                        doesTextMatchKeyword(
                          [d.text, ...(d.subLines || []), d.ownerCompany || ''].join(' '),
                          activeTopicKeyword
                        );

                      return (
                        <tr
                          key={d.id}
                          data-anchor-key={anchorKey}
                          data-linked-active={isLinkedActive ? 'true' : 'false'}
                          data-topic-match={isKeywordMatch ? 'true' : 'false'}
                          className={`transition-colors ${
                            isLinkedActive
                              ? 'bg-blue-50/90'
                              : isKeywordMatch
                                ? 'bg-amber-50/85 hover:bg-amber-100/70'
                                : 'bg-white hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="px-3 py-2.5 align-top whitespace-nowrap">
                            <div
                              className={`text-[11px] font-semibold tabular-nums ${
                                d.isCritical ? 'text-red-600' : 'text-slate-600'
                              }`}
                            >
                              {d.order} · {d.isCritical ? '중요' : '협의'}
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-semibold ${sentimentColor}`}
                            >
                              {sentiment}
                            </div>
                          </td>
                          <td
                            className={`px-3 py-2.5 align-top leading-relaxed ${
                              d.isCritical
                                ? 'font-semibold text-red-700'
                                : 'text-slate-800'
                            }`}
                          >
                            <button
                              type="button"
                              data-testid={`summary-sync-discussion-${d.id}`}
                              onClick={() => jumpFromSummaryMatch(match, anchorKey)}
                              disabled={!match}
                              className="w-full text-left hover:text-blue-800 focus:outline-none focus-visible:underline"
                            >
                              {d.text}
                            </button>
                            {(d.ownerCompany || d.dueDate || match) && (
                              <div className="mt-0.5 text-[11px] font-normal text-slate-500 tabular-nums">
                                {[
                                  d.ownerCompany ? `담당 ${d.ownerCompany}` : '',
                                  d.dueDate ? `기한 ${d.dueDate}` : '',
                                  match ? `발화 ${match.speakerName}` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                            {d.subLines && d.subLines.length > 0 && (
                              <div className="mt-1 pl-3 text-[11px] font-normal text-slate-600 space-y-0.5">
                                {d.subLines.map((sub, sIdx) => (
                                  <div key={sIdx}>{sub}</div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-2.5 py-2.5 align-top text-center whitespace-nowrap">
                            {match ? (
                              <button
                                type="button"
                                data-testid={`summary-jump-discussion-${d.order}`}
                                onClick={() => jumpFromSummaryMatch(match, anchorKey)}
                                aria-label={`안건 ${d.order} 발화 시점 ${match.timestamp} 이동`}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap transition-colors ${
                                  isLinkedActive
                                    ? 'border-blue-700 bg-blue-700 text-white'
                                    : 'border-slate-200 bg-slate-50 text-blue-700 hover:border-blue-300 hover:bg-blue-50'
                                }`}
                              >
                                <Play className="h-2.5 w-2.5 fill-current shrink-0" />
                                {match.timestamp}
                              </button>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="px-2.5 py-2.5 align-top text-center whitespace-nowrap">
                            <div className="flex flex-col items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleDiscussionCritical(d.id)}
                                aria-label={`안건 ${d.order} 중요 플래그 전환`}
                                aria-pressed={d.isCritical}
                                className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                                  d.isCritical
                                    ? 'border-red-300 bg-red-50 text-red-700'
                                    : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                                }`}
                              >
                                <Star
                                  className={`h-3 w-3 shrink-0 ${
                                    d.isCritical
                                      ? 'fill-red-600 text-red-600'
                                      : 'text-slate-400'
                                  }`}
                                />
                                {d.isCritical ? '중요' : '지정'}
                              </button>
                              <span
                                className={`text-[11px] font-semibold whitespace-nowrap ${
                                  d.status === 'OPEN'
                                    ? 'text-amber-700'
                                    : d.status === 'CLOSE'
                                      ? 'text-emerald-700'
                                      : 'text-slate-400'
                                }`}
                              >
                                {d.status === 'NONE' ? '참고' : d.status}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {visibleDiscussions.length === 0 &&
                      (discussionFilter !== 'ALL' ||
                        memo.keyTakeaways.length === 0) && (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-4 py-8 text-center text-slate-400"
                          >
                            {memo.discussions.length === 0
                              ? '회의 내용을 입력하거나 녹음파일을 올려 ‘분석’을 실행하면 요약과 시점 동기화 도표가 자동으로 생성됩니다.'
                              : '선택한 필터 조건에 해당하는 안건이 없습니다. 대시보드에서 필터를 해제해 주세요.'}
                          </td>
                        </tr>
                      )}
                  </tbody>
                </table>
              </div>

              {memo.reportConclusion && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-1">
                  <div className="text-xs font-bold text-blue-900">
                    보고서 종합 결론 및 권고사항
                  </div>
                  <p className="text-xs leading-relaxed text-slate-800 whitespace-pre-wrap">
                    {memo.reportConclusion}
                  </p>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* 3. Date-Sorted Action Items, Schedule Alarms, 완료/진행/리마인드 & Mail Re-Dispatch */}
      {(sectionFilter === 'all' || sectionFilter === 'actions') && (
        <ActionScheduleBoard
          memo={memo}
          onUpdateMemo={onUpdateMemo}
          onTriggerFollowUpEmail={onTriggerFollowUpEmail}
          onJumpToTimestamp={jumpFromTimestampString}
        />
      )}

      {/* 4. Compact Bidirectional Text-to-Speech (TTS) Card */}
      {(sectionFilter === 'all' || sectionFilter === 'tts') && (
        <section
          data-testid="tts-briefing-panel"
          className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-700 shrink-0">
                <Volume2 className="h-4 w-4" strokeWidth={1.9} />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  텍스트 → 음성 보고 브리핑 변환 (TTS)
                </h2>
                <p className="text-xs text-slate-500">
                  핵심 요약, 2인 화자 대화, 또는 공식 보고서 전체를 음성으로 변환해 청취합니다
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setTtsMode('summary')}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  ttsMode === 'summary'
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                핵심 요약 1인 브리핑
              </button>
              <button
                type="button"
                onClick={() => setTtsMode('dialogue')}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  ttsMode === 'dialogue'
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                화자 분리 2인 대화
              </button>
              <button
                type="button"
                onClick={() => setTtsMode('report')}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  ttsMode === 'report'
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                전체 보고서 낭독
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-600 max-h-24 overflow-y-auto">
            {preparedPreview.singleText}
          </div>

          {ttsError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {ttsError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleGenerateTts}
              disabled={isSynthesizingTts || !preparedPreview.singleText.trim()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              {isSynthesizingTts ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  음성 합성 중...
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4" strokeWidth={1.9} />
                  음성 변환 및 재생
                </>
              )}
            </button>

            {ttsAudioUrl && (
              <a
                href={ttsAudioUrl}
                download={`${memo.docNumber || 'briefing'}.wav`}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                WAV 저장
              </a>
            )}
          </div>

          {ttsAudioUrl && (
            <audio controls autoPlay src={ttsAudioUrl} className="w-full h-9" />
          )}
        </section>
      )}
    </div>
  );
};
