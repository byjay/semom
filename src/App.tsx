import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  FileCheck2,
  FileText,
  FolderArchive,
  Home,
  ListTodo,
  Mail,
  Menu,
  Mic,
  Plus,
  Settings,
  Users,
  X,
} from 'lucide-react';
import type {
  AudioDebugSessionLog,
  CompanyTodoItem,
  DirectoryContact,
  DualAsrVerificationSummary,
  EmailDispatchRecord,
  EmailDispatchType,
  GroqRotationSnapshot,
  KeyActionItem,
  MeetingLanguageCode,
  MeetingMemo,
  ProjectScheduleItem,
  ProjectScheduleStatus,
  TripleAnalysisSummary,
  VoiceAcousticAnalysis,
} from './types/meeting';
import {
  INITIAL_COMPANY_TODOS,
  INITIAL_DIRECTORY_CONTACTS,
  INITIAL_EMAIL_LOGS,
  INITIAL_PROJECT_SCHEDULES,
  INITIAL_SEED_MEETINGS,
} from './data/seedMeetings';
import {
  auditSgwWwdmsConsistency,
  buildAttendeesFromSchedule,
  extractMeetingTimeLabel,
  formatMeetingDateFromIso,
  getMeetingDateIso,
  hasSubstantiveMeetingContent,
  mergeCalendarMeetings,
  toIsoDateString,
} from './utils/calendarLogic';
import {
  buildAcousticFallbackTranscriptFromAnalysis,
  buildLocalFallbackAnalysisFromTranscript,
  deduplicateSegmentBoundaryLines,
  detectLanguageFromTextSample,
  fetchApiJsonWithRetry,
  formatDetectedLanguageLabel,
  isHtmlProxyOrTransientError,
  isMissingApiKeyMessage,
  normalizeDetectedLanguageCode,
  resolveStreamingAnalysisLanguage,
  safeParseJsonResponse,
} from './utils/audioAnalysisLogic';
import {
  aggregateSessionDualAsrVerification,
  buildLocalTripleFallbackSummary,
} from './utils/multiEngineVerification';
import {
  DEFAULT_PARALLEL_CONCURRENCY,
  runWithConcurrency,
} from './utils/groqKeyRotator';
import {
  addCustomTopicKeyword,
  removeTopicKeywordFromMemo,
  resetTopicKeywordsFromMemo,
} from './utils/topicKeywordLogic';
import { buildBatchCardsEmailDraft } from './utils/businessCardBatchLogic';
import {
  type DuplicateResolutionMode,
  type FollowUpEmailDraft,
  buildEnrichedMemoFromAnalysis,
  buildFollowUpReminderEmail,
  buildQuickShareEmailDraft,
  extractNewDirectoryContacts,
  extractPendingTodoPayloads,
  formatAutoDocDate,
  formatAutoMeetingDateTime,
  generateDocumentCode,
  registerContactToMomAndRecipients,
  resolveDuplicateDirectoryContact,
  validateEmailDispatchInput,
} from './utils/momLogic';
import { downloadMomAsPdf } from './utils/momPdfExport';
import {
  HomeLauncher,
  type LauncherActionId,
} from './components/HomeLauncher';
import {
  type OneStopAutomationOptions,
  type OneStopPipelineSummary,
  VoiceTextStudio,
} from './components/VoiceTextStudio';
import type {
  OneStopPipelineMode,
  OneStopPipelineStage,
} from './utils/oneStopPipelineTracker';
import { SpeakerAttendeeEditor } from './components/SpeakerAttendeeEditor';
import { MomDocumentSheet } from './components/MomDocumentSheet';
import { MomCategoryChart } from './components/MomCategoryChart';
import { GroupwareArchiveView } from './components/GroupwareArchiveView';
import { MeetingCalendarView } from './components/MeetingCalendarView';
import { CompanyTodoBoard } from './components/CompanyTodoBoard';
import { EmailDispatchModal } from './components/EmailDispatchModal';
import { TopicKeywordTagsBar } from './components/TopicKeywordTagsBar';
import {
  BusinessCardScannerModal,
  type ScannedCardPayload,
} from './components/BusinessCardScannerModal';
import { SettingsModal } from './components/SettingsModal';
import { SgwBrandMark } from './components/SgwIcons';
import {
  type AppSettings,
  loadAppSettings,
  resetAppSettings,
  saveAppSettings,
} from './utils/appSettingsLogic';

type WorkspaceTab =
  | 'home'
  | 'studio'
  | 'speakers'
  | 'mom'
  | 'calendar'
  | 'todos'
  | 'archive';

