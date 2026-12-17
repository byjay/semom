export type DiscussionStatus = 'OPEN' | 'CLOSE' | 'NONE';

export type DiscussionSentiment = '긍정' | '부정' | '진행 중' | '완료';

export type GroupwareStatus = '임시저장' | 'SGW 등록완료' | '이메일 송부완료' | '결재완료';

export type GroupwareCategory = '공정·업무협의' | '기술·설계미팅' | '주간정기회의' | '경영·계약협의';

export interface Attendee {
  id: string;
  name: string;
  title: string;
  company: string;
  department?: string;
  phone?: string;
  email?: string;
  isInternal?: boolean;
}

export interface SpeakerCluster {
  speakerId: string; // e.g., "SPK-1"
  detectedLabel: string; // e.g., "화자 1 (남성 · 중저음)"
  assignedName: string;
  assignedTitle: string;
  assignedCompany: string;
  email?: string;
  sampleQuote: string;
  utteranceCount: number;
  medianPitchHz?: number;
  pitchRangeLabel?: string;
  spectralCentroidHz?: number;
  vocalRegister?: string;
  speakingSharePercent?: number;
}

export interface AcousticSpeakerProfile {
  speakerId: string;
  label: string;
  vocalRegister: string;
  medianPitchHz: number;
  pitchMinHz: number;
  pitchMaxHz: number;
  pitchStdHz: number;
  spectralCentroidHz: number;
  spectralRolloffHz: number;
  bandEnergyRatios: {
    lowHz80to300: number;
    warmthHz300to800: number;
    formantHz800to2500: number;
    presenceHz2500to6000: number;
  };
  speakingSeconds: number;
  speakingSharePercent: number;
  segmentCount: number;
  firstTimestampSec: number;
  sampleTimestamps: string[];
}

export interface AcousticTimelineTurn {
  speakerId: string;
  startSec: number;
  endSec: number;
  medianPitchHz: number;
  spectralCentroidHz: number;
  confidence: number;
}

export interface FrequencyHistogramBin {
  hzRangeLabel: string;
  centerHz: number;
  voicedSeconds: number;
  dominantSpeakerId?: string;
}

export interface VoiceAcousticAnalysis {
  sampleRate: number;
  totalDurationSeconds: number;
  voicedDurationSeconds: number;
  estimatedSpeakerCount: number;
  targetSpeakerCount?: number | null;
  confidence: 'high' | 'medium' | 'low';
  confidenceScore: number;
  overallPitchMinHz: number;
  overallPitchMaxHz: number;
  methodSummary: string;
  clusters: AcousticSpeakerProfile[];
  timeline: AcousticTimelineTurn[];
  pitchHistogram: FrequencyHistogramBin[];
}

export interface TranscriptTurn {
  id: string;
  speakerId: string;
  speakerName: string;
  speakerTitle?: string;
  company: string;
  timestamp: string; // e.g., "00:14"
  text: string;
}

export interface DiscussionItem {
  id: string;
  order: number;
  text: string;
  subLines?: string[];
  status: DiscussionStatus;
  isCritical: boolean;
  sentiment?: DiscussionSentiment;
  ownerCompany?: string;
  dueDate?: string;
  sourceTimestamp?: string;
}

export type ActionItemStatus = '진행' | '완료' | '리마인드';

export interface KeyActionItem {
  id: string;
  task: string;
  assignee: string;
  company: string;
  targetRecipient?: string; // 누구에게 (보고·전달·협의 대상)
  dueDate: string;
  priority: '긴급' | '높음' | '보통';
  status?: ActionItemStatus;
  alarmEnabled?: boolean;
  recipientEmail?: string;
  lastRemindedAt?: string;
  remindCount?: number;
  sourceTimestamp?: string;
}

