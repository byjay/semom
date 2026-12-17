import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  FolderKanban,
  Mail,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  CompanyTodoItem,
  DirectoryContact,
  MeetingMemo,
  ProjectScheduleItem,
} from '../types/meeting';
import {
  auditSgwWwdmsConsistency,
  buildCompanyProjectTopicMatrix,
  buildPendingTodosReportEmailDraft,
  buildPendingTodosSummaryReport,
  buildTodoEmailDraft,
  groupTodosByCompany,
  toIsoDateString,
} from '../utils/calendarLogic';
import {
  type FollowUpEmailDraft,
  computeScheduleAlarmInfo,
} from '../utils/momLogic';
import {
  printHtmlViaHiddenIframe,
  triggerBlobDownload,
} from '../utils/momPdfExport';
import {
  buildTodoSummaryHtmlDocument,
  wrapHtmlForWordDocument,
} from '../utils/reportExportLogic';

interface CompanyTodoBoardProps {
  todos: CompanyTodoItem[];
  knownCompanies: string[];
  meetings?: MeetingMemo[];
  schedules?: ProjectScheduleItem[];
  directory?: DirectoryContact[];
  activeMemo?: MeetingMemo;
  defaultDateIso?: string;
  projectFilter?: string;
  onCreateTodo: (payload: {
    company: string;
    projectName: string;
    task: string;
    assignee: string;
    dueDate: string;
    priority: '긴급' | '높음' | '보통';
    linkedScheduleId?: string;
    linkedMeetingId?: string;
  }) => Promise<void>;
  onUpdateTodo: (id: string, patch: Partial<CompanyTodoItem>) => Promise<void>;
  onDeleteTodo: (id: string) => Promise<void>;
  onOpenEmailWithDraft?: (draft: FollowUpEmailDraft) => void;
  onOpenBusinessCardModal?: (preset?: {
    name?: string;
    company?: string;
  }) => void;
  onRunHomogenizationSync?: () => Promise<void>;
}