function createBlankMeeting(sequence: number): MeetingMemo {
  const now = new Date();
  return {
    id: `mom-draft-${Date.now()}`,
    docNumber: generateDocumentCode(now, sequence),
    organizationName: 'SEASTAR',
    organizationSubtitle: 'World Shipbuilding & Offshore Design Provider',
    department: '',
    pageLabel: '1/1 페이지',
    author: '',
    createdDate: formatAutoDocDate(now),
    meetingDateTime: formatAutoMeetingDateTime(now),
    location: '',
    topic: '',
    category: '공정·업무협의',
    groupwareStatus: '임시저장',
    targetEmailDefault: '',
    attendees: [],
    speakers: [],
    transcript: [],
    rawInputText: '',
    executiveSummary: '',
    keyTakeaways: [],
    actionItems: [],
    discussions: [],
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('home');
  const [meetings, setMeetings] = useState<MeetingMemo[]>(INITIAL_SEED_MEETINGS);
  const [directory, setDirectory] = useState<DirectoryContact[]>(
    INITIAL_DIRECTORY_CONTACTS
  );
  const [emailLogs, setEmailLogs] =
    useState<EmailDispatchRecord[]>(INITIAL_EMAIL_LOGS);
  const [schedules, setSchedules] = useState<ProjectScheduleItem[]>(
    INITIAL_PROJECT_SCHEDULES
  );
  const [todos, setTodos] = useState<CompanyTodoItem[]>(INITIAL_COMPANY_TODOS);
  const [activeMemo, setActiveMemo] = useState<MeetingMemo>(
    () => INITIAL_SEED_MEETINGS[0] || createBlankMeeting(1)
  );

  const [isLoadingBootstrap, setIsLoadingBootstrap] = useState(true);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isRegistering, setIsRegistering] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailPreset, setEmailPreset] = useState<FollowUpEmailDraft | null>(
    null
  );
  const [businessCardModalOpen, setBusinessCardModalOpen] = useState(false);
  const [cardScannerPreset, setCardScannerPreset] = useState<{
    name?: string;
    company?: string;
    email?: string;
  } | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [lastOneStopSync, setLastOneStopSync] =
    useState<OneStopPipelineSummary | null>(null);
  const [oneStopStage, setOneStopStage] =
    useState<OneStopPipelineStage>('idle');
  const [oneStopMode, setOneStopMode] =
    useState<OneStopPipelineMode>('idle');
  const [appSettings, setAppSettings] = useState<AppSettings>(() =>
    loadAppSettings()
  );
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [oneStopOptions, setOneStopOptions] =
    useState<OneStopAutomationOptions>(() => {
      const initial = loadAppSettings();
      return {
        autoDownloadPdf: initial.autoDownloadPdf,
        autoDispatchEmail: initial.autoDispatchEmail,
        autoGenerateTts: initial.autoGenerateTts,
      };
    });
  const [pendingAudioFile, setPendingAudioFile] = useState<File | null>(null);
  const [pendingAutoRecord, setPendingAutoRecord] = useState(false);
  const [audioDebugLog, setAudioDebugLog] = useState<AudioDebugSessionLog | null>(null);
  const [groqRotation, setGroqRotation] = useState<GroqRotationSnapshot | null>(null);
  const [aiHealth, setAiHealth] = useState<{
    aiConfigured: boolean;
    geminiConfigured: boolean;
    groqConfiguredCount: number;
  } | null>(null);
  const [activeTopicKeyword, setActiveTopicKeyword] = useState<string | null>(null);

  const handleUpdateAppSettings = (next: AppSettings) => {
    const saved = saveAppSettings(next);
    setAppSettings(saved);
    setOneStopOptions({
      autoDownloadPdf: saved.autoDownloadPdf,
      autoDispatchEmail: saved.autoDispatchEmail,
      autoGenerateTts: saved.autoGenerateTts,
    });
  };

  const handleResetAppSettings = () => {
    const reset = resetAppSettings();
    setAppSettings(reset);
    setOneStopOptions({
      autoDownloadPdf: reset.autoDownloadPdf,
      autoDispatchEmail: reset.autoDispatchEmail,
      autoGenerateTts: reset.autoGenerateTts,
    });
    showNotice('모든 설정을 기본 권장값으로 초기화했습니다.');
  };

  const handleChangeOneStopOptions = (next: OneStopAutomationOptions) => {
    setOneStopOptions(next);
    const saved = saveAppSettings({
      ...appSettings,
      autoDownloadPdf: next.autoDownloadPdf,
      autoDispatchEmail: next.autoDispatchEmail,
      autoGenerateTts: next.autoGenerateTts,
    });
    setAppSettings(saved);
  };

  useEffect(() => {
    setActiveTopicKeyword(null);
  }, [activeMemo.id]);

  const handleAddTopicKeyword = (keyword: string) => {
    setActiveMemo((prev) => {
      const next = addCustomTopicKeyword(prev, keyword);
      return { ...prev, ...next };
    });
  };

  const handleRemoveTopicKeyword = (keyword: string) => {
    setActiveMemo((prev) => {
      const next = removeTopicKeywordFromMemo(prev, keyword);
      return { ...prev, ...next };
    });
  };

  const handleResetTopicKeywords = () => {
    setActiveMemo((prev) => ({
      ...prev,
      ...resetTopicKeywordsFromMemo(),
    }));
  };

  const refreshGroqStatus = async () => {
    try {
      const { res, data } = await fetchApiJsonWithRetry<{
        aiConfigured?: boolean;
        geminiConfigured?: boolean;
        groqConfiguredCount?: number;
        groqRotation?: GroqRotationSnapshot;
      }>('/api/health', { method: 'GET' }, { maxAttempts: 2, backoffMs: 250 });
      if (!res.ok) return;
      if (typeof data.aiConfigured === 'boolean') {
        setAiHealth({
          aiConfigured: data.aiConfigured,
          geminiConfigured: Boolean(data.geminiConfigured),
          groqConfiguredCount: Number(data.groqConfiguredCount || 0),
        });
      }
      if (data.groqRotation) {
        setGroqRotation(data.groqRotation);
      }
    } catch {
      // Ignore transient network errors on status check
    }
  };

  const openBusinessCardModalWithPreset = (preset?: {
    name?: string;
    company?: string;
    email?: string;
  }) => {
    setCardScannerPreset(preset || null);
    setBusinessCardModalOpen(true);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/bootstrap');
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        if (Array.isArray(data.meetings) && data.meetings.length > 0) {
          setMeetings(data.meetings);
          setActiveMemo(data.meetings[0]);
        }
        if (Array.isArray(data.directory)) {
          setDirectory(data.directory);
        }
        if (Array.isArray(data.emailLogs)) {
          setEmailLogs(data.emailLogs);
        }
        if (Array.isArray(data.schedules)) {
          setSchedules(data.schedules);
        }
        if (Array.isArray(data.todos)) {
          setTodos(data.todos);
        }
      } catch {
        // Keep initial state if bootstrap request fails transiently
      } finally {
        if (active) setIsLoadingBootstrap(false);
      }
    })();
    void refreshGroqStatus();
    return () => {
      active = false;
    };
  }, []);

  const showNotice = (msg: string) => {
    setNoticeMessage(msg);
    window.setTimeout(() => {
      setNoticeMessage((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  const applyAiAnalysisResult = (
    transcriptText: string,
    analysis: Record<string, unknown>,
    acousticAnalysis?: VoiceAcousticAnalysis | null,
    verification?: {
      asrVerification?: DualAsrVerificationSummary | null;
      tripleAnalysisSummary?: TripleAnalysisSummary | null;
    }
  ): MeetingMemo => {
    const enrichedMemo = buildEnrichedMemoFromAnalysis(activeMemo, {
      transcriptText,
      analysis,
      directory,
      acousticAnalysis,
      asrVerification: verification?.asrVerification,
      tripleAnalysisSummary: verification?.tripleAnalysisSummary,
    });
    setActiveMemo(enrichedMemo);
    return enrichedMemo;
  };

  const executeOneStopSyncAfterAnalysis = async (
    enrichedMemo: MeetingMemo,
    warningMessage?: string
  ) => {
    setOneStopStage('sgw-sync');
    const todayIso = toIsoDateString(new Date());
    const projectName = (enrichedMemo.projectName || '').trim() || 'Sedms';
    const concurrency = appSettings.parallelConcurrency || DEFAULT_PARALLEL_CONCURRENCY;
    let workingMemo: MeetingMemo = {
      ...enrichedMemo,
      projectName,
    };

    // 1. Register any new named attendees with emails into bmail directory (parallel)
    let directoryAdded = 0;
    let latestDirectory = directory;
    try {
      const newContacts = extractNewDirectoryContacts(workingMemo, directory);
      if (newContacts.length > 0) {
        const dirResults = await runWithConcurrency(
          newContacts,
          concurrency,
          async (contact) => {
            const res = await fetch('/api/directory', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(contact),
            });
            const data = await safeParseJsonResponse<{
              directory?: DirectoryContact[];
            }>(res);
            return { ok: res.ok, directory: data.directory };
          }
        );
        for (const r of dirResults) {
          if (r.ok && Array.isArray(r.directory)) {
            latestDirectory = r.directory;
            directoryAdded += 1;
          }
        }
      }
      if (directoryAdded > 0) {
        setDirectory(latestDirectory);
      }
    } catch {
      // Non-critical: keep going with MOM & schedule sync
    }

    // 2. Create or update linked project schedule on the calendar (when enabled)
    let scheduleSynced = false;
    let latestSchedules = schedules;
    if (appSettings.autoSyncSchedule) {
      try {
        const isoDate = getMeetingDateIso(workingMemo) || todayIso;
        const timeLabel =
          extractMeetingTimeLabel(workingMemo.meetingDateTime) || undefined;
        const attendeeLabels = workingMemo.attendees
          .map((a) => `${a.company} ${a.name}${a.title ? ` ${a.title}` : ''}`.trim())
          .filter(Boolean);
        const ownerCompany =
          workingMemo.attendees.find((a) => !a.isInternal)?.company ||
          workingMemo.attendees[0]?.company ||
          workingMemo.organizationName?.trim() ||
          undefined;
        const title = workingMemo.topic.trim() || `${projectName} 회의 일정`;

        const alreadyLinked = workingMemo.linkedScheduleId
          ? schedules.find((s) => s.id === workingMemo.linkedScheduleId)
          : undefined;

        if (alreadyLinked) {
          const res = await fetch(`/api/schedules/${alreadyLinked.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              projectName,
              title,
              date: isoDate,
              timeLabel,
              attendees: attendeeLabels,
              ownerCompany,
              linkedMeetingId: workingMemo.id,
            }),
          });
          const data = await safeParseJsonResponse<{
            schedules?: ProjectScheduleItem[];
          }>(res);
          if (res.ok && Array.isArray(data.schedules)) {
            latestSchedules = data.schedules;
            setSchedules(data.schedules);
            scheduleSynced = true;
          }
        } else {
          const res = await fetch('/api/schedules', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              projectName,
              title,
              phase: workingMemo.category || '협의',
              date: isoDate,
              timeLabel,
              attendees: attendeeLabels,
              ownerCompany,
              status: '진행중' as ProjectScheduleStatus,
              notes: workingMemo.executiveSummary?.slice(0, 160) || undefined,
              linkedMeetingId: workingMemo.id,
            }),
          });
          const data = await safeParseJsonResponse<{
            schedule?: ProjectScheduleItem;
            schedules?: ProjectScheduleItem[];
          }>(res);
          if (res.ok) {
            if (Array.isArray(data.schedules)) {
              latestSchedules = data.schedules;
              setSchedules(data.schedules);
            }
            if (data.schedule?.id) {
              workingMemo = {
                ...workingMemo,
                linkedScheduleId: data.schedule.id,
              };
            }
            scheduleSynced = true;
          }
        }
      } catch {
        // Non-critical: continue saving MOM
      }
    }

    // 3. Register official MOM into SGW groupware archive
    let savedMemo: MeetingMemo = workingMemo;
    let latestMeetings = meetings;
    try {
      const momPayload: MeetingMemo = {
        ...workingMemo,
        groupwareStatus:
          workingMemo.groupwareStatus === '이메일 송부완료'
            ? '이메일 송부완료'
            : 'SGW 등록완료',
        registeredAt: new Date().toISOString(),
      };
      const res = await fetch('/api/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(momPayload),
      });
      const data = await safeParseJsonResponse<{
        meeting?: MeetingMemo;
        meetings?: MeetingMemo[];
        schedules?: ProjectScheduleItem[];
      }>(res);
      if (res.ok && data.meeting) {
        savedMemo = data.meeting;
        setActiveMemo(data.meeting);
        if (Array.isArray(data.meetings)) {
          latestMeetings = data.meetings;
          setMeetings(data.meetings);
        }
        if (Array.isArray(data.schedules)) {
          latestSchedules = data.schedules;
          setSchedules(data.schedules);
        }
      }
    } catch {
      // Keep workingMemo in local state if persistence fails transiently
    }

    // 4. Create deduplicated company-wise To-Dos in parallel batches & reconcile status (when enabled)
    let todosCreated = 0;
    let todosReconciled = 0;
    let latestTodos = todos;
    if (appSettings.autoSyncTodos) {
      try {
        const pendingPayloads = extractPendingTodoPayloads(
          savedMemo,
          latestTodos,
          todayIso
        );
        if (pendingPayloads.length > 0) {
          const todoResults = await runWithConcurrency(
            pendingPayloads,
            concurrency,
            async (payload) => {
              const res = await fetch('/api/todos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              });
              const data = await safeParseJsonResponse<{
                todos?: CompanyTodoItem[];
              }>(res);
              return { ok: res.ok, todos: data.todos };
            }
          );
          for (const r of todoResults) {
            if (r.ok && Array.isArray(r.todos)) {
              latestTodos = r.todos;
              todosCreated += 1;
            }
          }
        }

        const preAudit = auditSgwWwdmsConsistency({
          activeMemo: savedMemo,
          meetings: latestMeetings,
          schedules: latestSchedules,
          todos: latestTodos,
          directory: latestDirectory,
        });
        if (preAudit.statusMismatchTodos.length > 0) {
          const patchResults = await runWithConcurrency(
            preAudit.statusMismatchTodos,
            concurrency,
            async (mismatch) => {
              const pRes = await fetch(`/api/todos/${mismatch.todoId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ completed: mismatch.expectedCompleted }),
              });
              const pData = await safeParseJsonResponse<{
                todos?: CompanyTodoItem[];
              }>(pRes);
              return { ok: pRes.ok, todos: pData.todos };
            }
          );
          for (const r of patchResults) {
            if (r.ok && Array.isArray(r.todos)) {
              latestTodos = r.todos;
              todosReconciled += 1;
            }
          }
        }

        if (todosCreated > 0 || todosReconciled > 0) {
          setTodos(latestTodos);
        }
      } catch {
        // Non-critical: report what succeeded
      }
    }

    // 5. Audit SGW / WWDMS homogenization & missing email contacts
    const postAudit = auditSgwWwdmsConsistency({
      activeMemo: savedMemo,
      meetings: latestMeetings,
      schedules: latestSchedules,
      todos: latestTodos,
      directory: latestDirectory,
    });

    // 6. Optional Auto-PDF Download
    let pdfAutoSaved = false;
    if (oneStopOptions.autoDownloadPdf) {
      try {
        await downloadMomAsPdf(savedMemo);
        pdfAutoSaved = true;
      } catch {
        // Non-critical
      }
    }

    // 7. Optional Auto-Quick-Share Email Dispatch (or open pre-filled modal if email missing)
    let emailAutoDispatched = false;
    if (oneStopOptions.autoDispatchEmail) {
      const quickDraft = buildQuickShareEmailDraft(savedMemo, latestDirectory);
      const validation = validateEmailDispatchInput({
        to: quickDraft.to,
        cc: quickDraft.cc,
        subject: quickDraft.subject,
        body: quickDraft.body,
      });
      if (validation.valid) {
        try {
          const emailRes = await fetch('/api/email/dispatch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              meetingId: savedMemo.id,
              docNumber: savedMemo.docNumber,
              topic: savedMemo.topic,
              to: quickDraft.to,
              cc: quickDraft.cc,
              subject: quickDraft.subject,
              body: quickDraft.body,
              dispatchType: quickDraft.dispatchType,
            }),
          });
          const emailData = await safeParseJsonResponse<{
            emailLogs?: EmailDispatchRecord[];
            meetings?: MeetingMemo[];
          }>(emailRes);
          if (emailRes.ok) {
            if (Array.isArray(emailData.emailLogs)) {
              setEmailLogs(emailData.emailLogs);
            }
            if (Array.isArray(emailData.meetings)) {
              setMeetings(emailData.meetings);
            }
            savedMemo = {
              ...savedMemo,
              groupwareStatus: '이메일 송부완료',
            };
            setActiveMemo(savedMemo);
            emailAutoDispatched = true;
          }
        } catch {
          setEmailPreset(quickDraft);
          setEmailModalOpen(true);
        }
      } else {
        setEmailPreset(quickDraft);
        setEmailModalOpen(true);
      }
    }

    setLastOneStopSync({
      meetingId: savedMemo.id,
      docNumber: savedMemo.docNumber,
      projectName,
      speakersCount: savedMemo.speakers.length,
      transcriptCount: savedMemo.transcript.length,
      discussionsCount: savedMemo.discussions.length,
      todosCreated,
      todosReconciled,
      directoryAdded,
      scheduleSynced,
      consistencyPercent: postAudit.consistencyPercent,
      missingEmailCount: postAudit.missingEmailContacts.length,
      pdfAutoSaved,
      emailAutoDispatched,
      ttsAutoRequested: oneStopOptions.autoGenerateTts,
      completedAt: new Date().toISOString(),
    });
    setOneStopStage('completed');
    if (appSettings.autoOpenMomAfterAnalysis) {
      setActiveTab('mom');
    }

    showNotice(
      warningMessage ||
        `원스톱 파이프라인 완료 — 화자 ${savedMemo.speakers.length}명 · 전사 ${savedMemo.transcript.length}건 · 안건 ${savedMemo.discussions.length}건 · SGW 등록 · 캘린더${
          scheduleSynced ? ' 연동' : ''
        } · 회사별 To-Do ${todosCreated}건${
          pdfAutoSaved ? ' · PDF 저장' : ''
        }${emailAutoDispatched ? ' · 메일 발송' : ''} (정합률 ${
          postAudit.consistencyPercent
        }%)`
    );
  };

  const handleRunTextAnalysis = async (
    rawText: string,
    overrideAcoustic?: VoiceAcousticAnalysis | null
  ) => {
    setAnalysisError(null);
    setOneStopMode('text');
    setOneStopStage('analysis');
    setIsAnalyzing(true);
    const effectiveAcoustic = overrideAcoustic ?? activeMemo.acousticAnalysis;
    try {
      const { res, data } = await fetchApiJsonWithRetry<{
        error?: string;
        transcriptText?: string;
        analysis?: Record<string, unknown>;
        tripleAnalysisSummary?: TripleAnalysisSummary;
        acousticAnalysis?: VoiceAcousticAnalysis;
      }>('/api/ai/analyze-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText,
          topicHint: activeMemo.topic,
          location: activeMemo.location,
          author: activeMemo.author,
          department: activeMemo.department,
          acousticAnalysis: effectiveAcoustic,
          language: appSettings.defaultLanguage,
          speedMode: appSettings.speedMode,
          tripleVerify: appSettings.enableTripleAnalysis,
          allowOfflineFallback: appSettings.acousticOfflineFallback,
        }),
      });
      if (!res.ok || !data.analysis) {
        throw new Error(data.error || 'AI 분석 요청에 실패했습니다.');
      }
      const resolvedTriple =
        data.tripleAnalysisSummary ??
        (data.analysis.tripleAnalysisSummary as TripleAnalysisSummary | undefined);
      if (resolvedTriple) {
        setAudioDebugLog((prev) =>
          prev ? { ...prev, tripleAnalysisSummary: resolvedTriple } : prev
        );
      }
      const enrichedMemo = applyAiAnalysisResult(
        data.transcriptText || rawText,
        data.analysis,
        data.acousticAnalysis || effectiveAcoustic,
        {
          asrVerification: activeMemo.asrVerification,
          tripleAnalysisSummary: resolvedTriple,
        }
      );
      await executeOneStopSyncAfterAnalysis(enrichedMemo);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI 분석 중 오류가 발생했습니다.';
      if (
        rawText.trim().length >= 6 &&
        (isMissingApiKeyMessage(msg) || isHtmlProxyOrTransientError(err))
      ) {
        const localAnalysis = buildLocalFallbackAnalysisFromTranscript({
          transcriptText: rawText,
          knownDirectory: directory,
          acousticAnalysis: effectiveAcoustic,
          topicHint: activeMemo.topic,
          author: activeMemo.author,
        });
        const localTripleSummary = buildLocalTripleFallbackSummary(
          localAnalysis,
          isMissingApiKeyMessage(msg)
            ? 'AI 키(GROQ_API_KEY_1~5 또는 GEMINI_API_KEY) 미등록 상태로 로컬 구조화 요약을 생성했습니다.'
            : '서버 연결 지연으로 로컬 구조화 요약을 생성했습니다.'
        );
        setAudioDebugLog((prev) =>
          prev ? { ...prev, tripleAnalysisSummary: localTripleSummary } : prev
        );
        const enrichedLocal = applyAiAnalysisResult(
          rawText,
          localAnalysis,
          effectiveAcoustic,
          {
            asrVerification: activeMemo.asrVerification,
            tripleAnalysisSummary: localTripleSummary,
          }
        );
        await executeOneStopSyncAfterAnalysis(
          enrichedLocal,
          isMissingApiKeyMessage(msg)
            ? 'AI 키(GROQ_API_KEY_1~5 또는 GEMINI_API_KEY)가 미등록 상태여서 입력된 실제 발화·주파수 화자분석을 기준으로 로컬 구조화를 완료했습니다. 정밀 AI 요약을 원하시면 Settings > Secrets에서 키를 등록해 주세요.'
            : '서버 연결이 불안정해 입력된 실제 발화를 기준으로 로컬 구조화를 완료했습니다.'
        );
      } else {
        setOneStopStage('error');
        setAnalysisError(msg);
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRunAudioAnalysis = async (
    audioBase64: string,
    mimeType: string,
    options?: {
      fileName?: string;
      liveTranscriptHint?: string;
      expectedSpeakerCount?: number | null;
      language?: MeetingLanguageCode;
    }
  ) => {
    setAnalysisError(null);
    setOneStopMode('audio');
    setOneStopStage('audio-processing');
    setIsAnalyzing(true);
    try {
      const { res, data } = await fetchApiJsonWithRetry<{
        error?: string;
        transcriptText?: string;
        analysis?: Record<string, unknown>;
        asrVerification?: DualAsrVerificationSummary;
        tripleAnalysisSummary?: TripleAnalysisSummary;
        acousticAnalysis?: VoiceAcousticAnalysis;
        warning?: string;
      }>('/api/ai/transcribe-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType,
          fileName: options?.fileName,
          liveTranscriptHint: options?.liveTranscriptHint,
          expectedSpeakerCount:
            options?.expectedSpeakerCount ?? appSettings.defaultExpectedSpeakerCount,
          language: options?.language ?? appSettings.defaultLanguage,
          topicHint: activeMemo.topic,
          location: activeMemo.location,
          author: activeMemo.author,
          department: activeMemo.department,
          speedMode: appSettings.speedMode,
          dualVerify: appSettings.enableDualAsr,
          tripleVerify: appSettings.enableTripleAnalysis,
          enableAcousticDiarization: appSettings.enableAcousticDiarization,
          allowOfflineFallback: appSettings.acousticOfflineFallback,
        }),
      });
      if (!res.ok || !data.analysis) {
        throw new Error(data.error || '음성 인식 분석에 실패했습니다.');
      }
      const enrichedMemo = applyAiAnalysisResult(
        data.transcriptText || '',
        data.analysis,
        data.acousticAnalysis,
        {
          asrVerification: data.asrVerification,
          tripleAnalysisSummary: data.tripleAnalysisSummary,
        }
      );
      await executeOneStopSyncAfterAnalysis(enrichedMemo, data.warning);
    } catch (err) {
      setOneStopStage('error');
      setAnalysisError(
        err instanceof Error ? err.message : '음성 분석 중 오류가 발생했습니다.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRunStreamingAudioAnalysis = async (params: {
    fileOrBlob: Blob;
    mimeType: string;
    fileName: string;
    liveTranscriptHint?: string;
    expectedSpeakerCount?: number | null;
    language?: MeetingLanguageCode;
    onProgress?: (stage: string) => void;
  }) => {
    setAnalysisError(null);
    setOneStopMode('audio');
    setOneStopStage('audio-processing');
    setIsAnalyzing(true);
    let sessionId = '';
    const SLICE_BYTES = 1024 * 1024; // 1MB chunks to avoid reverse-proxy body limits
    const totalSize = params.fileOrBlob.size;
    const totalChunksPlanned = Math.max(1, Math.ceil(totalSize / SLICE_BYTES));
    const concurrency = appSettings.parallelConcurrency || DEFAULT_PARALLEL_CONCURRENCY;
    const effectiveRequestedLang = params.language ?? appSettings.defaultLanguage;
    const effectiveSpeakerHint =
      params.expectedSpeakerCount ?? appSettings.defaultExpectedSpeakerCount;
    let languageDecision = resolveStreamingAnalysisLanguage({
      requestedLanguage: effectiveRequestedLang,
      liveTranscriptHint: params.liveTranscriptHint,
    });

    const arrayBufferToBase64 = (buf: ArrayBuffer): string => {
      const bytes = new Uint8Array(buf);
      let bin = '';
      const stride = 0x8000;
      for (let i = 0; i < bytes.length; i += stride) {
        bin += String.fromCharCode(...bytes.subarray(i, i + stride));
      }
      return btoa(bin);
    };

    setAudioDebugLog({
      sessionId: 'initializing...',
      fileName: params.fileName,
      mimeType: params.mimeType,
      totalBytes: totalSize,
      totalChunksPlanned,
      parallelConcurrency: concurrency,
      stage: 'init',
      startedAt: new Date().toISOString(),
      detectedLanguage: languageDecision.detection,
      chunks: [],
      segments: [],
      groqRotation: groqRotation || undefined,
    });

    try {
      const formatMmSs = (sec: number) => {
        const m = String(Math.floor(sec / 60)).padStart(2, '0');
        const s = String(sec % 60).padStart(2, '0');
        return `${m}:${s}`;
      };

      const segmentsText: string[] = [];
      const segmentVerifications: DualAsrVerificationSummary[] = [];
      let warningMessage: string | undefined;
      let detectedAcoustic: VoiceAcousticAnalysis | undefined;
      let fallbackDirectAnalysis: Record<string, unknown> | undefined;
      let fallbackAsrVerification: DualAsrVerificationSummary | undefined;
      let fallbackTripleSummary: TripleAnalysisSummary | undefined;

      try {
        params.onProgress?.(
          `${params.fileName} 분석 세션 초기화 중 (${(
            totalSize /
            (1024 * 1024)
          ).toFixed(2)} MB)...`
        );

        const { res: initRes, data: initData } = await fetchApiJsonWithRetry<{
          error?: string;
          sessionId?: string;
          mimeType?: string;
        }>('/api/ai/audio-session/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: params.fileName,
            mimeType: params.mimeType,
            totalBytes: totalSize,
          }),
        });
        if (!initRes.ok || !initData.sessionId) {
          throw new Error(
            initData.error || '오디오 업로드 세션을 시작하지 못했습니다.'
          );
        }
        sessionId = initData.sessionId;
        setAudioDebugLog((prev) =>
          prev
            ? {
                ...prev,
                sessionId,
                mimeType: initData.mimeType || prev.mimeType,
                stage: 'chunking',
              }
            : prev
        );

        // Parallel indexed chunk upload with automatic JSON base64 fallback for mobile/proxy resilience
        const chunkSpecs: Array<{ index: number; start: number; end: number }> = [];
        for (let offset = 0, idx = 0; offset < totalSize; offset += SLICE_BYTES, idx += 1) {
          chunkSpecs.push({
            index: idx,
            start: offset,
            end: Math.min(totalSize, offset + SLICE_BYTES),
          });
        }
        let uploadedBytesTotal = 0;

        await runWithConcurrency(
          chunkSpecs,
          concurrency,
          async (spec) => {
            const slice = params.fileOrBlob.slice(spec.start, spec.end);
            const buf = await slice.arrayBuffer();
            const t0 = performance.now();
            let chunkHttpStatus = 0;
            try {
              let chunkRes: Response;
              let chunkData: { error?: string; receivedBytes?: number };

              try {
                const binaryAttempt = await fetchApiJsonWithRetry<{
                  error?: string;
                  receivedBytes?: number;
                }>(
                  '/api/ai/audio-session/chunk',
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/octet-stream',
                      'x-session-id': sessionId,
                      'x-chunk-index': String(spec.index),
                    },
                    body: buf,
                  },
                  { maxAttempts: 2, backoffMs: 250 }
                );
                chunkRes = binaryAttempt.res;
                chunkData = binaryAttempt.data;
              } catch (binErr) {
                if (!isHtmlProxyOrTransientError(binErr)) {
                  throw binErr;
                }
                const jsonAttempt = await fetchApiJsonWithRetry<{
                  error?: string;
                  receivedBytes?: number;
                }>(
                  '/api/ai/audio-session/chunk',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      sessionId,
                      chunkIndex: spec.index,
                      chunkBase64: arrayBufferToBase64(buf),
                    }),
                  },
                  { maxAttempts: 2, backoffMs: 300 }
                );
                chunkRes = jsonAttempt.res;
                chunkData = jsonAttempt.data;
              }

              chunkHttpStatus = chunkRes.status;
              const durationMs = Math.round(performance.now() - t0);
              if (!chunkRes.ok) {
                const errMsg =
                  chunkData.error ||
                  `음성 파일 전송(${spec.index + 1}조각)에 실패했습니다.`;
                setAudioDebugLog((prev) =>
                  prev
                    ? {
                        ...prev,
                        chunks: [
                          ...prev.chunks,
                          {
                            index: spec.index,
                            bytes: buf.byteLength,
                            receivedBytesAfter: uploadedBytesTotal,
                            httpStatus: chunkHttpStatus,
                            durationMs,
                            ok: false,
                            error: errMsg,
                          },
                        ].sort((a, b) => a.index - b.index),
                      }
                    : prev
                );
                throw new Error(errMsg);
              }

              uploadedBytesTotal += buf.byteLength;
              const nextReceived = chunkData.receivedBytes ?? uploadedBytesTotal;
              setAudioDebugLog((prev) =>
                prev
                  ? {
                      ...prev,
                      chunks: [
                        ...prev.chunks,
                        {
                          index: spec.index,
                          bytes: buf.byteLength,
                          receivedBytesAfter: nextReceived,
                          httpStatus: chunkHttpStatus,
                          durationMs,
                          ok: true,
                        },
                      ].sort((a, b) => a.index - b.index),
                    }
                  : prev
              );

              const pct = Math.min(
                100,
                Math.round((uploadedBytesTotal / Math.max(1, totalSize)) * 100)
              );
              params.onProgress?.(
                `${params.fileName} ${concurrency}병렬 서버 전송 중 (${pct}% · ${(
                  uploadedBytesTotal / 1024
                ).toFixed(0)}/${(totalSize / 1024).toFixed(0)} KB)`
              );
            } catch (chunkErr) {
              const durationMs = Math.round(performance.now() - t0);
              const errMsg =
                chunkErr instanceof Error
                  ? chunkErr.message
                  : `음성 파일 전송(${spec.index + 1}조각) 실패`;
              setAudioDebugLog((prev) => {
                if (!prev) return prev;
                const alreadyLogged = prev.chunks.some(
                  (c) => c.index === spec.index
                );
                return alreadyLogged
                  ? prev
                  : {
                      ...prev,
                      chunks: [
                        ...prev.chunks,
                        {
                          index: spec.index,
                          bytes: buf.byteLength,
                          receivedBytesAfter: uploadedBytesTotal,
                          httpStatus: chunkHttpStatus,
                          durationMs,
                          ok: false,
                          error: errMsg,
                        },
                      ].sort((a, b) => a.index - b.index),
                    };
              });
              throw chunkErr;
            }
          }
        );

        setAudioDebugLog((prev) => (prev ? { ...prev, stage: 'preparing' } : prev));
        params.onProgress?.(
          `${params.fileName} FFmpeg 음성 최적화 · 주파수(F0) 성문 화자 수 정밀 분석 중...`
        );
        const { res: prepRes, data: prepData } = await fetchApiJsonWithRetry<{
          error?: string;
          durationSeconds?: number;
          speechCutMode?: 'silence-aligned' | 'fixed-interval' | 'single-segment';
          silentSkippedCount?: number;
          filterChainUsed?: string;
          outputSpec?: string;
          groqRotation?: GroqRotationSnapshot;
          acousticAnalysis?: VoiceAcousticAnalysis;
          inputStreamInfo?: {
            codecName?: string;
            sampleRate?: number;
            channels?: number;
            formatName?: string;
          };
          segments?: Array<{
            index: number;
            offsetSeconds: number;
            durationSeconds: number;
            byteLength: number;
            isSilent?: boolean;
            meanVolumeDb?: number;
            maxVolumeDb?: number;
          }>;
        }>('/api/ai/audio-session/prepare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            expectedSpeakerCount: effectiveSpeakerHint,
            speedMode: appSettings.speedMode,
            segmentSeconds: appSettings.audioChunkSeconds,
            enableAcousticDiarization: appSettings.enableAcousticDiarization,
            skipSilentSegments: appSettings.skipSilentSegments,
          }),
        });
        if (!prepRes.ok || !Array.isArray(prepData.segments) || prepData.segments.length === 0) {
          throw new Error(
            prepData.error || '오디오 파일 분할 처리에 실패했습니다.'
          );
        }

        if (prepData.groqRotation) {
          setGroqRotation(prepData.groqRotation);
        }
        detectedAcoustic = prepData.acousticAnalysis;
        if (detectedAcoustic) {
          setActiveMemo((prev) => ({
            ...prev,
            acousticAnalysis: detectedAcoustic,
          }));
        }

        const segList = prepData.segments;

        // Auto-detect meeting language from the first few seconds when enabled and beneficial (skip in fast mode, single-segment, or offline)
        const requestedLangNorm = normalizeDetectedLanguageCode(effectiveRequestedLang);
        const shouldProbeLanguage =
          requestedLangNorm === 'auto' &&
          appSettings.autoDetectLanguage &&
          appSettings.speedMode !== 'fast' &&
          segList.length > 1 &&
          aiHealth?.aiConfigured !== false;
        if (shouldProbeLanguage) {
          params.onProgress?.(
            `${params.fileName} 앞부분 음성(최대 10초)에서 회의 언어 자동 감지 중...`
          );
          try {
            const { res: detectRes, data: detectData } = await fetchApiJsonWithRetry<{
              language?: string;
              rawLanguage?: string;
              source?: 'audio-probe' | 'fallback';
              probeSeconds?: number;
              sampleText?: string;
              groqRotation?: GroqRotationSnapshot;
            }>(
              '/api/ai/audio-session/detect-language',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  sessionId,
                  probeSeconds: 10,
                }),
              },
              { maxAttempts: 2, backoffMs: 300 }
            );
            if (detectData.groqRotation) {
              setGroqRotation(detectData.groqRotation);
            }
            if (detectRes.ok) {
              languageDecision = resolveStreamingAnalysisLanguage({
                requestedLanguage: effectiveRequestedLang,
                probeLanguage: detectData.language,
                probeRawLanguage: detectData.rawLanguage,
                probeSource: detectData.source,
                probeSeconds: detectData.probeSeconds || 10,
                sampleText: detectData.sampleText,
                liveTranscriptHint: params.liveTranscriptHint,
              });
            }
          } catch {
            languageDecision = resolveStreamingAnalysisLanguage({
              requestedLanguage: effectiveRequestedLang,
              liveTranscriptHint: params.liveTranscriptHint,
            });
          }
        }

        const detectedLangDisplay = formatDetectedLanguageLabel(
          languageDecision.detection.code,
          languageDecision.detection.rawLabel
        );
        if (languageDecision.effectiveLanguage !== 'auto') {
          params.onProgress?.(
            `${params.fileName} 감지 언어: ${detectedLangDisplay} — 전사·분석 파라미터 적용`
          );
        }

        setOneStopStage('transcription');
        setAudioDebugLog((prev) =>
          prev
            ? {
                ...prev,
                stage: 'transcribing',
                detectedLanguage: languageDecision.detection,
                acoustic: detectedAcoustic,
                groqRotation: prepData.groqRotation || prev.groqRotation,
                ffmpeg: {
                  durationSeconds: prepData.durationSeconds || 0,
                  speechCutMode: prepData.speechCutMode || 'single-segment',
                  silentSkippedCount: prepData.silentSkippedCount || 0,
                  filterChain: prepData.filterChainUsed,
                  inputCodec: prepData.inputStreamInfo?.codecName,
                  inputSampleRate: prepData.inputStreamInfo?.sampleRate,
                  inputChannels: prepData.inputStreamInfo?.channels,
                  inputFormat: prepData.inputStreamInfo?.formatName,
                  outputSpec: prepData.outputSpec || '16kHz Mono MP3 (64kbps)',
                },
                segments: segList.map((s) => ({
                  index: s.index,
                  offsetSeconds: s.offsetSeconds,
                  durationSeconds: s.durationSeconds,
                  byteLength: s.byteLength,
                  meanVolumeDb: s.meanVolumeDb,
                  maxVolumeDb: s.maxVolumeDb,
                  isSilent: Boolean(s.isSilent),
                  status: s.isSilent ? 'skipped' : 'pending',
                })),
              }
            : prev
        );

        let previousContext = '';

        // Transcribe segments in parallel wave batches with configurable concurrency + retry
        for (
          let batchStart = 0;
          batchStart < segList.length;
          batchStart += concurrency
        ) {
          const batch = segList.slice(
            batchStart,
            batchStart + concurrency
          );
          const batchIndices = new Set(batch.map((b) => b.index));
          const firstSeg = batch[0];
          const lastSeg = batch[batch.length - 1];
          const rangeEnd = lastSeg.offsetSeconds + lastSeg.durationSeconds;
          const spkHint =
            detectedAcoustic && detectedAcoustic.estimatedSpeakerCount > 0
              ? ` · 주파수 감지 화자 ${detectedAcoustic.estimatedSpeakerCount}명`
              : '';

          params.onProgress?.(
            `${params.fileName} ${concurrency}병렬 음성 전사 중 (${batchStart + 1}~${Math.min(
              batchStart + batch.length,
              segList.length
            )}/${segList.length} 구간 · ${formatMmSs(
              firstSeg.offsetSeconds
            )}~${formatMmSs(rangeEnd)}${spkHint})`
          );

          setAudioDebugLog((prev) =>
            prev
              ? {
                  ...prev,
                  segments: prev.segments.map((item) =>
                    batchIndices.has(item.index)
                      ? {
                          ...item,
                          status: item.isSilent ? 'skipped' : 'transcribing',
                        }
                      : item
                  ),
                }
              : prev
          );

          const batchContextSnapshot = previousContext;
          const activeBatchLanguage = languageDecision.effectiveLanguage;
          const batchResults = await Promise.all(
            batch.map(async (seg) => {
              const segT0 = performance.now();
              try {
                const { res: trRes, data: trData, retryCount } =
                  await fetchApiJsonWithRetry<{
                    error?: string;
                    transcriptText?: string;
                    detectedLanguage?: MeetingLanguageCode;
                    rawDetectedLanguage?: string;
                    skippedSilent?: boolean;
                    filteredHallucinationCount?: number;
                    engineUsed?: string;
                    groqSlotIndex?: number;
                    asrVerification?: DualAsrVerificationSummary;
                    requiresApiKeyForVerbatim?: boolean;
                    groqRotation?: GroqRotationSnapshot;
                  }>(
                    '/api/ai/audio-session/transcribe-segment',
                    {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        sessionId,
                        segmentIndex: seg.index,
                        previousContext: batchContextSnapshot,
                        language: activeBatchLanguage,
                        speedMode: appSettings.speedMode,
                        dualVerify: appSettings.enableDualAsr,
                        allowOfflineFallback: appSettings.acousticOfflineFallback,
                        liveTranscriptHint: params.liveTranscriptHint,
                      }),
                    },
                    {
                      maxAttempts: 3,
                      backoffMs: 400,
                      onRetry: (attempt) => {
                        params.onProgress?.(
                          `${params.fileName} 구간 #${seg.index + 1} 응답 재시도 중 (${attempt}/2)...`
                        );
                      },
                    }
                  );
                const segDurMs = Math.round(performance.now() - segT0);
                if (trData.groqRotation) {
                  setGroqRotation(trData.groqRotation);
                }
                if (!trRes.ok) {
                  throw new Error(
                    trData.error ||
                      `음성 구간(${seg.index + 1}/${segList.length}) 전사에 실패했습니다.`
                  );
                }
                if (trData.requiresApiKeyForVerbatim) {
                  warningMessage =
                    warningMessage ||
                    '서버 AI 키(GROQ_API_KEY_1~5 또는 GEMINI_API_KEY)가 미등록 상태여서 FFmpeg 음향 정규화 및 주파수(F0) 성문 화자분석을 기반으로 회의록을 생성했습니다.';
                }
                return { seg, trData, segDurMs, retryCount };
              } catch (segErr) {
                const segDurMs = Math.round(performance.now() - segT0);
                const segErrMsg =
                  segErr instanceof Error
                    ? segErr.message
                    : `음성 구간(${seg.index + 1}/${segList.length}) 전사 실패`;
                setAudioDebugLog((prev) =>
                  prev
                    ? {
                        ...prev,
                        segments: prev.segments.map((item) =>
                          item.index === seg.index
                            ? {
                                ...item,
                                status: 'error',
                                durationMs: segDurMs,
                                error: segErrMsg,
                              }
                            : item
                        ),
                      }
                    : prev
                );
                throw segErr;
              }
            })
          );

          for (const { seg, trData, segDurMs, retryCount } of batchResults) {
            const rawPiece = trData.transcriptText?.trim() || '';
            const piece =
              rawPiece && previousContext
                ? deduplicateSegmentBoundaryLines(previousContext, rawPiece)
                : rawPiece;

            if (trData.asrVerification) {
              segmentVerifications.push(trData.asrVerification);
            }

            if (
              languageDecision.effectiveLanguage === 'auto' &&
              trData.detectedLanguage &&
              normalizeDetectedLanguageCode(trData.detectedLanguage) !== 'auto'
            ) {
              languageDecision = resolveStreamingAnalysisLanguage({
                requestedLanguage: params.language,
                probeLanguage: trData.detectedLanguage,
                probeRawLanguage:
                  trData.rawDetectedLanguage || trData.detectedLanguage,
                probeSource: 'whisper-segment',
                sampleText: piece.slice(0, 120),
                liveTranscriptHint: params.liveTranscriptHint,
              });
            }

            const rollingAsrSummary =
              aggregateSessionDualAsrVerification(segmentVerifications);

            setAudioDebugLog((prev) =>
              prev
                ? {
                    ...prev,
                    detectedLanguage: languageDecision.detection,
                    groqRotation: trData.groqRotation || prev.groqRotation,
                    asrVerification: rollingAsrSummary || prev.asrVerification,
                    segments: prev.segments.map((item) =>
                      item.index === seg.index
                        ? {
                            ...item,
                            status: trData.skippedSilent ? 'skipped' : 'done',
                            skippedSilent: Boolean(trData.skippedSilent),
                            filteredHallucinationCount:
                              trData.filteredHallucinationCount || 0,
                            retryCount,
                            engineUsed: trData.engineUsed,
                            groqSlotIndex: trData.groqSlotIndex,
                            asrVerification: trData.asrVerification,
                            transcriptChars: piece.length,
                            durationMs: segDurMs,
                          }
                        : item
                    ),
                  }
                : prev
            );

            if (piece) {
              segmentsText.push(piece);
              const liveMerged = segmentsText.join('\n');
              previousContext = liveMerged.slice(-450);
              setActiveMemo((prev) => ({
                ...prev,
                rawInputText: liveMerged,
                ...(rollingAsrSummary ? { asrVerification: rollingAsrSummary } : {}),
              }));
            }
          }
        }
      } catch (streamErr) {
        // Automatic single-shot fallback if streaming segment endpoint hit an HTML proxy error on <= 15MB media
        let recoveredViaSingleShot = false;
        const streamErrMsg =
          streamErr instanceof Error ? streamErr.message : '음성 구간 전사 오류';
        if (
          (isHtmlProxyOrTransientError(streamErr) ||
            (appSettings.acousticOfflineFallback && isMissingApiKeyMessage(streamErrMsg))) &&
          totalSize <= 15 * 1024 * 1024
        ) {
          try {
            params.onProgress?.(
              `${params.fileName} 단일 음성 분석 경로로 자동 재시도 중...`
            );
            const buf = await params.fileOrBlob.arrayBuffer();
            const audioBase64 = arrayBufferToBase64(buf);
            const { res: fbRes, data: fbData } = await fetchApiJsonWithRetry<{
              error?: string;
              transcriptText?: string;
              analysis?: Record<string, unknown>;
              asrVerification?: DualAsrVerificationSummary;
              tripleAnalysisSummary?: TripleAnalysisSummary;
              acousticAnalysis?: VoiceAcousticAnalysis;
              detectedLanguage?: MeetingLanguageCode;
              warning?: string;
            }>(
              '/api/ai/transcribe-analyze',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  audioBase64,
                  mimeType: params.mimeType,
                  fileName: params.fileName,
                  liveTranscriptHint: params.liveTranscriptHint,
                  expectedSpeakerCount: effectiveSpeakerHint,
                  language: languageDecision.effectiveLanguage,
                  topicHint: activeMemo.topic,
                  location: activeMemo.location,
                  author: activeMemo.author,
                  department: activeMemo.department,
                  speedMode: appSettings.speedMode,
                  dualVerify: appSettings.enableDualAsr,
                  tripleVerify: appSettings.enableTripleAnalysis,
                  enableAcousticDiarization: appSettings.enableAcousticDiarization,
                  allowOfflineFallback: appSettings.acousticOfflineFallback,
                }),
              },
              { maxAttempts: 2, backoffMs: 400 }
            );
            if (fbRes.ok && fbData.analysis && fbData.transcriptText) {
              segmentsText.push(fbData.transcriptText);
              fallbackDirectAnalysis = fbData.analysis;
              fallbackAsrVerification = fbData.asrVerification;
              fallbackTripleSummary = fbData.tripleAnalysisSummary;
              detectedAcoustic = fbData.acousticAnalysis || detectedAcoustic;
              warningMessage = fbData.warning;
              if (
                languageDecision.effectiveLanguage === 'auto' &&
                fbData.detectedLanguage &&
                normalizeDetectedLanguageCode(fbData.detectedLanguage) !== 'auto'
              ) {
                languageDecision = resolveStreamingAnalysisLanguage({
                  requestedLanguage: effectiveRequestedLang,
                  probeLanguage: fbData.detectedLanguage,
                  probeSource: 'whisper-segment',
                });
              }
              recoveredViaSingleShot = true;
            }
          } catch {
            // Proceed to liveTranscriptHint / acoustic fallback / error path below
          }
        }

        if (!recoveredViaSingleShot) {
          if (params.liveTranscriptHint?.trim()) {
            segmentsText.push(params.liveTranscriptHint.trim());
            warningMessage = `서버 전사 대신 실시간 음성인식 텍스트로 분석했습니다 (${streamErrMsg})`;
          } else if (
            appSettings.acousticOfflineFallback &&
            (isMissingApiKeyMessage(streamErrMsg) ||
              isHtmlProxyOrTransientError(streamErr) ||
              Boolean(detectedAcoustic))
          ) {
            const acousticFallbackText = buildAcousticFallbackTranscriptFromAnalysis({
              acousticAnalysis: detectedAcoustic,
              liveTranscriptHint: params.liveTranscriptHint,
              durationSeconds: detectedAcoustic?.totalDurationSeconds,
              fileName: params.fileName,
            });
            segmentsText.push(acousticFallbackText);
            warningMessage = isMissingApiKeyMessage(streamErrMsg)
              ? '서버 AI 키(GROQ_API_KEY_1~5 또는 GEMINI_API_KEY)가 미등록 상태여서 FFmpeg 음향 정규화 및 주파수(F0) 성문 화자분석을 기반으로 회의록을 생성했습니다.'
              : `네트워크·프록시 응답 지연(${streamErrMsg})으로 측정된 음향(F0) 성문 화자분석 결과를 기반으로 회의록을 생성했습니다.`;
          } else {
            throw streamErr;
          }
        }
      } finally {
        if (sessionId) {
          void fetch('/api/ai/audio-session/cleanup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          }).catch(() => undefined);
        }
      }

      let mergedTranscript = segmentsText.join('\n').trim();
      if (!mergedTranscript && params.liveTranscriptHint?.trim()) {
        mergedTranscript = params.liveTranscriptHint.trim();
        warningMessage =
          '오디오 트랙에서 발화가 적어 실시간 브라우저 음성인식 텍스트를 바탕으로 분석했습니다.';
      }

      if (!mergedTranscript) {
        throw new Error(
          '음성에서 인식된 발화 내용이 없습니다. 녹음 파일에 음성이 포함되어 있는지 확인해 주세요.'
        );
      }

      setActiveMemo((prev) => ({
        ...prev,
        rawInputText: mergedTranscript,
      }));

      const aggregatedAsrVerification =
        fallbackAsrVerification ||
        aggregateSessionDualAsrVerification(segmentVerifications);

      if (fallbackDirectAnalysis) {
        setOneStopStage('analysis');
        const enrichedMemo = applyAiAnalysisResult(
          mergedTranscript,
          fallbackDirectAnalysis,
          detectedAcoustic,
          {
            asrVerification: aggregatedAsrVerification,
            tripleAnalysisSummary: fallbackTripleSummary,
          }
        );
        await executeOneStopSyncAfterAnalysis(enrichedMemo, warningMessage);
        setAudioDebugLog((prev) =>
          prev
            ? {
                ...prev,
                stage: 'completed',
                finishedAt: new Date().toISOString(),
                verbatimCoveragePercent: 100,
                asrVerification: aggregatedAsrVerification,
                tripleAnalysisSummary: fallbackTripleSummary,
              }
            : prev
        );
        return;
      }

      if (languageDecision.effectiveLanguage === 'auto') {
        const inferredFromTranscript = detectLanguageFromTextSample(mergedTranscript);
        if (inferredFromTranscript !== 'auto') {
          languageDecision = resolveStreamingAnalysisLanguage({
            requestedLanguage: params.language,
            probeLanguage: inferredFromTranscript,
            probeSource: 'transcript-hint',
          });
        }
      }

      setOneStopStage('analysis');
      setAudioDebugLog((prev) =>
        prev
          ? {
              ...prev,
              stage: 'analyzing',
              detectedLanguage: languageDecision.detection,
              asrVerification: aggregatedAsrVerification || prev.asrVerification,
            }
          : prev
      );
      params.onProgress?.(
        `전사 텍스트 2중화 검증 완료 (${formatDetectedLanguageLabel(
          languageDecision.detection.code,
          languageDecision.detection.rawLabel
        )}) → 3중화 AI 분석 · 보고서·MOM·To-Do 원스톱 생성 중...`
      );

      let finalAnalysisObj: Record<string, unknown> | undefined;
      let finalTranscriptText = mergedTranscript;
      let finalAcoustic = detectedAcoustic;
      let finalTripleSummary: TripleAnalysisSummary | undefined;

      try {
        const { res: analyzeRes, data: analyzeData } = await fetchApiJsonWithRetry<{
          error?: string;
          transcriptText?: string;
          analysis?: Record<string, unknown>;
          tripleAnalysisSummary?: TripleAnalysisSummary;
          acousticAnalysis?: VoiceAcousticAnalysis;
        }>('/api/ai/analyze-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rawText: mergedTranscript,
            topicHint: activeMemo.topic,
            location: activeMemo.location,
            author: activeMemo.author,
            department: activeMemo.department,
            acousticAnalysis: detectedAcoustic,
            language: languageDecision.effectiveLanguage,
            speedMode: appSettings.speedMode,
            tripleVerify: appSettings.enableTripleAnalysis,
            allowOfflineFallback: appSettings.acousticOfflineFallback,
          }),
        });
        if (!analyzeRes.ok || !analyzeData.analysis) {
          throw new Error(
            analyzeData.error || '전사문 AI 보고서·회의록 구조화 분석에 실패했습니다.'
          );
        }
        finalAnalysisObj = analyzeData.analysis;
        finalTranscriptText = analyzeData.transcriptText || mergedTranscript;
        finalAcoustic = analyzeData.acousticAnalysis || detectedAcoustic;
        finalTripleSummary =
          analyzeData.tripleAnalysisSummary ??
          (analyzeData.analysis.tripleAnalysisSummary as TripleAnalysisSummary | undefined);
      } catch (analyzeErr) {
        const msg = analyzeErr instanceof Error ? analyzeErr.message : '';
        if (isMissingApiKeyMessage(msg) || isHtmlProxyOrTransientError(analyzeErr)) {
          finalAnalysisObj = buildLocalFallbackAnalysisFromTranscript({
            transcriptText: mergedTranscript,
            knownDirectory: directory,
            acousticAnalysis: detectedAcoustic,
            topicHint: activeMemo.topic,
            author: activeMemo.author,
            language: languageDecision.effectiveLanguage,
          });
          finalTripleSummary = buildLocalTripleFallbackSummary(finalAnalysisObj);
          warningMessage =
            warningMessage ||
            '서버 AI 키(GROQ_API_KEY_1~5 또는 GEMINI_API_KEY)가 미등록 상태여서 수집된 실제 발화와 주파수 화자분석을 기반으로 회의록을 구조화했습니다.';
        } else {
          throw analyzeErr;
        }
      }

      const enrichedMemo = applyAiAnalysisResult(
        finalTranscriptText,
        finalAnalysisObj,
        finalAcoustic,
        {
          asrVerification: aggregatedAsrVerification,
          tripleAnalysisSummary: finalTripleSummary,
        }
      );
      const rawBodyLen = Math.max(1, mergedTranscript.replace(/\s+/g, '').length);
      const outBodyLen = enrichedMemo.transcript
        .map((t) => t.text)
        .join('')
        .replace(/\s+/g, '').length;
      const verbatimCoveragePercent = Math.min(
        100,
        Math.round((outBodyLen / rawBodyLen) * 100)
      );

      await executeOneStopSyncAfterAnalysis(enrichedMemo, warningMessage);
      setAudioDebugLog((prev) =>
        prev
          ? {
              ...prev,
              stage: 'completed',
              verbatimCoveragePercent,
              asrVerification: aggregatedAsrVerification || prev.asrVerification,
              tripleAnalysisSummary: finalTripleSummary,
              finishedAt: new Date().toISOString(),
            }
          : prev
      );
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : '음성 분석 중 오류가 발생했습니다.';
      setAudioDebugLog((prev) =>
        prev
          ? {
              ...prev,
              stage: 'error',
              error: errMsg,
              finishedAt: new Date().toISOString(),
            }
          : prev
      );
      setOneStopStage('error');
      setAnalysisError(errMsg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRegisterToGroupware = async () => {
    if (!activeMemo.topic.trim() || !activeMemo.author.trim()) {
      setActiveTab('studio');
      setAnalysisError('SGW 그룹웨어 등록을 위해 안건(회의 주제)과 작성자를 입력해 주세요.');
      return;
    }
    setIsRegistering(true);
    setAnalysisError(null);
    try {
      const payload: MeetingMemo = {
        ...activeMemo,
        groupwareStatus:
          activeMemo.groupwareStatus === '이메일 송부완료'
            ? '이메일 송부완료'
            : 'SGW 등록완료',
        registeredAt: new Date().toISOString(),
      };
      const res = await fetch('/api/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await safeParseJsonResponse<{
        error?: string;
        meeting: MeetingMemo;
        meetings: MeetingMemo[];
        schedules?: ProjectScheduleItem[];
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'SGW 그룹웨어 등록에 실패했습니다.');
      }
      setActiveMemo(data.meeting);
      setMeetings(data.meetings);
      if (Array.isArray(data.schedules)) {
        setSchedules(data.schedules);
      }
      showNotice(
        `문서번호 ${data.meeting.docNumber} 회의록이 SGW 그룹웨어에 등록되었습니다.`
      );
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : '그룹웨어 등록 중 오류가 발생했습니다.'
      );
    } finally {
      setIsRegistering(false);
    }
  };

  const handleEmailDispatchSuccess = async (payload: {
    to: string;
    cc: string;
    subject: string;
    body: string;
    dispatchType: EmailDispatchType;
    actionItemId?: string;
  }) => {
    const shouldPersistActiveMemo =
      hasSubstantiveMeetingContent(activeMemo) ||
      meetings.some((m) => m.id === activeMemo.id);

    const updatedActionItems = payload.actionItemId
      ? activeMemo.actionItems.map((item) =>
          item.id === payload.actionItemId
            ? {
                ...item,
                lastRemindedAt: new Date().toISOString(),
                remindCount: (item.remindCount || 0) + 1,
                status:
                  payload.dispatchType === '리마인드'
                    ? ('리마인드' as const)
                    : item.status || ('진행' as const),
              }
            : item
        )
      : activeMemo.actionItems;

    let currentId = '';
    let resolvedTopic = payload.subject;

    if (shouldPersistActiveMemo) {
      const memoToSave: MeetingMemo = {
        ...activeMemo,
        topic: activeMemo.topic.trim() || '회의록',
        author: activeMemo.author.trim() || '작성자',
        actionItems: updatedActionItems,
        groupwareStatus: 'SGW 등록완료',
      };
      resolvedTopic = memoToSave.topic;
      currentId = activeMemo.id;

      const ensureRes = await fetch('/api/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(memoToSave),
      });
      if (ensureRes.ok) {
        const savedData = await safeParseJsonResponse<{ meeting: MeetingMemo }>(
          ensureRes
        );
        currentId = savedData.meeting.id;
        setActiveMemo(savedData.meeting);
      }
    }

    const res = await fetch('/api/email/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meetingId: currentId,
        docNumber: shouldPersistActiveMemo ? activeMemo.docNumber : 'TODO-MAIL',
        topic: resolvedTopic,
        to: payload.to,
        cc: payload.cc,
        subject: payload.subject,
        body: payload.body,
        dispatchType: payload.dispatchType,
      }),
    });
    const data = await safeParseJsonResponse<{
      error?: string;
      emailLogs: EmailDispatchRecord[];
      meetings: MeetingMemo[];
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || '이메일 발송에 실패했습니다.');
    }
    setEmailLogs(data.emailLogs);
    setMeetings(data.meetings);
    if (shouldPersistActiveMemo) {
      setActiveMemo((prev) => ({
        ...prev,
        id: currentId,
        actionItems: updatedActionItems,
        groupwareStatus: '이메일 송부완료',
      }));
    }
  };

  const handleTriggerFollowUpEmail = (
    item: KeyActionItem,
    kind: '재반송·확인요청' | '리마인드'
  ) => {
    const draft = buildFollowUpReminderEmail(activeMemo, item, kind);
    setEmailPreset(draft);
    setEmailModalOpen(true);
  };

  const saveDirectoryContact = async (
    contact: {
      name: string;
      title: string;
      company: string;
      department?: string;
      phone?: string;
      email: string;
      isInternal: boolean;
      resolution?: DuplicateResolutionMode;
    },
    silent = false
  ): Promise<DirectoryContact | undefined> => {
    const res = await fetch('/api/directory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(contact),
    });
    const data = await safeParseJsonResponse<{
      error?: string;
      contact?: DirectoryContact;
      directory?: DirectoryContact[];
      keptExisting?: boolean;
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'bmail 주소록 저장 중 오류가 발생했습니다.');
    }
    if (Array.isArray(data.directory)) {
      setDirectory(data.directory);
      if (!silent) {
        if (data.keptExisting) {
          showNotice(
            `${contact.company} ${contact.name} 님의 기존 bmail 주소록 데이터를 유지했습니다.`
          );
        } else {
          showNotice(
            `${contact.company} ${contact.name} 님이 bmail 주소록에 등록되었습니다.`
          );
        }
      }
      return data.contact;
    }
    return undefined;
  };

  const handleSaveToDirectory = async (contact: {
    name: string;
    title: string;
    company: string;
    department?: string;
    phone?: string;
    email: string;
    isInternal: boolean;
  }): Promise<void> => {
    await saveDirectoryContact(contact);
  };

  const handleRegisterScannedCard = async (
    card: ScannedCardPayload,
    options: {
      addToMom: boolean;
      resolution?: DuplicateResolutionMode;
      existingContact?: DirectoryContact | null;
      openEmailAfter?: boolean;
    }
  ) => {
    const resolution = options.resolution || 'overwrite_new';
    const savedContact = await saveDirectoryContact({
      name: card.name,
      title: card.title,
      company: card.company,
      department: card.department,
      phone: card.phone,
      email: card.email,
      isInternal: card.isInternal,
      resolution,
    });

    const resolvedForMom =
      options.existingContact && resolution === 'keep_existing'
        ? resolveDuplicateDirectoryContact(
            options.existingContact,
            card,
            'keep_existing'
          )
        : savedContact || card;

    if (options.addToMom) {
      setActiveMemo((prev) =>
        registerContactToMomAndRecipients(prev, resolvedForMom)
      );
      showNotice(
        resolution === 'keep_existing' && options.existingContact
          ? `기존 bmail 주소록 데이터(${resolvedForMom.company} ${resolvedForMom.name})를 유지하고 현재 MOM 참석자·수신인에 등록했습니다.`
          : `${resolvedForMom.company} ${resolvedForMom.name} 님 정보로 bmail 주소록을 ${
              options.existingContact ? '덮어쓰고' : '저장하고'
            } 현재 MOM 참석자·수신인에 등록했습니다.`
      );
    }

    if (options.openEmailAfter && resolvedForMom.email?.trim()) {
      const hasMemo = hasSubstantiveMeetingContent(activeMemo);
      const projectLabel = activeMemo.projectName?.trim() || 'Sedms';
      const senderName = activeMemo.author?.trim() || '담당자';
      const senderDept = activeMemo.department?.trim() || 'SGW 스마트 그룹웨어';
      const draft: FollowUpEmailDraft = {
        to: resolvedForMom.email.trim(),
        cc: '',
        subject:
          hasMemo && activeMemo.topic.trim()
            ? `[SGW 회의록·업무 공유] ${activeMemo.topic.trim()} (${activeMemo.docNumber})`
            : `[SGW 업무 연락] ${resolvedForMom.company} ${resolvedForMom.name} 님 (${projectLabel})`,
        body: `수신: ${resolvedForMom.company} ${resolvedForMom.name}${
          resolvedForMom.title ? ` ${resolvedForMom.title}` : ''
        } 님\n\n안녕하세요, ${senderName} (${senderDept})입니다.\nbmail 주소록 등록과 함께 [${projectLabel}] 프로젝트 관련 업무 및 회의 내용을 바로 공유드립니다.\n\n${
          hasMemo && activeMemo.executiveSummary.trim()
            ? `[회의 핵심 요약]\n${activeMemo.executiveSummary.trim()}\n\n`
            : ''
        }확인 후 회신 부탁드립니다.\n감사합니다.\n\n${senderName} 드림`,
        dispatchType: '초기송부',
      };
      setEmailPreset(draft);
      setEmailModalOpen(true);
      showNotice(
        `${resolvedForMom.company} ${resolvedForMom.name} 님을 bmail 주소록에 등록하고 이메일 발송 창을 열었습니다.`
      );
    }
  };

  const handleRegisterScannedCardsBatch = async (
    items: Array<{
      card: ScannedCardPayload;
      resolution: DuplicateResolutionMode;
      existingContact?: DirectoryContact | null;
    }>,
    options: {
      addToMom: boolean;
      openEmailAfter: boolean;
    }
  ) => {
    const resolvedList: ScannedCardPayload[] = [];
    for (const entry of items) {
      const savedContact = await saveDirectoryContact(
        {
          name: entry.card.name,
          title: entry.card.title,
          company: entry.card.company,
          department: entry.card.department,
          phone: entry.card.phone,
          email: entry.card.email,
          isInternal: entry.card.isInternal,
          resolution: entry.resolution,
        },
        true
      );

      const resolved =
        entry.existingContact && entry.resolution === 'keep_existing'
          ? resolveDuplicateDirectoryContact(
              entry.existingContact,
              entry.card,
              'keep_existing'
            )
          : savedContact || entry.card;

      resolvedList.push({
        name: resolved.name,
        title: resolved.title || '',
        company: resolved.company,
        department: resolved.department || '',
        email: resolved.email || '',
        phone: resolved.phone || '',
        isInternal: Boolean(resolved.isInternal),
      });
    }

    let nextMemoSnapshot = activeMemo;
    if (options.addToMom && resolvedList.length > 0) {
      let updated = activeMemo;
      for (const c of resolvedList) {
        updated = registerContactToMomAndRecipients(updated, c);
      }
      nextMemoSnapshot = updated;
      setActiveMemo((prev) => {
        let nextPrev = prev;
        for (const c of resolvedList) {
          nextPrev = registerContactToMomAndRecipients(nextPrev, c);
        }
        return nextPrev;
      });
    }

    showNotice(
      options.addToMom
        ? `명함 ${resolvedList.length}명이 bmail 주소록과 현재 MOM 참석자·수신인에 일괄 등록되었습니다.`
        : `명함 ${resolvedList.length}명이 bmail 주소록에 일괄 등록되었습니다.`
    );

    if (options.openEmailAfter) {
      const draft = buildBatchCardsEmailDraft({
        cards: resolvedList,
        memo: nextMemoSnapshot,
      });
      if (draft.to) {
        setEmailPreset(draft);
        setEmailModalOpen(true);
      }
    }
  };

  const handleDeleteDirectoryContact = async (id: string) => {
    const res = await fetch(`/api/directory/${id}`, { method: 'DELETE' });
    const data = await safeParseJsonResponse<{ directory?: DirectoryContact[] }>(
      res
    );
    if (res.ok && Array.isArray(data.directory)) {
      setDirectory(data.directory);
    }
  };

  const handleDeleteMeeting = async (meetingId: string) => {
    const res = await fetch(`/api/meetings/${meetingId}`, { method: 'DELETE' });
    const data = await safeParseJsonResponse<{ meetings?: MeetingMemo[] }>(res);
    if (res.ok && Array.isArray(data.meetings)) {
      setMeetings(data.meetings);
      if (activeMemo.id === meetingId) {
        setActiveMemo(
          data.meetings.length > 0 ? data.meetings[0] : createBlankMeeting(1)
        );
      }
      showNotice('선택한 회의록이 삭제되었습니다.');
    }
  };

  const applyDefaultMemoMetadata = (draft: MeetingMemo): MeetingMemo => ({
    ...draft,
    organizationName:
      draft.organizationName?.trim() ||
      appSettings.defaultOrganizationName ||
      'SEASTAR',
    department:
      draft.department?.trim() || appSettings.defaultDepartment || '',
    author: draft.author?.trim() || appSettings.defaultAuthor || '',
    hostCompany:
      draft.hostCompany?.trim() || appSettings.defaultHostCompany || undefined,
  });

  const handleStartNewMeeting = () => {
    const next = applyDefaultMemoMetadata(createBlankMeeting(meetings.length + 1));
    setActiveMemo(next);
    setLastOneStopSync(null);
    setAudioDebugLog(null);
    setOneStopStage('idle');
    setOneStopMode('idle');
    setAnalysisError(null);
    setActiveTab('studio');
    setMobileNavOpen(false);
    showNotice('오늘 날짜가 자동 설정된 새 회의록 초안이 준비되었습니다.');
  };

  const handleStartNewMeetingOnDate = (dateIso: string, projectName = 'Sedms') => {
    const next = applyDefaultMemoMetadata(createBlankMeeting(meetings.length + 1));
    const formatted = formatMeetingDateFromIso(dateIso);
    setActiveMemo({
      ...next,
      createdDate: formatted.createdDate,
      meetingDateTime: formatted.meetingDateTime,
      projectName,
    });
    setActiveTab('studio');
    setMobileNavOpen(false);
    showNotice(`${dateIso} 일정으로 새 회의록 초안을 준비했습니다.`);
  };

  const handleStartMeetingFromSchedule = (schedule: ProjectScheduleItem) => {
    const next = applyDefaultMemoMetadata(createBlankMeeting(meetings.length + 1));
    const formatted = formatMeetingDateFromIso(
      schedule.date,
      schedule.timeLabel || '10:00 ~ 11:00'
    );
    const attendees = buildAttendeesFromSchedule(schedule, directory);
    setActiveMemo({
      ...next,
      createdDate: formatted.createdDate,
      meetingDateTime: formatted.meetingDateTime,
      topic: schedule.title,
      projectName: schedule.projectName,
      linkedScheduleId: schedule.id,
      attendees,
      targetEmailDefault: attendees.find((a) => a.email)?.email || '',
    });
    setActiveTab('studio');
    setMobileNavOpen(false);
    showNotice(
      `[${schedule.projectName}] '${schedule.title}' 스케줄의 일자·참석자로 회의록 초안을 생성했습니다.`
    );
  };

  const handleCreateSchedule = async (payload: {
    projectName: string;
    title: string;
    phase: string;
    date: string;
    timeLabel?: string;
    attendees: string[];
    ownerCompany?: string;
    status: ProjectScheduleStatus;
    notes?: string;
    linkedMeetingId?: string;
  }) => {
    const res = await fetch('/api/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await safeParseJsonResponse<{
      error?: string;
      schedules?: ProjectScheduleItem[];
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || '스케줄 등록에 실패했습니다.');
    }
    if (Array.isArray(data.schedules)) {
      setSchedules(data.schedules);
    }
    showNotice(`[${payload.projectName}] '${payload.title}' 스케줄이 등록되었습니다.`);
  };

  const handleUpdateSchedule = async (
    id: string,
    patch: Partial<ProjectScheduleItem>
  ) => {
    const previous = schedules;
    setSchedules((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...patch } : s))
    );
    try {
      const res = await fetch(`/api/schedules/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await safeParseJsonResponse<{
        schedules?: ProjectScheduleItem[];
      }>(res);
      if (res.ok && Array.isArray(data.schedules)) {
        setSchedules(data.schedules);
      } else {
        setSchedules(previous);
      }
    } catch {
      setSchedules(previous);
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    const res = await fetch(`/api/schedules/${id}`, { method: 'DELETE' });
    const data = await safeParseJsonResponse<{
      schedules?: ProjectScheduleItem[];
    }>(res);
    if (res.ok && Array.isArray(data.schedules)) {
      setSchedules(data.schedules);
      showNotice('선택한 프로젝트 스케줄이 삭제되었습니다.');
    }
  };

  const handleCreateTodo = async (payload: {
    company: string;
    projectName: string;
    task: string;
    assignee: string;
    dueDate: string;
    priority: '긴급' | '높음' | '보통';
    linkedScheduleId?: string;
    linkedMeetingId?: string;
  }) => {
    const res = await fetch('/api/todos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await safeParseJsonResponse<{
      error?: string;
      todos?: CompanyTodoItem[];
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || '회사별 To-Do 등록에 실패했습니다.');
    }
    if (Array.isArray(data.todos)) {
      setTodos(data.todos);
    }
    showNotice(`[${payload.company}] To-Do가 등록되었습니다.`);
  };

  const handleUpdateTodo = async (
    id: string,
    patch: Partial<CompanyTodoItem>
  ) => {
    const previous = todos;
    setTodos((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
    try {
      const res = await fetch(`/api/todos/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await safeParseJsonResponse<{ todos?: CompanyTodoItem[] }>(
        res
      );
      if (res.ok && Array.isArray(data.todos)) {
        setTodos(data.todos);
      } else {
        setTodos(previous);
      }
    } catch {
      setTodos(previous);
    }
  };

  const handleDeleteTodo = async (id: string) => {
    const res = await fetch(`/api/todos/${id}`, { method: 'DELETE' });
    const data = await safeParseJsonResponse<{ todos?: CompanyTodoItem[] }>(res);
    if (res.ok && Array.isArray(data.todos)) {
      setTodos(data.todos);
      showNotice('선택한 To-Do 항목이 삭제되었습니다.');
    }
  };

  const handleSyncActionItemsToTodos = async () => {
    if (activeMemo.actionItems.length === 0) {
      showNotice('등록할 날짜별 실행 과제가 없습니다.');
      return;
    }

    const existingKeys = new Set(
      todos.map(
        (t) =>
          `${t.company.trim().toLowerCase()}|${t.task.trim().toLowerCase()}|${t.dueDate.trim()}`
      )
    );

    const todayIso = toIsoDateString(new Date());
    const pendingItems = activeMemo.actionItems.filter((item) => {
      const company = (item.company || '미지정').trim();
      const task = item.task.trim();
      const dueDate = (item.dueDate || todayIso).trim();
      if (!task) return false;
      const key = `${company.toLowerCase()}|${task.toLowerCase()}|${dueDate}`;
      return !existingKeys.has(key);
    });

    if (pendingItems.length === 0) {
      showNotice('모든 실행 과제가 이미 회사별 To-Do 보드에 등록되어 있습니다.');
      return;
    }

    let latestTodos = todos;
    let createdCount = 0;
    const syncResults = await runWithConcurrency(
      pendingItems,
      DEFAULT_PARALLEL_CONCURRENCY,
      async (item) => {
        const res = await fetch('/api/todos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            company: (item.company || '미지정').trim(),
            projectName: activeMemo.projectName?.trim() || 'Sedms',
            task: item.task.trim(),
            assignee: (item.assignee || '담당자').trim(),
            dueDate: (item.dueDate || todayIso).trim(),
            priority: item.priority || '높음',
            completed: item.status === '완료',
            linkedMeetingId: activeMemo.id,
            linkedScheduleId: activeMemo.linkedScheduleId,
          }),
        });
        const data = await safeParseJsonResponse<{
          error?: string;
          todos?: CompanyTodoItem[];
        }>(res);
        return { ok: res.ok, todos: data.todos };
      }
    );
    for (const r of syncResults) {
      if (r.ok && Array.isArray(r.todos)) {
        latestTodos = r.todos;
        createdCount += 1;
      }
    }

    setTodos(latestTodos);
    showNotice(
      `${createdCount}건의 실행 과제가 회사별 To-Do 관리 보드에 등록되었습니다.`
    );
  };

  const handleSyncMemoToSchedule = async () => {
    const projectName = activeMemo.projectName?.trim() || 'Sedms';
    const title = activeMemo.topic.trim() || `${projectName} 회의 일정`;
    const isoDate = getMeetingDateIso(activeMemo) || toIsoDateString(new Date());
    const timeLabel = extractMeetingTimeLabel(activeMemo.meetingDateTime) || undefined;
    const attendeeLabels = activeMemo.attendees
      .map((a) => `${a.company} ${a.name}${a.title ? ` ${a.title}` : ''}`.trim())
      .filter(Boolean);
    const ownerCompany =
      activeMemo.attendees.find((a) => !a.isInternal)?.company ||
      activeMemo.attendees[0]?.company ||
      activeMemo.organizationName?.trim() ||
      undefined;

    const alreadyLinked = activeMemo.linkedScheduleId
      ? schedules.find((s) => s.id === activeMemo.linkedScheduleId)
      : undefined;

    if (alreadyLinked) {
      await handleUpdateSchedule(alreadyLinked.id, {
        projectName,
        title,
        date: isoDate,
        timeLabel,
        attendees: attendeeLabels,
        ownerCompany,
        linkedMeetingId: activeMemo.id,
      });
      showNotice(`[${projectName}] 연결된 프로젝트 스케줄이 최신 회의 정보로 업데이트되었습니다.`);
      return;
    }

    const res = await fetch('/api/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectName,
        title,
        phase: activeMemo.category || '협의',
        date: isoDate,
        timeLabel,
        attendees: attendeeLabels,
        ownerCompany,
        status: '진행중' as ProjectScheduleStatus,
        notes: activeMemo.executiveSummary?.slice(0, 160) || undefined,
        linkedMeetingId: activeMemo.id,
      }),
    });
    const data = await safeParseJsonResponse<{
      error?: string;
      schedule?: ProjectScheduleItem;
      schedules?: ProjectScheduleItem[];
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || '프로젝트 일정 등록에 실패했습니다.');
    }
    if (Array.isArray(data.schedules)) {
      setSchedules(data.schedules);
    }
    if (data.schedule?.id) {
      setActiveMemo((prev) => ({
        ...prev,
        projectName,
        linkedScheduleId: data.schedule!.id,
      }));
    }
    showNotice(`[${projectName}] '${title}' 회의가 캘린더·프로젝트 일정에 연결되었습니다.`);
  };

  const handleRunSgwHomogenizationSync = async () => {
    const todayIso = toIsoDateString(new Date());
    const audit = auditSgwWwdmsConsistency({
      activeMemo,
      meetings,
      schedules,
      todos,
      directory,
    });
    const allMeetings = mergeCalendarMeetings(meetings, activeMemo);

    let nextMeetings = meetings.slice();
    let nextSchedules = schedules.slice();
    let nextTodos = todos.slice();

    let syncedMeetingsCount = 0;
    let syncedSchedulesCount = 0;
    let createdTodosCount = 0;
    let updatedTodosCount = 0;

    // 1. Register draft meetings & ensure linked schedules exist across Sedms / WWDMS / SGW
    for (const m of allMeetings) {
      let workingMeeting: MeetingMemo = { ...m };
      let needsMeetingSave = workingMeeting.groupwareStatus === '임시저장';

      const alreadyLinkedSchedule =
        (workingMeeting.linkedScheduleId &&
          nextSchedules.some((s) => s.id === workingMeeting.linkedScheduleId)) ||
        nextSchedules.some((s) => s.linkedMeetingId === workingMeeting.id);

      if (!alreadyLinkedSchedule) {
        const projectName = workingMeeting.projectName?.trim() || 'Sedms';
        const title = workingMeeting.topic.trim() || `${projectName} 회의 일정`;
        const isoDate = getMeetingDateIso(workingMeeting) || todayIso;
        const timeLabel =
          extractMeetingTimeLabel(workingMeeting.meetingDateTime) || undefined;
        const attendeeLabels = workingMeeting.attendees
          .map((a) => `${a.company} ${a.name}${a.title ? ` ${a.title}` : ''}`.trim())
          .filter(Boolean);
        const ownerCompany =
          workingMeeting.attendees.find((a) => !a.isInternal)?.company ||
          workingMeeting.attendees[0]?.company ||
          workingMeeting.organizationName?.trim() ||
          undefined;

        const schRes = await fetch('/api/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectName,
            title,
            phase: workingMeeting.category || '협의',
            date: isoDate,
            timeLabel,
            attendees: attendeeLabels,
            ownerCompany,
            status: '진행중' as ProjectScheduleStatus,
            notes: workingMeeting.executiveSummary?.slice(0, 160) || undefined,
            linkedMeetingId: workingMeeting.id,
          }),
        });
        const schData = await safeParseJsonResponse<{
          schedule?: ProjectScheduleItem;
          schedules?: ProjectScheduleItem[];
        }>(schRes);
        if (schRes.ok && schData.schedule) {
          syncedSchedulesCount += 1;
          if (Array.isArray(schData.schedules)) {
            nextSchedules = schData.schedules;
          }
          workingMeeting = {
            ...workingMeeting,
            projectName,
            linkedScheduleId: schData.schedule.id,
          };
          needsMeetingSave = true;
        }
      }

      if (needsMeetingSave) {
        workingMeeting = {
          ...workingMeeting,
          topic: workingMeeting.topic.trim() || workingMeeting.docNumber,
          author: workingMeeting.author.trim() || '작성자',
          projectName: workingMeeting.projectName?.trim() || 'Sedms',
          groupwareStatus:
            workingMeeting.groupwareStatus === '임시저장'
              ? 'SGW 등록완료'
              : workingMeeting.groupwareStatus,
        };
        const mRes = await fetch('/api/meetings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(workingMeeting),
        });
        const mData = await safeParseJsonResponse<{
          meeting?: MeetingMemo;
          meetings?: MeetingMemo[];
          schedules?: ProjectScheduleItem[];
        }>(mRes);
        if (mRes.ok && mData.meeting) {
          syncedMeetingsCount += 1;
          if (Array.isArray(mData.meetings)) nextMeetings = mData.meetings;
          if (Array.isArray(mData.schedules)) nextSchedules = mData.schedules;
          if (activeMemo.id === m.id || activeMemo.id === mData.meeting.id) {
            setActiveMemo(mData.meeting);
          }
        }
      }
    }

    // 2. Sync missing actionItems into Company To-Do Board
    for (const m of nextMeetings) {
      const pendingPayloads = extractPendingTodoPayloads(m, nextTodos, todayIso);
      for (const payload of pendingPayloads) {
        const tRes = await fetch('/api/todos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const tData = await safeParseJsonResponse<{ todos?: CompanyTodoItem[] }>(tRes);
        if (tRes.ok && Array.isArray(tData.todos)) {
          nextTodos = tData.todos;
          createdTodosCount += 1;
        }
      }
    }

    // 3. Reconcile completion status mismatches between MOM & To-Do board
    for (const mismatch of audit.statusMismatchTodos) {
      const pRes = await fetch(`/api/todos/${mismatch.todoId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: mismatch.expectedCompleted }),
      });
      const pData = await safeParseJsonResponse<{ todos?: CompanyTodoItem[] }>(pRes);
      if (pRes.ok && Array.isArray(pData.todos)) {
        nextTodos = pData.todos;
        updatedTodosCount += 1;
      }
    }

    setMeetings(nextMeetings);
    setSchedules(nextSchedules);
    setTodos(nextTodos);

    const totalChanged =
      syncedMeetingsCount +
      syncedSchedulesCount +
      createdTodosCount +
      updatedTodosCount;

    if (totalChanged === 0) {
      showNotice('현재 SGW · WWDMS · Sedms 데이터가 모두 동질화되어 있습니다.');
    } else {
      showNotice(
        `SGW · WWDMS 일괄 동질화 완료 (회의록 ${syncedMeetingsCount}건 · 캘린더 ${syncedSchedulesCount}건 · To-Do 신규 ${createdTodosCount}건 · 상태정합 ${updatedTodosCount}건)`
      );
    }
  };

  const handleAddDirectoryContactToMemo = (contact: DirectoryContact) => {
    setActiveMemo((prev) => registerContactToMomAndRecipients(prev, contact));
    showNotice(
      `${contact.company} ${contact.name} 님을 현재 MOM 참석자 및 수신인에 추가했습니다.`
    );
  };

  const knownCompanies = useMemo(() => {
    const set = new Set<string>();
    for (const c of directory) {
      if (c.company.trim()) set.add(c.company.trim());
    }
    for (const m of [activeMemo, ...meetings]) {
      for (const att of m.attendees) {
        if (att.company.trim()) set.add(att.company.trim());
      }
      for (const act of m.actionItems) {
        if (act.company.trim() && act.company.trim() !== '미지정') {
          set.add(act.company.trim());
        }
      }
    }
    for (const s of schedules) {
      if (s.ownerCompany?.trim()) set.add(s.ownerCompany.trim());
    }
    for (const t of todos) {
      if (t.company.trim()) set.add(t.company.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [directory, meetings, activeMemo, schedules, todos]);

  const handleLauncherSelect = (action: LauncherActionId) => {
    if (action === 'record') {
      setPendingAutoRecord(true);
      setActiveTab('studio');
      return;
    }
    if (action === 'business-card') {
      setBusinessCardModalOpen(true);
      return;
    }
    if (action === 'email') {
      setEmailPreset(null);
      setEmailModalOpen(true);
      return;
    }
    setActiveTab(action);
  };

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    shortLabel: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'home', label: '홈', shortLabel: '홈', icon: Home },
    { id: 'studio', label: '녹음 · AI 분석', shortLabel: '분석', icon: Mic },
    { id: 'mom', label: '공식 MOM', shortLabel: 'MOM', icon: FileText },
    { id: 'calendar', label: '일정', shortLabel: '일정', icon: CalendarDays },
    { id: 'todos', label: '할일', shortLabel: '할일', icon: ListTodo },
    { id: 'speakers', label: '화자 설정', shortLabel: '화자', icon: Users },
    { id: 'archive', label: 'SGW 등록함', shortLabel: '등록함', icon: FolderArchive },
  ];

  const bottomTabs: WorkspaceTab[] = ['home', 'studio', 'mom', 'todos'];
  const pendingTodoCount = todos.filter((t) => !t.completed).length;

  return (
    <div className="min-h-screen bg-slate-200/80 md:py-4 flex justify-center text-slate-900 print:block print:bg-white print:p-0">
      {/* Unified Mobile App Frame (430px phone clone on desktop web, full width on smartphone) */}
      <div
        data-testid="mobile-app-shell"
        className="w-full max-w-[430px] min-h-screen md:min-h-[calc(100vh-2rem)] md:rounded-[28px] md:border md:border-slate-300/90 md:shadow-2xl bg-slate-50 flex flex-col relative overflow-x-clip print:max-w-none print:w-full print:min-h-0 print:border-0 print:shadow-none print:rounded-none print:bg-white"
      >
        {/* Simple Slide-Over Menu Drawer */}
        {mobileNavOpen && (
          <div className="no-print fixed inset-0 z-50 flex justify-center">
            <div
              className="fixed inset-0 bg-slate-950/45"
              onClick={() => setMobileNavOpen(false)}
            />
            <div className="relative z-10 w-full max-w-[430px] flex">
              <aside className="w-64 max-w-[78vw] bg-white h-full border-r border-slate-200 p-4 flex flex-col justify-between shadow-2xl">
                <div className="space-y-4 overflow-y-auto">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <SgwBrandMark className="h-5 w-5 shrink-0" />
                      <span className="text-sm font-bold text-slate-950">
                        메뉴
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMobileNavOpen(false)}
                      aria-label="메뉴 닫기"
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      handleStartNewMeeting();
                      setMobileNavOpen(false);
                    }}
                    className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Plus className="h-4 w-4" />
                    새 회의록
                  </button>

                  <nav aria-label="모바일 전체 메뉴" className="space-y-0.5">
                    {navItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setActiveTab(item.id);
                            setMobileNavOpen(false);
                          }}
                          className={`w-full h-10 flex items-center justify-between rounded-xl px-3 text-xs transition-colors ${
                            isActive
                              ? 'bg-blue-50 text-blue-800 font-semibold'
                              : 'text-slate-700 hover:bg-slate-50 font-medium'
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <Icon
                              className={`h-4 w-4 ${
                                isActive ? 'text-blue-700' : 'text-slate-400'
                              }`}
                            />
                            <span>{item.label}</span>
                          </span>
                          {item.id === 'archive' && (
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {isLoadingBootstrap ? '·' : meetings.length}
                            </span>
                          )}
                          {item.id === 'todos' && (
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {isLoadingBootstrap ? '·' : pendingTodoCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setMobileNavOpen(false);
                        setEmailPreset(null);
                        setEmailModalOpen(true);
                      }}
                      className="w-full h-10 flex items-center gap-2.5 rounded-xl px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Mail className="h-4 w-4 text-slate-400" />
                      <span>이메일 보내기</span>
                    </button>
                    <button
                      type="button"
                      data-testid="drawer-open-settings-btn"
                      onClick={() => {
                        setMobileNavOpen(false);
                        setSettingsModalOpen(true);
                      }}
                      className="w-full h-10 flex items-center gap-2.5 rounded-xl px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Settings className="h-4 w-4 text-slate-400" />
                      <span>전체 설정 · 엔진 제어</span>
                    </button>
                  </nav>
                </div>

                <div className="border-t border-slate-100 pt-3 text-[11px] text-slate-400">
                  SGW Memo
                </div>
              </aside>
            </div>
          </div>
        )}

        {/* Simple Sticky App Header */}
        <header className="no-print h-13 border-b border-slate-200 bg-white/95 backdrop-blur px-3 flex items-center justify-between gap-2 sticky top-0 z-30 md:rounded-t-[28px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="전체 메뉴 열기"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>

            {activeTab !== 'home' ? (
              <button
                type="button"
                onClick={() => setActiveTab('home')}
                data-testid="back-to-home-btn"
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>홈</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <SgwBrandMark className="h-5 w-5 shrink-0" />
                <span className="text-sm font-extrabold tracking-tight text-slate-950 truncate">
                  SGW Memo
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="open-settings-btn"
              onClick={() => setSettingsModalOpen(true)}
              aria-label="전체 설정 열기"
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Settings className="h-3.5 w-3.5 text-slate-600" />
              <span>설정</span>
            </button>
            {activeTab !== 'home' && (
              <button
                type="button"
                onClick={handleRegisterToGroupware}
                disabled={isRegistering}
                className="inline-flex h-8 items-center gap-1 rounded-xl bg-blue-700 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                <span>{isRegistering ? '등록중' : 'SGW 등록'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Minimal Sub-screen Document Line (only inside document views) */}
        {(activeTab === 'studio' || activeTab === 'mom' || activeTab === 'speakers') && (
          <div className="no-print border-b border-slate-200 bg-white px-3.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-900 truncate">
              {activeMemo.topic || '새 회의록'}
            </span>
            <span className="font-mono tabular-nums whitespace-nowrap shrink-0 text-slate-500">
              참석 {activeMemo.attendees.length} · 안건 {activeMemo.discussions.length}
            </span>
          </div>
        )}

        {/* Main Mobile Viewport */}
        <main className="flex-1 p-3.5 pb-6 w-full space-y-3.5 overflow-x-hidden print:p-0">
          {noticeMessage && (
            <div
              role="status"
              className="no-print flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800"
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>{noticeMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setNoticeMessage(null)}
                className="font-semibold underline shrink-0"
              >
                확인
              </button>
            </div>
          )}

          {activeTab === 'home' ? (
            <HomeLauncher
              onSelectAction={handleLauncherSelect}
              onDropAudioFile={(file) => {
                setPendingAudioFile(file);
                setActiveTab('studio');
              }}
              counts={{
                meetings: meetings.length,
                pendingTodos: todos.filter((t) => !t.completed).length,
                schedules: schedules.length,
                directory: directory.length,
                attendees: activeMemo.attendees.length,
              }}
            />
          ) : isLoadingBootstrap ? (
            <div className="space-y-4" aria-busy="true">
              <div className="h-10 w-64 rounded-lg bg-slate-200 animate-pulse" />
              <div className="h-80 rounded-lg border border-slate-200 bg-white animate-pulse" />
            </div>
          ) : (
            <>
              {appSettings.showTopicKeywordBar &&
                (activeTab === 'studio' ||
                  activeTab === 'mom' ||
                  activeTab === 'speakers') && (
                  <TopicKeywordTagsBar
                    memo={activeMemo}
                    activeKeyword={activeTopicKeyword}
                    onSelectKeyword={setActiveTopicKeyword}
                    onAddKeyword={handleAddTopicKeyword}
                    onRemoveKeyword={handleRemoveTopicKeyword}
                    onResetKeywords={handleResetTopicKeywords}
                  />
                )}

              {activeTab === 'studio' && (
                <VoiceTextStudio
                  memo={activeMemo}
                  meetings={meetings}
                  directory={directory}
                  onUpdateMemo={setActiveMemo}
                  onSelectMeeting={(m) => {
                    setActiveMemo(m);
                    setOneStopStage('idle');
                    setOneStopMode('idle');
                    setAnalysisError(null);
                  }}
                  onRunTextAnalysis={handleRunTextAnalysis}
                  onRunAudioAnalysis={handleRunAudioAnalysis}
                  onRunStreamingAudioAnalysis={handleRunStreamingAudioAnalysis}
                  onOpenBusinessCardModal={() => openBusinessCardModalWithPreset()}
                  onGoToSpeakersTab={() => setActiveTab('speakers')}
                  onGoToMomTab={() => setActiveTab('mom')}
                  onGoToCalendarTab={() => setActiveTab('calendar')}
                  onGoToTodosTab={() => setActiveTab('todos')}
                  onOpenEmailModal={() => {
                    setEmailPreset(null);
                    setEmailModalOpen(true);
                  }}
                  onOpenEmailWithDraft={(draft) => {
                    setEmailPreset(draft);
                    setEmailModalOpen(true);
                  }}
                  onSyncActionItemsToTodos={handleSyncActionItemsToTodos}
                  onSyncToSchedule={handleSyncMemoToSchedule}
                  onTriggerFollowUpEmail={handleTriggerFollowUpEmail}
                  lastOneStopSync={lastOneStopSync}
                  oneStopStage={oneStopStage}
                  oneStopMode={oneStopMode}
                  automationOptions={oneStopOptions}
                  onChangeAutomationOptions={handleChangeOneStopOptions}
                  pendingAudioFile={pendingAudioFile}
                  onConsumePendingAudioFile={() => setPendingAudioFile(null)}
                  pendingAutoRecord={pendingAutoRecord}
                  onConsumePendingAutoRecord={() => setPendingAutoRecord(false)}
                  audioDebugLog={audioDebugLog}
                  onClearAudioDebugLog={() => setAudioDebugLog(null)}
                  groqRotation={groqRotation}
                  aiHealth={aiHealth}
                  onRefreshGroqStatus={refreshGroqStatus}
                  activeTopicKeyword={activeTopicKeyword}
                  onSelectTopicKeyword={setActiveTopicKeyword}
                  appSettings={appSettings}
                  onOpenSettings={() => setSettingsModalOpen(true)}
                  isAnalyzing={isAnalyzing}
                  analysisError={analysisError}
                  onDismissError={() => {
                    setAnalysisError(null);
                    if (oneStopStage === 'error') {
                      setOneStopStage('idle');
                    }
                    setAudioDebugLog((prev) =>
                      prev?.stage === 'error' ? null : prev
                    );
                  }}
                />
              )}

              {activeTab === 'speakers' && (
                <SpeakerAttendeeEditor
                  memo={activeMemo}
                  directory={directory}
                  onUpdateMemo={setActiveMemo}
                  onSaveToDirectory={handleSaveToDirectory}
                />
              )}

              {activeTab === 'mom' && (
                <div className="space-y-5">
                  {appSettings.showCategoryChart && (
                    <MomCategoryChart
                      meetings={meetings}
                      activeMeetingId={activeMemo.id}
                      onSelectMeetingById={(meetingId) => {
                        const found = meetings.find((m) => m.id === meetingId);
                        if (found) setActiveMemo(found);
                      }}
                    />
                  )}
                  <MomDocumentSheet
                    memo={activeMemo}
                    editable
                    activeTopicKeyword={activeTopicKeyword}
                    showAgendaToc={appSettings.showMomAgendaToc}
                    defaultExportKind={appSettings.defaultExportKind}
                    onUpdateMemo={setActiveMemo}
                    onSendToAttendees={() => {
                      setEmailPreset(null);
                      setEmailModalOpen(true);
                    }}
                    onSyncToSchedule={handleSyncMemoToSchedule}
                  />
                </div>
              )}

              {activeTab === 'calendar' && (
                <MeetingCalendarView
                  meetings={meetings}
                  activeMemo={activeMemo}
                  schedules={schedules}
                  todos={todos}
                  directory={directory}
                  onSelectMeeting={(m, targetTab) => {
                    setActiveMemo(m);
                    setActiveTab(targetTab || 'mom');
                  }}
                  onStartNewMeetingOnDate={handleStartNewMeetingOnDate}
                  onStartMeetingFromSchedule={handleStartMeetingFromSchedule}
                  onCreateSchedule={handleCreateSchedule}
                  onUpdateSchedule={handleUpdateSchedule}
                  onDeleteSchedule={handleDeleteSchedule}
                  onCreateTodo={handleCreateTodo}
                  onUpdateTodo={handleUpdateTodo}
                  onDeleteTodo={handleDeleteTodo}
                  onOpenEmailWithDraft={(draft) => {
                    setEmailPreset(draft);
                    setEmailModalOpen(true);
                  }}
                  onOpenBusinessCardModal={openBusinessCardModalWithPreset}
                  onRunHomogenizationSync={handleRunSgwHomogenizationSync}
                />
              )}

              {activeTab === 'todos' && (
                <CompanyTodoBoard
                  todos={todos}
                  knownCompanies={knownCompanies}
                  meetings={mergeCalendarMeetings(meetings, activeMemo)}
                  schedules={schedules}
                  directory={directory}
                  activeMemo={activeMemo}
                  onCreateTodo={handleCreateTodo}
                  onUpdateTodo={handleUpdateTodo}
                  onDeleteTodo={handleDeleteTodo}
                  onOpenEmailWithDraft={(draft) => {
                    setEmailPreset(draft);
                    setEmailModalOpen(true);
                  }}
                  onOpenBusinessCardModal={openBusinessCardModalWithPreset}
                  onRunHomogenizationSync={handleRunSgwHomogenizationSync}
                />
              )}

              {activeTab === 'archive' && (
                <GroupwareArchiveView
                  meetings={meetings}
                  directory={directory}
                  emailLogs={emailLogs}
                  activeMeetingId={activeMemo.id}
                  onSelectMeeting={(m, targetTab) => {
                    setActiveMemo(m);
                    setActiveTab(targetTab || 'mom');
                  }}
                  onDeleteMeeting={handleDeleteMeeting}
                  onAddDirectoryContact={handleSaveToDirectory}
                  onDeleteDirectoryContact={handleDeleteDirectoryContact}
                  onStartNewMeeting={handleStartNewMeeting}
                  onOpenBusinessCardModal={() => openBusinessCardModalWithPreset()}
                  onAddContactToCurrentMemo={handleAddDirectoryContactToMemo}
                />
              )}
            </>
          )}
        </main>

        {/* Ultra-Simple 4-Tab Sticky Mobile Bottom Navigation Bar */}
        <nav
          data-testid="mobile-bottom-nav"
          aria-label="하단 모바일 내비게이션"
          className="no-print sticky bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur px-2 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-1 md:rounded-b-[28px]"
        >
          {bottomTabs.map((tabId) => {
            const item = navItems.find((n) => n.id === tabId)!;
            const Icon = item.icon;
            const isActive = activeTab === tabId;
            return (
              <button
                key={tabId}
                type="button"
                data-testid={`tab-btn-${tabId}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setActiveTab(tabId)}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 px-1 text-[10px] transition-colors ${
                  isActive
                    ? 'bg-blue-50 text-blue-700 font-bold'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800 font-medium'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate max-w-full">{item.shortLabel}</span>
                {tabId === 'todos' && pendingTodoCount > 0 && (
                  <span className="absolute top-1 right-2.5 inline-flex min-w-4 h-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold text-white tabular-nums">
                    {pendingTodoCount > 99 ? '99+' : pendingTodoCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <EmailDispatchModal
        open={emailModalOpen}
        memo={activeMemo}
        directory={directory}
        presetDraft={emailPreset}
        onOpenBusinessCardModal={() => openBusinessCardModalWithPreset()}
        onClose={() => {
          setEmailModalOpen(false);
          setEmailPreset(null);
        }}
        onDispatchSuccess={handleEmailDispatchSuccess}
      />

      <BusinessCardScannerModal
        open={businessCardModalOpen}
        directory={directory}
        initialPreset={cardScannerPreset}
        onClose={() => {
          setBusinessCardModalOpen(false);
          setCardScannerPreset(null);
        }}
        onRegisterCard={handleRegisterScannedCard}
        onRegisterCardsBatch={handleRegisterScannedCardsBatch}
      />

      <SettingsModal
        open={settingsModalOpen}
        settings={appSettings}
        aiHealth={aiHealth}
        groqRotation={groqRotation}
        onRefreshStatus={refreshGroqStatus}
        onUpdateSettings={handleUpdateAppSettings}
        onResetSettings={handleResetAppSettings}
        onClose={() => setSettingsModalOpen(false)}
      />
    </div>
  );
}