export interface MeetingMemo {
  id: string;
  docNumber: string;
  organizationName?: string;
  organizationSubtitle?: string;
  department: string;
  pageLabel: string;
  author: string;
  hostCompany?: string; // 주최 회사/기관
  hostPerson?: string; // 주최/주관자
  createdDate: string; // e.g., "2026. 11. 21."
  meetingDateTime: string; // e.g., "2026.11.21. (토) / 14:00 ~ 16:00"
  location: string;
  topic: string;
  category: GroupwareCategory;
  groupwareStatus: GroupwareStatus;
  registeredAt?: string;
  attendees: Attendee[];
  speakers: SpeakerCluster[];
  acousticAnalysis?: VoiceAcousticAnalysis;
  transcript: TranscriptTurn[];
  rawInputText: string;
  executiveSummary: string;
  reportConclusion?: string;
  keyTakeaways: string[];
  takeawayTimestamps?: string[];
  actionItems: KeyActionItem[];
  discussions: DiscussionItem[];
  targetEmailDefault: string;
  extraRecipientEmails?: string[];
  projectName?: string;
  linkedScheduleId?: string;
  topicKeywords?: string[];
  suppressedTopicKeywords?: string[];
  asrVerification?: DualAsrVerificationSummary;
  tripleAnalysisSummary?: TripleAnalysisSummary;
}

export type DualAsrEngineStatus = 'ok' | 'error' | 'skipped' | 'unconfigured';

export interface DualAsrEngineResult {
  engineId: string;
  engineLabel: string;
  modelName: string;
  status: DualAsrEngineStatus;
  transcriptText: string;
  charCount: number;
  filteredHallucinationCount: number;
  durationMs: number;
  groqSlotIndex?: number;
  qualityScore: number;
  error?: string;
}

export interface DualAsrDiffPair {
  lineIndex: number;
  primaryLine: string;
  secondaryLine: string;
  similarityPercent: number;
}

export interface DualAsrVerificationSummary {
  isDualVerified: boolean;
  activeEngineCount: number;
  targetEngineCount: number;
  agreementPercent: number;
  charDelta: number;
  selectedEngineId: string;
  selectedEngineLabel: string;
  verdictSummary: string;
  engines: DualAsrEngineResult[];
  diffPairs: DualAsrDiffPair[];
  segmentCount?: number;
}

export type TripleAnalysisEngineStatus = 'ok' | 'error' | 'fallback' | 'unconfigured';

export interface TripleAnalysisEngineSnapshot {
  engineId: string;
  engineLabel: string;
  modelName: string;
  status: TripleAnalysisEngineStatus;
  durationMs: number;
  groqSlotIndex?: number;
  topic: string;
  executiveSummary: string;
  reportConclusion?: string;
  keyTakeaways: string[];
  actionItemCount: number;
  discussionCount: number;
  agreementPercent: number;
  qualityScore: number;
  error?: string;
}

export interface TripleAnalysisSummary {
  isTripleVerified: boolean;
  activeEngineCount: number;
  targetEngineCount: number;
  consensusScorePercent: number;
  selectedPrimaryEngineId: string;
  selectedPrimaryEngineLabel: string;
  mergedSummaryMethod: string;
  corroboratedTakeawayCount: number;
  totalMergedTakeaways: number;
  engines: TripleAnalysisEngineSnapshot[];
}

export type ProjectScheduleStatus = '예정' | '진행중' | '완료' | '지연';

export interface ProjectScheduleItem {
  id: string;
  projectName: string;
  title: string;
  phase: string;
  date: string; // YYYY-MM-DD
  endDate?: string;
  timeLabel?: string;
  attendees: string[];
  ownerCompany?: string;
  status: ProjectScheduleStatus;
  notes?: string;
  linkedMeetingId?: string;
  createdAt: string;
}

export interface CompanyTodoItem {
  id: string;
  company: string;
  projectName: string;
  task: string;
  assignee: string;
  dueDate: string; // YYYY-MM-DD
  priority: '긴급' | '높음' | '보통';
  completed: boolean;
  linkedScheduleId?: string;
  linkedMeetingId?: string;
  createdAt: string;
}