export const CompanyTodoBoard: React.FC<CompanyTodoBoardProps> = ({
  todos,
  knownCompanies,
  meetings = [],
  schedules = [],
  directory = [],
  activeMemo,
  defaultDateIso,
  projectFilter = 'ALL',
  onCreateTodo,
  onUpdateTodo,
  onDeleteTodo,
  onOpenEmailWithDraft,
  onOpenBusinessCardModal,
  onRunHomogenizationSync,
}) => {
  const todayIso = useMemo(() => defaultDateIso || toIsoDateString(new Date()), [defaultDateIso]);

  const [todoCompanyFilter, setTodoCompanyFilter] = useState<string>('ALL');
  const [todoStatusFilter, setTodoStatusFilter] = useState<
    'ALL' | 'PENDING' | 'COMPLETED'
  >('ALL');
  const [localProjectFilter, setLocalProjectFilter] = useState<string>(projectFilter);
  const [showTodoForm, setShowTodoForm] = useState(false);
  const [todoCompany, setTodoCompany] = useState('');
  const [todoProject, setTodoProject] = useState(
    projectFilter !== 'ALL' ? projectFilter : 'Sedms'
  );
  const [todoTask, setTodoTask] = useState('');
  const [todoAssignee, setTodoAssignee] = useState('');
  const [todoDueDate, setTodoDueDate] = useState(todayIso);
  const [todoPriority, setTodoPriority] = useState<'긴급' | '높음' | '보통'>(
    '높음'
  );
  const [isSavingTodo, setIsSavingTodo] = useState(false);
  const [isSyncingHomogenization, setIsSyncingHomogenization] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showSummaryReport, setShowSummaryReport] = useState(false);
  const [reportScope, setReportScope] = useState<'ALL' | 'FILTERED'>('ALL');
  const [reportCopied, setReportCopied] = useState(false);

  const effectiveProjectFilter =
    projectFilter !== 'ALL' ? projectFilter : localProjectFilter;

  const projectNames = useMemo(() => {
    const set = new Set<string>(['Sedms', 'WWDMS']);
    for (const t of todos) {
      if (t.projectName?.trim()) set.add(t.projectName.trim());
    }
    for (const m of meetings) {
      if (m.projectName?.trim()) set.add(m.projectName.trim());
    }
    for (const s of schedules) {
      if (s.projectName?.trim()) set.add(s.projectName.trim());
    }
    return Array.from(set);
  }, [todos, meetings, schedules]);

  const allCompanies = useMemo(() => {
    const set = new Set<string>(knownCompanies);
    for (const t of todos) {
      if (t.company.trim()) set.add(t.company.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [knownCompanies, todos]);

  const projectFilteredTodos = useMemo(() => {
    if (effectiveProjectFilter === 'ALL') return todos;
    return todos.filter(
      (t) =>
        t.projectName.trim().toLowerCase() ===
        effectiveProjectFilter.trim().toLowerCase()
    );
  }, [todos, effectiveProjectFilter]);

  const filteredTodos = useMemo(() => {
    return projectFilteredTodos.filter((t) => {
      if (todoCompanyFilter !== 'ALL' && t.company.trim() !== todoCompanyFilter) {
        return false;
      }
      if (todoStatusFilter === 'PENDING' && t.completed) return false;
      if (todoStatusFilter === 'COMPLETED' && !t.completed) return false;
      return true;
    });
  }, [projectFilteredTodos, todoCompanyFilter, todoStatusFilter]);

  const companyTodoGroups = useMemo(
    () => groupTodosByCompany(filteredTodos),
    [filteredTodos]
  );

  const totalPendingTodos = useMemo(
    () => projectFilteredTodos.filter((t) => !t.completed).length,
    [projectFilteredTodos]
  );

  const hasActiveScopeFilter =
    effectiveProjectFilter !== 'ALL' || todoCompanyFilter !== 'ALL';

  const summaryReport = useMemo(() => {
    const sourceTodos =
      reportScope === 'FILTERED' && hasActiveScopeFilter
        ? projectFilteredTodos.filter((t) =>
            todoCompanyFilter !== 'ALL'
              ? t.company.trim() === todoCompanyFilter
              : true
          )
        : todos;
    const scopeParts: string[] = [];
    if (reportScope === 'FILTERED' && hasActiveScopeFilter) {
      if (effectiveProjectFilter !== 'ALL') scopeParts.push(effectiveProjectFilter);
      if (todoCompanyFilter !== 'ALL') scopeParts.push(todoCompanyFilter);
    }
    return buildPendingTodosSummaryReport(sourceTodos, {
      scopeLabel:
        scopeParts.length > 0
          ? `${scopeParts.join(' · ')} 미완료`
          : '전체 미완료 To-Do',
    });
  }, [
    todos,
    projectFilteredTodos,
    reportScope,
    hasActiveScopeFilter,
    effectiveProjectFilter,
    todoCompanyFilter,
  ]);

  const handleCopyReportText = async () => {
    try {
      await navigator.clipboard.writeText(summaryReport.reportText);
      setReportCopied(true);
      window.setTimeout(() => setReportCopied(false), 2000);
    } catch {
      const textarea = document.querySelector<HTMLTextAreaElement>(
        '[data-testid="pending-todo-report-textarea"]'
      );
      if (textarea) {
        textarea.select();
        document.execCommand('copy');
        setReportCopied(true);
        window.setTimeout(() => setReportCopied(false), 2000);
      }
    }
  };

  const handleDownloadReportTxt = () => {
    const blob = new Blob([`\uFEFF${summaryReport.reportText}`], {
      type: 'text/plain;charset=utf-8',
    });
    triggerBlobDownload(
      blob,
      `SGW_미완료_ToDo_요약_${summaryReport.generatedDateIso}.txt`
    );
  };

  const handleDownloadReportWord = () => {
    const html = buildTodoSummaryHtmlDocument(summaryReport);
    const doc = wrapHtmlForWordDocument(html);
    triggerBlobDownload(
      new Blob([doc], { type: 'application/msword;charset=utf-8' }),
      `SGW_미완료_ToDo_요약_${summaryReport.generatedDateIso}.doc`
    );
  };

  const handlePrintReport = async () => {
    setFormError(null);
    try {
      const html = buildTodoSummaryHtmlDocument(summaryReport);
      await printHtmlViaHiddenIframe(html);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'To-Do 요약 리포트 인쇄 준비 중 오류가 발생했습니다.'
      );
    }
  };

  const companyProjectTopics = useMemo(
    () =>
      buildCompanyProjectTopicMatrix({
        meetings,
        schedules,
        todos: projectFilteredTodos,
        directory,
      }),
    [meetings, schedules, projectFilteredTodos, directory]
  );

  const homogenizationAudit = useMemo(
    () =>
      auditSgwWwdmsConsistency({
        activeMemo,
        meetings,
        schedules,
        todos,
        directory,
      }),
    [activeMemo, meetings, schedules, todos, directory]
  );

  const handleDispatchTodoEmail = (todo: CompanyTodoItem) => {
    if (!onOpenEmailWithDraft) return;
    const draft = buildTodoEmailDraft({
      todo,
      directory,
      meetings,
      authorName: activeMemo?.author,
      department: activeMemo?.department,
    });
    onOpenEmailWithDraft(draft);
  };

  const handleDispatchReportEmail = () => {
    if (!onOpenEmailWithDraft) return;
    const sourceTodos =
      reportScope === 'FILTERED' && hasActiveScopeFilter
        ? projectFilteredTodos.filter((t) =>
            todoCompanyFilter !== 'ALL'
              ? t.company.trim() === todoCompanyFilter
              : true
          )
        : todos;
    const draft = buildPendingTodosReportEmailDraft({
      report: summaryReport,
      todos: sourceTodos,
      directory,
      meetings,
      companyFilter:
        reportScope === 'FILTERED' ? todoCompanyFilter : 'ALL',
      authorName: activeMemo?.author,
      department: activeMemo?.department,
    });
    onOpenEmailWithDraft(draft);
  };

  const handleTriggerHomogenization = async () => {
    if (!onRunHomogenizationSync) return;
    setIsSyncingHomogenization(true);
    try {
      await onRunHomogenizationSync();
    } finally {
      setIsSyncingHomogenization(false);
    }
  };

  const openTodoFormForCompany = (companyName: string) => {
    setTodoCompany(companyName);
    setTodoProject(
      effectiveProjectFilter !== 'ALL' ? effectiveProjectFilter : 'Sedms'
    );
    setTodoDueDate(todayIso);
    setShowTodoForm(true);
    setFormError(null);
  };

  const handleSubmitTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!todoCompany.trim() || !todoTask.trim()) {
      setFormError('회사명과 To-Do 할일 내용을 입력해 주세요.');
      return;
    }
    setFormError(null);
    setIsSavingTodo(true);
    try {
      await onCreateTodo({
        company: todoCompany.trim(),
        projectName: todoProject.trim() || 'Sedms',
        task: todoTask.trim(),
        assignee: todoAssignee.trim() || '담당자',
        dueDate: todoDueDate || todayIso,
        priority: todoPriority,
      });
      setTodoTask('');
      setTodoAssignee('');
      setShowTodoForm(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'To-Do 등록 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSavingTodo(false);
    }
  };

  return (
    <section
      data-testid="company-todo-section"
      className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 shrink-0">
            <Building2 className="h-4 w-4" strokeWidth={1.9} />
          </span>
          <div>
            <h2 className="text-base font-bold text-slate-950">
              회사별 To-Do 관리 (
              {effectiveProjectFilter === 'ALL'
                ? '전체 프로젝트'
                : effectiveProjectFilter}
              )
            </h2>
            <p className="text-xs text-slate-500 tabular-nums">
              전체 {projectFilteredTodos.length}건 · 미완료 {totalPendingTodos}
              건 · {companyTodoGroups.length}개 회사
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {projectFilter === 'ALL' && (
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setLocalProjectFilter('ALL')}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ${
                  localProjectFilter === 'ALL'
                    ? 'bg-white text-slate-950 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                전체
              </button>
              {projectNames.map((proj) => (
                <button
                  key={proj}
                  type="button"
                  onClick={() => setLocalProjectFilter(proj)}
                  className={`h-8 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ${
                    localProjectFilter === proj
                      ? 'bg-white text-blue-800 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {proj}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: 'ALL', label: '전체' },
                { id: 'PENDING', label: '진행 중' },
                { id: 'COMPLETED', label: '완료' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTodoStatusFilter(tab.id)}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ${
                  todoStatusFilter === tab.id
                    ? 'bg-white text-slate-950 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {onOpenBusinessCardModal && (
            <button
              type="button"
              data-testid="todo-quick-card-btn"
              onClick={() =>
                onOpenBusinessCardModal({
                  company:
                    todoCompanyFilter !== 'ALL' ? todoCompanyFilter : undefined,
                })
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-3.5 w-3.5 text-blue-700" />
              명함 바로 등록
            </button>
          )}

          <button
            type="button"
            data-testid="pending-report-toggle-btn"
            onClick={() => setShowSummaryReport((prev) => !prev)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              showSummaryReport
                ? 'border-blue-700 bg-blue-50 text-blue-800'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            미완료 요약 리포트
          </button>

          <button
            type="button"
            onClick={() =>
              openTodoFormForCompany(
                todoCompanyFilter !== 'ALL' ? todoCompanyFilter : ''
              )
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            To-Do 등록
          </button>
        </div>
      </div>

      {formError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700"
        >
          {formError}
        </div>
      )}

      {/* Company Filter Bar */}
      {allCompanies.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[11px] font-medium text-slate-500 mr-1">
            회사별 필터:
          </span>
          <button
            type="button"
            onClick={() => setTodoCompanyFilter('ALL')}
            className={`h-8 rounded-xl border px-2.5 text-xs font-medium whitespace-nowrap ${
              todoCompanyFilter === 'ALL'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            전체 회사
          </button>
          {allCompanies.map((comp) => (
            <button
              key={comp}
              type="button"
              onClick={() => setTodoCompanyFilter(comp)}
              className={`h-8 rounded-xl border px-2.5 text-xs font-medium whitespace-nowrap ${
                todoCompanyFilter === comp
                  ? 'border-blue-700 bg-blue-700 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {comp}
            </button>
          ))}
        </div>
      )}

      {/* Pending To-Do Text Summary Report Panel */}
      {showSummaryReport && (
        <section
          data-testid="pending-todo-report-panel"
          aria-label="미완료 To-Do 회사·담당자별 요약 리포트"
          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-950">
                미완료 To-Do 회사·담당자별 요약 리포트 (기한 임박순)
              </h3>
              <p className="text-xs text-slate-500 tabular-nums">
                기준일 {summaryReport.generatedDateIso} · 미완료{' '}
                {summaryReport.totalPendingCount}건 ·{' '}
                {summaryReport.companyCount}개 회사 ·{' '}
                {summaryReport.assigneeCount}명 담당
                {(summaryReport.overdueCount > 0 ||
                  summaryReport.imminentCount > 0) && (
                  <>
                    {' '}
                    ·{' '}
                    <span className="text-red-600 font-semibold">
                      기한초과 {summaryReport.overdueCount}건
                    </span>{' '}
                    ·{' '}
                    <span className="text-amber-700 font-semibold">
                      당일·임박 {summaryReport.imminentCount}건
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasActiveScopeFilter && (
                <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
                  <button
                    type="button"
                    onClick={() => setReportScope('ALL')}
                    className={`h-7 rounded-md px-2.5 text-[11px] font-medium whitespace-nowrap ${
                      reportScope === 'ALL'
                        ? 'bg-white text-slate-950 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    전체 미완료
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportScope('FILTERED')}
                    className={`h-7 rounded-md px-2.5 text-[11px] font-medium whitespace-nowrap ${
                      reportScope === 'FILTERED'
                        ? 'bg-white text-blue-800 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    현재 필터 적용
                  </button>
                </div>
              )}

              <button
                type="button"
                data-testid="pending-report-copy-btn"
                onClick={handleCopyReportText}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                {reportCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    복사 완료
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-slate-500" />
                    텍스트 복사
                  </>
                )}
              </button>

              {onOpenEmailWithDraft && summaryReport.totalPendingCount > 0 && (
                <button
                  type="button"
                  data-testid="pending-report-email-btn"
                  onClick={handleDispatchReportEmail}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <Mail className="h-3.5 w-3.5" />
                  이메일 바로발송
                </button>
              )}

              <button
                type="button"
                data-testid="pending-report-print-btn"
                onClick={() => void handlePrintReport()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <Printer className="h-3.5 w-3.5 text-slate-600" />
                A4 인쇄
              </button>

              <button
                type="button"
                data-testid="pending-report-word-btn"
                onClick={handleDownloadReportWord}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-blue-700" />
                Word (.doc)
              </button>

              <button
                type="button"
                data-testid="pending-report-download-btn"
                onClick={handleDownloadReportTxt}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                TXT 저장
              </button>

              <button
                type="button"
                onClick={() => setShowSummaryReport(false)}
                aria-label="요약 리포트 닫기"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {summaryReport.totalPendingCount === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-1">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 mx-auto" />
              <p className="text-xs font-semibold text-slate-800">
                미완료된 To-Do 항목이 없습니다.
              </p>
              <p className="text-[11px] text-slate-500">
                등록된 모든 할일이 완료 처리되어 요약할 미완료 항목이 없습니다.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 items-stretch">
              <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200 max-h-[340px] overflow-y-auto">
                {summaryReport.groups.map((companyGroup, cIdx) => {
                  const earliestColor =
                    companyGroup.earliestAlarmInfo.urgency === '기한초과' ||
                    companyGroup.earliestAlarmInfo.urgency === '오늘마감'
                      ? 'text-red-600'
                      : companyGroup.earliestAlarmInfo.urgency === '임박'
                        ? 'text-amber-700'
                        : 'text-slate-600';
                  return (
                    <div key={companyGroup.company} className="p-3 space-y-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="text-xs font-bold text-slate-950">
                          {cIdx + 1}. {companyGroup.company}
                        </div>
                        <div className="text-[11px] tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                          미완료 {companyGroup.totalPendingCount}건 ·{' '}
                          <span className={`font-semibold ${earliestColor}`}>
                            {companyGroup.earliestAlarmInfo.dDayLabel}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-2 pl-2 border-t border-slate-100 pt-2">
                        {companyGroup.assignees.map((assigneeGroup) => (
                          <div
                            key={`${companyGroup.company}-${assigneeGroup.assignee}`}
                            className="space-y-1"
                          >
                            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 tabular-nums">
                              <span>담당: {assigneeGroup.assignee}</span>
                              <span className="text-slate-500 font-normal">
                                {assigneeGroup.totalPendingCount}건
                              </span>
                            </div>
                            <ul className="space-y-1">
                              {assigneeGroup.items.map((entry) => {
                                const dDayColor =
                                  entry.alarmInfo.urgency === '기한초과' ||
                                  entry.alarmInfo.urgency === '오늘마감'
                                    ? 'text-red-600 font-semibold'
                                    : entry.alarmInfo.urgency === '임박'
                                      ? 'text-amber-700 font-semibold'
                                      : 'text-slate-500';
                                return (
                                  <li
                                    key={entry.todo.id}
                                    className="text-[11px] leading-snug text-slate-700 flex items-start justify-between gap-2"
                                  >
                                    <span className="min-w-0 flex-1">
                                      <span className={dDayColor}>
                                        [{entry.alarmInfo.dDayLabel}]
                                      </span>{' '}
                                      {entry.todo.task}
                                    </span>
                                    <span className="font-mono text-[10px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                                      {entry.normalizedDueDate}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col space-y-1.5">
                <label
                  htmlFor="pending-todo-report-text"
                  className="text-[11px] font-semibold text-slate-600"
                >
                  공유용 텍스트 요약 리포트 (복사 · TXT 저장 가능)
                </label>
                <textarea
                  id="pending-todo-report-text"
                  data-testid="pending-todo-report-textarea"
                  readOnly
                  value={summaryReport.reportText}
                  rows={14}
                  className="w-full flex-1 min-h-[280px] rounded-xl border border-slate-200 bg-white p-3.5 font-mono text-xs leading-relaxed text-slate-800 focus:border-blue-700 focus:outline-none tabular-nums"
                />
              </div>
            </div>
          )}
        </section>
      )}

      {/* Inline Add Company To-Do Form */}
      {showTodoForm && (
        <form
          onSubmit={handleSubmitTodo}
          data-testid="company-todo-form"
          className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3"
        >
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="todo-company"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                회사명 *
              </label>
              <input
                id="todo-company"
                value={todoCompany}
                onChange={(e) => setTodoCompany(e.target.value)}
                placeholder="담당 회사명"
                className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                required
              />
            </div>

            <div>
              <label
                htmlFor="todo-project"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                프로젝트
              </label>
              <input
                id="todo-project"
                value={todoProject}
                onChange={(e) => setTodoProject(e.target.value)}
                placeholder="Sedms"
                className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div className="col-span-2">
              <label
                htmlFor="todo-task"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                To-Do 할일 내용 *
              </label>
              <input
                id="todo-task"
                value={todoTask}
                onChange={(e) => setTodoTask(e.target.value)}
                placeholder="회사별 처리해야 할 세부 과제 입력"
                className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                required
              />
            </div>

            <div>
              <label
                htmlFor="todo-assignee"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                담당자
              </label>
              <input
                id="todo-assignee"
                value={todoAssignee}
                onChange={(e) => setTodoAssignee(e.target.value)}
                placeholder="담당자 성명"
                className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div className="col-span-2 flex gap-2">
              <div className="flex-1">
                <label
                  htmlFor="todo-due"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  마감일
                </label>
                <input
                  id="todo-due"
                  type="date"
                  value={todoDueDate}
                  onChange={(e) => setTodoDueDate(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2 text-xs font-mono tabular-nums focus:border-blue-700 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="todo-priority"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  중요도
                </label>
                <select
                  id="todo-priority"
                  value={todoPriority}
                  onChange={(e) =>
                    setTodoPriority(e.target.value as '긴급' | '높음' | '보통')
                  }
                  className="h-9 rounded-xl border border-slate-300 bg-white px-2 text-xs focus:border-blue-700 focus:outline-none"
                >
                  <option value="긴급">긴급</option>
                  <option value="높음">높음</option>
                  <option value="보통">보통</option>
                </select>
              </div>
            </div>
          </div>

          {allCompanies.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-500 font-medium">회사 선택:</span>
              {allCompanies.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setTodoCompany(c)}
                  className={`h-7 rounded-lg border px-2 font-medium ${
                    todoCompany === c
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowTodoForm(false)}
              className="h-9 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={isSavingTodo}
              className="h-9 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {isSavingTodo ? '저장 중...' : '회사별 To-Do 저장'}
            </button>
          </div>
        </form>
      )}

      {companyTodoGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center space-y-2">
          <CheckCircle2 className="h-7 w-7 text-slate-300 mx-auto" />
          <p className="text-xs font-medium text-slate-600">
            등록된 회사별 To-Do 항목이 없습니다.
          </p>
          <p className="text-[11px] text-slate-500">
            상단 &lsquo;To-Do 등록&rsquo; 버튼을 눌러 각 회사별 진행 과제를 관리하세요.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {companyTodoGroups.map((group) => (
            <div
              key={group.company}
              className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-950">
                    {group.company}
                  </h3>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    진행 {group.pendingCount}건 · 완료 {group.completedCount}건
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openTodoFormForCompany(group.company)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                >
                  <Plus className="h-3 w-3" />
                  할일 추가
                </button>
              </div>

              <div className="space-y-2">
                {group.items.map((item) => {
                  const alarm = computeScheduleAlarmInfo(
                    item.dueDate,
                    item.completed ? '완료' : '진행',
                    true
                  );
                  const isDueWarning =
                    !item.completed &&
                    (alarm.urgency === '기한초과' ||
                      alarm.urgency === '오늘마감');
                  const dueColor = item.completed
                    ? 'text-emerald-700'
                    : isDueWarning
                      ? 'text-red-600 font-semibold'
                      : alarm.urgency === '임박'
                        ? 'text-amber-700 font-semibold'
                        : 'text-slate-500';
                  return (
                    <div
                      key={item.id}
                      data-testid={`todo-item-card-${item.id}`}
                      data-due-warning={isDueWarning ? 'true' : 'false'}
                      className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                        isDueWarning
                          ? 'border-red-400 bg-red-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          aria-label={`${group.company} ${item.task} 완료 전환`}
                          checked={item.completed}
                          onChange={() =>
                            onUpdateTodo(item.id, {
                              completed: !item.completed,
                            })
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-start gap-1.5">
                            {isDueWarning && (
                              <AlertTriangle
                                aria-label={
                                  alarm.urgency === '기한초과'
                                    ? '기한 초과 경고'
                                    : '오늘 마감 경고'
                                }
                                className="h-3.5 w-3.5 text-red-600 shrink-0 mt-0.5"
                              />
                            )}
                            <span
                              className={`leading-snug ${
                                item.completed
                                  ? 'line-through text-slate-400'
                                  : isDueWarning
                                    ? 'font-semibold text-red-950'
                                    : 'font-semibold text-slate-900'
                              }`}
                            >
                              {item.task}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                            <span className="text-blue-700 font-medium">
                              {item.projectName}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>담당 {item.assignee}</span>
                            <span aria-hidden="true">·</span>
                            <span className={dueColor}>
                              {item.dueDate} ({alarm.dDayLabel})
                              {isDueWarning
                                ? ` · ${
                                    alarm.urgency === '기한초과'
                                      ? '기한초과'
                                      : '오늘마감'
                                  }`
                                : ''}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>우선순위 {item.priority}</span>
                          </div>
                        </div>
                      </label>

                      <div className="flex items-center gap-1 shrink-0">
                        {!item.completed && onOpenEmailWithDraft && (
                          <button
                            type="button"
                            data-testid={`todo-send-email-btn-${item.id}`}
                            onClick={() => handleDispatchTodoEmail(item)}
                            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold whitespace-nowrap ${
                              isDueWarning
                                ? 'border-red-300 bg-white text-red-700 hover:bg-red-50'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Mail className="h-3 w-3" />
                            메일 발송
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteTodo(item.id)}
                          aria-label={`${item.task} 삭제`}
                          className="rounded-lg p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Company-Project Topic Matrix & WWDMS / SGW Homogenization Review */}
      {(companyProjectTopics.length > 0 ||
        homogenizationAudit.totalChecks > 0) && (
        <section
          data-testid="company-project-homogenization-panel"
          aria-label="회사별·프로젝트별 주제파악 및 WWDMS·SGW 동질화 검토"
          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700 shrink-0">
                <FolderKanban className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-slate-950">
                  회사·프로젝트별 주제파악 및 WWDMS · SGW 동질화 검토
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  동질화 정합률{' '}
                  <span
                    className={`font-semibold ${
                      homogenizationAudit.consistencyPercent >= 90
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {homogenizationAudit.consistencyPercent}%
                  </span>{' '}
                  ({homogenizationAudit.syncedChecks}/
                  {homogenizationAudit.totalChecks} 항목 일치) · 연계 프로젝트{' '}
                  {homogenizationAudit.projectBreakdown.length}개 · 미확인 이슈{' '}
                  {homogenizationAudit.issues.length}건
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onRunHomogenizationSync && (
                <button
                  type="button"
                  data-testid="run-homogenization-sync-btn"
                  disabled={isSyncingHomogenization}
                  onClick={handleTriggerHomogenization}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      isSyncingHomogenization ? 'animate-spin' : ''
                    }`}
                  />
                  {isSyncingHomogenization
                    ? '동질화 실행 중...'
                    : 'SGW · WWDMS 일괄 동질화'}
                </button>
              )}
            </div>
          </div>

          {/* Project Linkage Overview (WWDMS / Sedms / SGW) */}
          {homogenizationAudit.projectBreakdown.length > 0 && (
            <div className="grid grid-cols-1 gap-2.5">
              {homogenizationAudit.projectBreakdown.map((proj) => (
                <div
                  key={proj.projectName}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {proj.projectName}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {proj.systemLinkLabel} · 회의 {proj.meetingsCount} · 일정{' '}
                      {proj.schedulesCount}
                    </div>
                  </div>
                  <div className="text-[11px] font-semibold text-blue-700 tabular-nums whitespace-nowrap shrink-0">
                    미완료 {proj.pendingTodosCount}건
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Company x Project Topic Matrix */}
          {companyProjectTopics.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3 whitespace-nowrap">회사 · 프로젝트</th>
                    <th className="py-2.5 px-3">주요 회의·일정 주제 파악</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">진행 현황</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">bmail 연결 · 바로 조치</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {companyProjectTopics.map((row) => (
                    <tr key={row.key} className="align-top hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-bold text-slate-900">
                          {row.company}
                        </div>
                        <div className="text-[11px] text-blue-700 font-medium">
                          {row.projectName} · {row.systemLinkLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 space-y-1 min-w-[220px]">
                        <div className="font-medium text-slate-800">
                          {row.topics.length > 0
                            ? row.topics.join(' / ')
                            : '등록된 회의 주제 없음'}
                        </div>
                        {row.discussionThemes.length > 0 && (
                          <div className="text-[11px] text-slate-500 line-clamp-2">
                            핵심 과제: {row.discussionThemes.slice(0, 2).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-[11px]">
                        <div className="text-slate-700 font-medium">
                          미완료 {row.pendingTodoCount}건 · 완료{' '}
                          {row.completedTodoCount}건
                        </div>
                        {row.urgentTodoCount > 0 && (
                          <div className="text-red-600 font-semibold">
                            기한경고 {row.urgentTodoCount}건
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 space-y-1.5">
                        <div className="text-[11px] text-slate-600 tabular-nums">
                          bmail 매칭 {row.matchedEmailCount}/
                          {row.assignees.length}명
                        </div>
                        {row.missingEmailContacts.length > 0 &&
                          onOpenBusinessCardModal && (
                            <div className="flex flex-wrap gap-1">
                              {row.missingEmailContacts.map((person) => (
                                <button
                                  key={`${person.company}-${person.name}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenBusinessCardModal({
                                      name: person.name,
                                      company: person.company,
                                    })
                                  }
                                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap"
                                >
                                  <UserPlus className="h-3 w-3" />
                                  {person.name} 명함 등록
                                </button>
                              ))}
                            </div>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Homogenization Issues Checklist */}
          {homogenizationAudit.issues.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
              {homogenizationAudit.issues.slice(0, 6).map((issue) => (
                <div
                  key={issue.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <AlertTriangle
                        className={`h-3.5 w-3.5 shrink-0 ${
                          issue.severity === 'warning'
                            ? 'text-amber-600'
                            : 'text-blue-700'
                        }`}
                      />
                      <span>
                        [{issue.category}] {issue.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">{issue.detail}</p>
                  </div>
                  {issue.actionType === 'REGISTER_CARD' &&
                    onOpenBusinessCardModal && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenBusinessCardModal({
                            name: issue.targetName,
                            company: issue.targetCompany,
                          })
                        }
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <UserPlus className="h-3 w-3 text-blue-700" />
                        명함 바로 등록
                      </button>
                    )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </section>
  );
};