export interface DirectoryContact {
  id: string;
  name: string;
  title: string;
  company: string;
  department?: string;
  phone?: string;
  email: string;
  isInternal: boolean;
  createdAt: string;
}

export type EmailDispatchType = '초기송부' | '재반송·확인요청' | '리마인드';

export interface EmailDispatchRecord {
  id: string;
  meetingId: string;
  docNumber: string;
  topic: string;
  to: string[];
  cc: string[];
  subject: string;
  bodyPreview: string;
  sentAt: string;
  status: '발송완료';
  dispatchType?: EmailDispatchType;
}

export type RealtimeVoiceEngineId = 'webspeech' | 'vad-chunk' | 'dual-hybrid';

export interface AudioChunkDebugEntry {
  index: number;
  bytes: number;
  receivedBytesAfter: number;
  httpStatus: number;
  durationMs: number;
  ok: boolean;
  error?: string;
}

export type GroqSlotHealthStatus =
  | 'ready'
  | 'cooldown'
  | 'auth_error'
  | 'error'
  | 'unconfigured';

export interface GroqSlotPublicStatus {
  slotIndex: number;
  envName: string;
  configured: boolean;
  status: GroqSlotHealthStatus;
  cooldownRemainingSec: number;
  requestsUsed: number;
  successCount: number;
  failureCount: number;
  lastUsedAt?: string;
  lastStatusCode?: number;
  lastError?: string;
}

export interface GroqRotationSnapshot {
  totalSlots: number;
  configuredCount: number;
  activeHealthyCount: number;
  parallelBatchSize: number;
  nextCursorSlot: number;
  slots: GroqSlotPublicStatus[];
}

export interface AudioSegmentDebugEntry {
  index: number;
  offsetSeconds: number;
  durationSeconds: number;
  byteLength: number;
  meanVolumeDb?: number;
  maxVolumeDb?: number;
  isSilent: boolean;
  skippedSilent?: boolean;
  status: 'pending' | 'transcribing' | 'done' | 'skipped' | 'error';
  engineUsed?: string;
  groqSlotIndex?: number;
  transcriptChars?: number;
  durationMs?: number;
  retryCount?: number;
  filteredHallucinationCount?: number;
  asrVerification?: DualAsrVerificationSummary;
  error?: string;
}

export type MeetingLanguageCode = 'ko' | 'en' | 'auto' | (string & {});

export interface DetectedLanguageInfo {
  code: MeetingLanguageCode;
  rawLabel?: string;
  source: 'audio-probe' | 'whisper-segment' | 'transcript-hint' | 'manual' | 'fallback';
  probeSeconds?: number;
  sampleText?: string;
}

export interface AudioDebugSessionLog {
  sessionId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  totalChunksPlanned: number;
  parallelConcurrency?: number;
  stage: 'init' | 'chunking' | 'preparing' | 'transcribing' | 'analyzing' | 'completed' | 'error';
  startedAt: string;
  finishedAt?: string;
  error?: string;
  detectedLanguage?: DetectedLanguageInfo;
  chunks: AudioChunkDebugEntry[];
  ffmpeg?: {
    durationSeconds: number;
    speechCutMode: 'silence-aligned' | 'fixed-interval' | 'single-segment';
    silentSkippedCount: number;
    filterChain?: string;
    inputCodec?: string;
    inputSampleRate?: number;
    inputChannels?: number;
    inputFormat?: string;
    outputSpec?: string;
  };
  segments: AudioSegmentDebugEntry[];
  acoustic?: VoiceAcousticAnalysis;
  groqRotation?: GroqRotationSnapshot;
  verbatimCoveragePercent?: number;
  asrVerification?: DualAsrVerificationSummary;
  tripleAnalysisSummary?: TripleAnalysisSummary;
}

