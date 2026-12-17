import React, { useMemo, useState } from 'react';
import {
  Building2,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  FolderKanban,
  ListTodo,
  MapPin,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  CompanyTodoItem,
  DirectoryContact,
  MeetingMemo,
  ProjectScheduleItem,
  ProjectScheduleStatus,
} from '../types/meeting';
import {
  buildMonthCalendarGrid,
  filterCalendarEvents,
  formatKoreanDateHeader,
  mergeCalendarMeetings,
  summarizeCalendarMonthMetrics,
  summarizeMeetingForCalendar,
  toIsoDateString,
} from '../utils/calendarLogic';
import {
  type FollowUpEmailDraft,
  groupAttendeesByCompany,
} from '../utils/momLogic';
import { CompanyTodoBoard } from './CompanyTodoBoard';
import { AppIconCalendarSchedule } from './SgwIcons';

interface MeetingCalendarViewProps {
  meetings: MeetingMemo[];
  activeMemo: MeetingMemo;
  schedules: ProjectScheduleItem[];
  todos: CompanyTodoItem[];
  directory: DirectoryContact[];
  onSelectMeeting: (
    meeting: MeetingMemo,
    targetTab?: 'studio' | 'speakers' | 'mom'
  ) => void;
  onStartNewMeetingOnDate: (dateIso: string, projectName?: string) => void;
  onStartMeetingFromSchedule: (schedule: ProjectScheduleItem) => void;
  onCreateSchedule: (payload: {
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
  }) => Promise<void>;
  onUpdateSchedule: (
    id: string,
    patch: Partial<ProjectScheduleItem>
  ) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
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

const WEEKDAY_HEADERS = ['일', '월', '화', '수', '목', '금', '토'] as const;
const SCHEDULE_PHASES = ['협의', '설계', '개발', '검수', '배포'] as const;
const SCHEDULE_STATUSES: ProjectScheduleStatus[] = [
  '예정',
  '진행중',
  '완료',
  '지연',
];

export const MeetingCalendarView: React.FC<MeetingCalendarViewProps> = ({
  meetings,
  activeMemo,
  schedules,
  todos,
  directory,
  onSelectMeeting,
  onStartNewMeetingOnDate,
  onStartMeetingFromSchedule,
  onCreateSchedule,
  onUpdateSchedule,
  onDeleteSchedule,
  onCreateTodo,
  onUpdateTodo,
  onDeleteTodo,
  onOpenEmailWithDraft,
  onOpenBusinessCardModal,
  onRunHomogenizationSync,
}) => {
  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => toIsoDateString(today), [today]);

  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth() + 1); // 1-12
  const [selectedDateIso, setSelectedDateIso] = useState(todayIso);

  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [eventScope, setEventScope] = useState<'ALL' | 'MEETINGS' | 'SCHEDULES'>(
    'ALL'
  );
  const [attendeeQuery, setAttendeeQuery] = useState('');

  // Inline Schedule Create Form State
  const [showScheduleForm, setShowScheduleForm] = useState(false);
  const [schProject, setSchProject] = useState('Sedms');
  const [schTitle, setSchTitle] = useState('');
  const [schPhase, setSchPhase] = useState<string>('협의');
  const [schDate, setSchDate] = useState(todayIso);
  const [schTime, setSchTime] = useState('10:00 ~ 11:00');
  const [schCompany, setSchCompany] = useState('');
  const [schAttendeesText, setSchAttendeesText] = useState('');
  const [schStatus, setSchStatus] = useState<ProjectScheduleStatus>('예정');
  const [schNotes, setSchNotes] = useState('');
  const [schLinkedMeetingId, setSchLinkedMeetingId] = useState<string>('');
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const combinedMeetings = useMemo(
    () => mergeCalendarMeetings(meetings, activeMemo),
    [meetings, activeMemo]
  );

  const knownProjects = useMemo(() => {
    const set = new Set<string>(['Sedms', 'WWDMS']);
    for (const m of combinedMeetings) {
      if (m.projectName?.trim()) set.add(m.projectName.trim());
    }
    for (const s of schedules) {
      if (s.projectName?.trim()) set.add(s.projectName.trim());
    }
    for (const t of todos) {
      if (t.projectName?.trim()) set.add(t.projectName.trim());
    }
    return Array.from(set);
  }, [combinedMeetings, schedules, todos]);

  const knownCompanies = useMemo(() => {
    const set = new Set<string>();
    for (const c of directory) {
      if (c.company.trim()) set.add(c.company.trim());
    }
    for (const m of combinedMeetings) {
      for (const a of m.attendees) {
        if (a.company.trim()) set.add(a.company.trim());
      }
      if (m.organizationName?.trim()) set.add(m.organizationName.trim());
    }
    for (const s of schedules) {
      if (s.ownerCompany?.trim()) set.add(s.ownerCompany.trim());
    }
    for (const t of todos) {
      if (t.company.trim()) set.add(t.company.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [directory, combinedMeetings, schedules, todos]);

  const knownAttendeeNames = useMemo(() => {
    const set = new Set<string>();
    for (const c of directory) {
      if (c.name.trim()) set.add(c.name.trim());
    }
    for (const m of combinedMeetings) {
      for (const a of m.attendees) {
        if (a.name.trim()) set.add(a.name.trim());
      }
    }
    for (const s of schedules) {
      for (const p of s.attendees) {
        if (p.trim()) set.add(p.trim());
      }
    }
    return Array.from(set).slice(0, 12);
  }, [directory, combinedMeetings, schedules]);

  const filteredData = useMemo(
    () =>
      filterCalendarEvents(
        combinedMeetings,
        schedules,
        {
          projectFilter,
          attendeeQuery,
          eventScope,
        },
        todos
      ),
    [combinedMeetings, schedules, projectFilter, attendeeQuery, eventScope, todos]
  );

  const calendarCells = useMemo(
    () =>
      buildMonthCalendarGrid(viewYear, viewMonth, {
        meetings: filteredData.meetings,
        schedules: filteredData.schedules,
        dueActions: filteredData.dueActions,
        todos: filteredData.todos,
        todayIso,
      }),
    [viewYear, viewMonth, filteredData, todayIso]
  );

  const monthMetrics = useMemo(
    () => summarizeCalendarMonthMetrics(calendarCells),
    [calendarCells]
  );

  const selectedCell = useMemo(
    () =>
      calendarCells.find((c) => c.dateIso === selectedDateIso) || {
        dateIso: selectedDateIso,
        dayNumber: Number(selectedDateIso.slice(8, 10)) || 1,
        isCurrentMonth: true,
        isToday: selectedDateIso === todayIso,
        dayOfWeek: 0,
        meetings: [],
        schedules: [],
        dueActions: [],
        dueTodos: [],
        uniqueAttendees: [],
        uniqueCompanies: [],
        totalItemCount: 0,
      },
    [calendarCells, selectedDateIso, todayIso]
  );

  const totalPendingTodos = useMemo(
    () => filteredData.todos.filter((t) => !t.completed).length,
    [filteredData.todos]
  );

  const goPrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth() + 1);
    setSelectedDateIso(todayIso);
  };

  const openScheduleFormForDate = (
    dateIso: string,
    prefill?: {
      title?: string;
      projectName?: string;
      company?: string;
      attendees?: string[];
      linkedMeetingId?: string;
    }
  ) => {
    setSchDate(dateIso);
    setSchProject(
      prefill?.projectName ||
        (projectFilter !== 'ALL' ? projectFilter : 'Sedms')
    );
    setSchTitle(prefill?.title || '');
    setSchCompany(prefill?.company || '');
    setSchAttendeesText(
      prefill?.attendees ? prefill.attendees.join(', ') : ''
    );
    setSchLinkedMeetingId(prefill?.linkedMeetingId || '');
    setShowScheduleForm(true);
    setFormError(null);
  };

  const handleToggleDirectoryAttendee = (name: string) => {
    const existing = schAttendeesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.includes(name)) {
      setSchAttendeesText(existing.filter((x) => x !== name).join(', '));
    } else {
      setSchAttendeesText([...existing, name].join(', '));
    }
  };

  const handleSubmitSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schTitle.trim() || !schDate.trim()) {
      setFormError('스케줄 제목과 날짜를 입력해 주세요.');
      return;
    }
    setFormError(null);
    setIsSavingSchedule(true);
    try {
      const attendees = schAttendeesText
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      await onCreateSchedule({
        projectName: schProject.trim() || 'Sedms',
        title: schTitle.trim(),
        phase: schPhase,
        date: schDate,
        timeLabel: schTime.trim() || undefined,
        attendees,
        ownerCompany: schCompany.trim() || undefined,
        status: schStatus,
        notes: schNotes.trim() || undefined,
        linkedMeetingId: schLinkedMeetingId || undefined,
      });

      const parsedMonth = /^(\d{4})-(\d{2})-\d{2}$/.exec(schDate);
      if (parsedMonth) {
        setViewYear(Number(parsedMonth[1]));
        setViewMonth(Number(parsedMonth[2]));
        setSelectedDateIso(schDate);
      }

      setSchTitle('');
      setSchNotes('');
      setSchLinkedMeetingId('');
      setShowScheduleForm(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : '스케줄 등록 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const handleSelectDateCell = (dateIso: string, isCurrentMonth: boolean) => {
    setSelectedDateIso(dateIso);
    if (!isCurrentMonth) {
      const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(dateIso);
      if (m) {
        setViewYear(Number(m[1]));
        setViewMonth(Number(m[2]));
      }
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Top Control & Filter Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 border border-blue-200 shrink-0">
              <AppIconCalendarSchedule className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-lg font-bold text-slate-950 tracking-tight">
                회의 캘린더 · Sedms 프로젝트 스케줄 · 회사별 To-Do
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                이번 달 회의 {monthMetrics.meetingCount}건 · 참여 인원{' '}
                {monthMetrics.uniqueAttendeeCount}명 · 프로젝트 스케줄{' '}
                {monthMetrics.scheduleCount}건 (완료{' '}
                {monthMetrics.completedScheduleCount}건) · 미완료 To-Do{' '}
                {totalPendingTodos}건
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openScheduleFormForDate(selectedDateIso)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Sedms 스케줄 등록
            </button>
          </div>
        </div>

        {/* Navigation, Project Tabs, Scope Tabs & Attendee Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={goPrevMonth}
              aria-label="이전 달"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-2.5 text-sm font-bold text-slate-950 tabular-nums whitespace-nowrap">
              {viewYear}년 {String(viewMonth).padStart(2, '0')}월
            </span>
            <button
              type="button"
              onClick={goNextMonth}
              aria-label="다음 달"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={goToday}
              className="ml-1 inline-flex h-9 items-center rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              오늘
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Project Selector */}
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setProjectFilter('ALL')}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ${
                  projectFilter === 'ALL'
                    ? 'bg-white text-slate-950 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                전체 프로젝트
              </button>
              {knownProjects.map((proj) => (
                <button
                  key={proj}
                  type="button"
                  onClick={() => setProjectFilter(proj)}
                  className={`h-8 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ${
                    projectFilter === proj
                      ? 'bg-white text-blue-800 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {proj}
                </button>
              ))}
            </div>

            {/* Scope Selector */}
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: '전체 보기' },
                  { id: 'MEETINGS', label: '회의만' },
                  { id: 'SCHEDULES', label: '스케줄만' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setEventScope(s.id)}
                  className={`h-8 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ${
                    eventScope === s.id
                      ? 'bg-white text-slate-950 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {/* Search by Attendee / Company / Keyword */}
            <div className="relative min-w-[200px]">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="참석자, 회사, 안건 검색"
                value={attendeeQuery}
                onChange={(e) => setAttendeeQuery(e.target.value)}
                placeholder="참석자·회사·일정 검색..."
                className="w-full h-9 rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs focus:border-blue-700 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Dynamic Quick-Filter Chips for Known Attendees */}
        {knownAttendeeNames.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 font-medium mr-1">참석자 빠른 필터:</span>
            {attendeeQuery && (
              <button
                type="button"
                onClick={() => setAttendeeQuery('')}
                className="h-7 rounded-lg border border-slate-300 bg-white px-2 text-slate-600 hover:bg-slate-50 whitespace-nowrap"
              >
                초기화
              </button>
            )}
            {knownAttendeeNames.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() =>
                  setAttendeeQuery((prev) => (prev === name ? '' : name))
                }
                className={`h-7 rounded-lg border px-2 font-medium transition-colors whitespace-nowrap ${
                  attendeeQuery === name
                    ? 'border-blue-700 bg-blue-700 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700"
          >
            {formError}
          </div>
        )}

        {/* Inline Schedule Creation Form */}
        {showScheduleForm && (
          <form
            onSubmit={handleSubmitSchedule}
            data-testid="schedule-create-form"
            className="rounded-xl border border-blue-200 bg-slate-50 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <FolderKanban className="h-4 w-4 text-blue-700" />
                <span>프로젝트 스케줄 등록 (누구와 · 어떤 프로젝트로)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowScheduleForm(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                닫기
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label
                  htmlFor="sch-project"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  프로젝트명 *
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="sch-project"
                    value={schProject}
                    onChange={(e) => setSchProject(e.target.value)}
                    placeholder="Sedms / WWDMS"
                    className="flex-1 h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                    required
                  />
                  {(['Sedms', 'WWDMS'] as const).map((proj) => (
                    <button
                      key={proj}
                      type="button"
                      onClick={() => setSchProject(proj)}
                      className={`h-9 rounded-xl border px-2 text-[11px] font-semibold whitespace-nowrap ${
                        schProject === proj
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      {proj}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="sch-title"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  일정 / 회의 제목 *
                </label>
                <input
                  id="sch-title"
                  value={schTitle}
                  onChange={(e) => setSchTitle(e.target.value)}
                  placeholder="예: Sedms 1차 공정 점검 및 협력사 미팅"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="sch-date"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  일자 *
                </label>
                <input
                  id="sch-date"
                  type="date"
                  value={schDate}
                  onChange={(e) => setSchDate(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono tabular-nums focus:border-blue-700 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="sch-time"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  시간
                </label>
                <input
                  id="sch-time"
                  value={schTime}
                  onChange={(e) => setSchTime(e.target.value)}
                  placeholder="10:00 ~ 11:00"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono focus:border-blue-700 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sch-phase"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  단계
                </label>
                <select
                  id="sch-phase"
                  value={schPhase}
                  onChange={(e) => setSchPhase(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                >
                  {SCHEDULE_PHASES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="sch-company"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  대상 회사 (소속)
                </label>
                <input
                  id="sch-company"
                  value={schCompany}
                  onChange={(e) => setSchCompany(e.target.value)}
                  placeholder="함께 진행할 회사명"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sch-status"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  진행 상태
                </label>
                <select
                  id="sch-status"
                  value={schStatus}
                  onChange={(e) =>
                    setSchStatus(e.target.value as ProjectScheduleStatus)
                  }
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                >
                  {SCHEDULE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="sch-attendees"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  참석자 / 대상자 (누구와 · 쉼표로 구분)
                </label>
                <input
                  id="sch-attendees"
                  value={schAttendeesText}
                  onChange={(e) => setSchAttendeesText(e.target.value)}
                  placeholder="예: 홍길동, 김영희"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sch-notes"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  주요 안건 / 메모
                </label>
                <input
                  id="sch-notes"
                  value={schNotes}
                  onChange={(e) => setSchNotes(e.target.value)}
                  placeholder="확인할 안건 또는 준비사항"
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>
            </div>

            {directory.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-500 font-medium">
                  bmail 주소록 선택:
                </span>
                {directory.slice(0, 10).map((c) => {
                  const selected = schAttendeesText
                    .split(',')
                    .map((s) => s.trim())
                    .includes(c.name);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        handleToggleDirectoryAttendee(c.name);
                        if (!schCompany.trim() && c.company) {
                          setSchCompany(c.company);
                        }
                      }}
                      className={`h-7 rounded-lg border px-2 font-medium whitespace-nowrap ${
                        selected
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {c.company} · {c.name}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowScheduleForm(false)}
                className="h-9 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={isSavingSchedule}
                className="h-9 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {isSavingSchedule ? '저장 중...' : '캘린더에 스케줄 등록'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 2. Monthly Calendar Grid + Selected Date Detail Drawer */}
      <div className="grid grid-cols-1 gap-4 items-start">
        {/* Left: Monthly Calendar */}
        <section
          aria-label="월간 회의 및 프로젝트 캘린더"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
            {WEEKDAY_HEADERS.map((day, idx) => (
              <div
                key={day}
                className={`py-2.5 text-center text-xs font-semibold ${
                  idx === 0
                    ? 'text-red-600'
                    : idx === 6
                      ? 'text-blue-700'
                      : 'text-slate-600'
                }`}
              >
                {day}
              </div>
            ))}
          </div>

          <div
            data-testid="calendar-month-grid"
            className="grid grid-cols-7 divide-x divide-y divide-slate-100"
          >
            {calendarCells.map((cell) => {
              const isSelected = cell.dateIso === selectedDateIso;
              const ariaParts = [cell.dateIso];
              if (cell.meetings.length > 0)
                ariaParts.push(`회의 ${cell.meetings.length}건`);
              if (cell.schedules.length > 0)
                ariaParts.push(`스케줄 ${cell.schedules.length}건`);
              if (cell.dueTodos.length + cell.dueActions.length > 0)
                ariaParts.push(
                  `할일 ${cell.dueTodos.length + cell.dueActions.length}건`
                );

              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  onClick={() =>
                    handleSelectDateCell(cell.dateIso, cell.isCurrentMonth)
                  }
                  aria-label={ariaParts.join(' · ')}
                  aria-pressed={isSelected}
                  className={`min-h-[68px] p-1 text-left flex flex-col justify-between transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                    isSelected
                      ? 'bg-blue-50/70 ring-2 ring-inset ring-blue-700'
                      : cell.isCurrentMonth
                        ? 'bg-white hover:bg-slate-50'
                        : 'bg-slate-50/60 text-slate-400 hover:bg-slate-100/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span
                      className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-xs font-semibold tabular-nums ${
                        cell.isToday
                          ? 'bg-slate-900 text-white'
                          : !cell.isCurrentMonth
                            ? 'text-slate-400'
                            : cell.dayOfWeek === 0
                              ? 'text-red-600'
                              : cell.dayOfWeek === 6
                                ? 'text-blue-700'
                                : 'text-slate-800'
                      }`}
                    >
                      {cell.dayNumber}
                    </span>

                    {cell.uniqueAttendees.length > 0 && (
                      <span className="text-[10px] font-medium text-slate-500 tabular-nums truncate">
                        {cell.uniqueAttendees.length}명
                      </span>
                    )}
                  </div>

                  {/* Concise Summary Rows Inside Day Cell */}
                  <div className="mt-1.5 space-y-1 w-full overflow-hidden">
                    {cell.meetings.slice(0, 2).map((m) => {
                      const summary = summarizeMeetingForCalendar(m);
                      return (
                        <div
                          key={m.id}
                          className="rounded-md bg-blue-50 border border-blue-200/80 px-1.5 py-0.5 text-[10px] leading-tight text-blue-900 truncate"
                        >
                          <span className="font-semibold">
                            {summary.timeLabel
                              ? `${summary.timeLabel.split(' ')[0]} `
                              : ''}
                            {m.topic || '회의'}
                          </span>
                          {m.attendees.length > 0 && (
                            <span className="text-blue-700/80">
                              {' '}
                              · {m.attendees[0].name}
                              {m.attendees.length > 1
                                ? `+${m.attendees.length - 1}`
                                : ''}
                            </span>
                          )}
                        </div>
                      );
                    })}

                    {cell.schedules.slice(0, 2).map((s) => {
                      const statusStyle =
                        s.status === '완료'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : s.status === '지연'
                            ? 'bg-red-50 border-red-200 text-red-800'
                            : s.status === '진행중'
                              ? 'bg-amber-50 border-amber-200 text-amber-900'
                              : 'bg-slate-100 border-slate-200 text-slate-800';
                      return (
                        <div
                          key={s.id}
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] leading-tight truncate ${statusStyle}`}
                        >
                          [{s.projectName}] {s.title}
                        </div>
                      );
                    })}

                    {cell.dueTodos.length + cell.dueActions.length > 0 && (
                      <div className="text-[10px] font-medium text-emerald-700 tabular-nums truncate px-0.5">
                        To-Do {cell.dueTodos.length + cell.dueActions.length}건
                      </div>
                    )}

                    {cell.meetings.length + cell.schedules.length > 4 && (
                      <div className="text-[10px] font-medium text-slate-500 tabular-nums px-0.5">
                        +{cell.meetings.length + cell.schedules.length - 4}건 더보기
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: Selected Date Detail Panel */}
        <section
          data-testid="calendar-day-detail"
          aria-label="선택한 날짜 주요 회의 및 스케줄 상세"
          className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <div className="text-xs font-medium text-slate-500 tabular-nums">
                선택 일자 상세 브리핑
              </div>
              <h2 className="text-base font-bold text-slate-950 tabular-nums mt-0.5">
                {formatKoreanDateHeader(selectedCell.dateIso)}
              </h2>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onStartNewMeetingOnDate(
                    selectedCell.dateIso,
                    projectFilter !== 'ALL' ? projectFilter : 'Sedms'
                  )
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                이 날짜 회의록
              </button>
              <button
                type="button"
                onClick={() => openScheduleFormForDate(selectedCell.dateIso)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                일정 추가
              </button>
            </div>
          </div>

          {selectedCell.totalItemCount === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center space-y-3">
              <p className="text-xs text-slate-600">
                이 날짜에 등록된 회의 일정이나 프로젝트 스케줄이 없습니다.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onStartNewMeetingOnDate(
                      selectedCell.dateIso,
                      projectFilter !== 'ALL' ? projectFilter : 'Sedms'
                    )
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <FileText className="h-3.5 w-3.5" />
                  이 날짜로 회의록 작성
                </button>
                <button
                  type="button"
                  onClick={() => openScheduleFormForDate(selectedCell.dateIso)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Sedms 일정 추가
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* A. Meetings on Selected Date */}
              {selectedCell.meetings.length > 0 && (
                <div className="space-y-3">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-blue-700" />
                    <span>회의 내용 및 참석자 요약 ({selectedCell.meetings.length}건)</span>
                  </div>

                  {selectedCell.meetings.map((m) => {
                    const summary = summarizeMeetingForCalendar(m);
                    const companyGroups = groupAttendeesByCompany(m.attendees);
                    return (
                      <article
                        key={m.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-[11px] font-medium text-slate-500 tabular-nums">
                              {m.projectName ? `${m.projectName} · ` : ''}
                              {m.category} · {m.docNumber}
                            </div>
                            <h3 className="text-sm font-bold text-slate-950">
                              {m.topic || '제목 미입력 회의록'}
                            </h3>
                          </div>
                          <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap shrink-0">
                            {m.groupwareStatus}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                          {summary.timeLabel && (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3 text-slate-400" />
                              {summary.timeLabel}
                            </span>
                          )}
                          {m.location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3 text-slate-400" />
                              {m.location}
                            </span>
                          )}
                          {m.author && <span>작성 {m.author}</span>}
                        </div>

                        {/* Attendee Summary by Company */}
                        <div className="border-t border-slate-200 pt-2 space-y-1">
                          <div className="text-[11px] font-semibold text-slate-700 flex items-center gap-1">
                            <Users className="h-3 w-3 text-slate-500" />
                            <span>참석자 정보 ({m.attendees.length}명)</span>
                          </div>
                          {companyGroups.length > 0 ? (
                            <div className="space-y-1 text-[11px] text-slate-700">
                              {companyGroups.map((g) => (
                                <div key={g.company}>
                                  <span className="font-semibold text-slate-900">
                                    {g.company}:
                                  </span>{' '}
                                  <span>{g.membersLine}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400">
                              등록된 참석자가 없습니다.
                            </div>
                          )}
                        </div>

                        {/* Key Content (Executive Summary + Takeaways + Discussions) */}
                        <div className="border-t border-slate-200 pt-2 space-y-1.5">
                          <div className="text-[11px] font-semibold text-slate-700">
                            주요 회의 내용
                          </div>
                          {m.executiveSummary && (
                            <p className="text-xs text-slate-800 leading-relaxed">
                              {m.executiveSummary}
                            </p>
                          )}
                          {m.keyTakeaways.length > 0 && (
                            <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-700">
                              {m.keyTakeaways.map((kt, idx) => (
                                <li key={idx}>{kt}</li>
                              ))}
                            </ul>
                          )}
                          {m.discussions.length > 0 && (
                            <div className="space-y-1 pt-1">
                              {m.discussions.slice(0, 4).map((d) => (
                                <div
                                  key={d.id}
                                  className={`text-[11px] leading-snug ${
                                    d.isCritical
                                      ? 'text-red-700 font-semibold'
                                      : 'text-slate-700'
                                  }`}
                                >
                                  <span className="tabular-nums mr-1">
                                    {d.order}.
                                  </span>
                                  <span>{d.text}</span>
                                  {d.status !== 'NONE' && (
                                    <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                                      [{d.status}]
                                    </span>
                                  )}
                                </div>
                              ))}
                              {m.discussions.length > 4 && (
                                <div className="text-[11px] text-slate-500">
                                  외 {m.discussions.length - 4}건 논의사항...
                                </div>
                              )}
                            </div>
                          )}
                          {!m.executiveSummary &&
                            m.keyTakeaways.length === 0 &&
                            m.discussions.length === 0 && (
                              <p className="text-[11px] text-slate-400">
                                아직 요약/논의사항이 입력되지 않았습니다.
                              </p>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200">
                          <button
                            type="button"
                            onClick={() => onSelectMeeting(m, 'mom')}
                            className="h-8 rounded-lg bg-blue-700 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                          >
                            공식 MOM 보기
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectMeeting(m, 'studio')}
                            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                          >
                            스튜디오 편집
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openScheduleFormForDate(selectedCell.dateIso, {
                                title: m.topic,
                                projectName: m.projectName || 'Sedms',
                                company: companyGroups[0]?.company || '',
                                attendees: m.attendees.map((a) => a.name),
                                linkedMeetingId: m.id,
                              })
                            }
                            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                          >
                            프로젝트 일정 연계
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {/* B. Project Schedules (Sedms) on Selected Date */}
              {selectedCell.schedules.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <FolderKanban className="h-3.5 w-3.5 text-amber-700" />
                    <span>
                      프로젝트 스케줄 ({selectedCell.schedules.length}건)
                    </span>
                  </div>

                  {selectedCell.schedules.map((sch) => {
                    const linkedMeeting = sch.linkedMeetingId
                      ? combinedMeetings.find((m) => m.id === sch.linkedMeetingId)
                      : undefined;
                    return (
                      <div
                        key={sch.id}
                        className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-[11px] font-semibold text-blue-700">
                              {sch.projectName} · {sch.phase}
                              {sch.timeLabel ? ` · ${sch.timeLabel}` : ''}
                            </div>
                            <div className="font-bold text-slate-900">
                              {sch.title}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onDeleteSchedule(sch.id)}
                            aria-label={`${sch.title} 스케줄 삭제`}
                            className="rounded-lg p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="text-[11px] text-slate-600">
                          {sch.ownerCompany && (
                            <span className="font-semibold text-slate-800 mr-1.5">
                              {sch.ownerCompany}
                            </span>
                          )}
                          <span>
                            참여: {sch.attendees.join(', ') || '미지정'}
                          </span>
                        </div>

                        {sch.notes && (
                          <p className="text-[11px] text-slate-500">
                            {sch.notes}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-0.5">
                            {SCHEDULE_STATUSES.map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() =>
                                  onUpdateSchedule(sch.id, { status: st })
                                }
                                className={`h-6 rounded-md px-2 text-[10px] font-semibold transition-colors ${
                                  sch.status === st
                                    ? st === '완료'
                                      ? 'bg-emerald-600 text-white'
                                      : st === '지연'
                                        ? 'bg-red-600 text-white'
                                        : st === '진행중'
                                          ? 'bg-amber-600 text-white'
                                          : 'bg-blue-700 text-white'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {st}
                              </button>
                            ))}
                          </div>

                          {linkedMeeting ? (
                            <button
                              type="button"
                              onClick={() =>
                                onSelectMeeting(linkedMeeting, 'mom')
                              }
                              className="h-7 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                            >
                              연결된 회의록 보기
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onStartMeetingFromSchedule(sch)}
                              className="h-7 rounded-lg bg-slate-900 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                            >
                              이 스케줄로 회의록 작성
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* C. Due Company To-Dos & Action Items on Selected Date */}
              {(selectedCell.dueTodos.length > 0 ||
                selectedCell.dueActions.length > 0) && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <ListTodo className="h-3.5 w-3.5 text-emerald-700" />
                    <span>
                      이 날짜 마감 To-Do · 회의 할일 (
                      {selectedCell.dueTodos.length +
                        selectedCell.dueActions.length}
                      건)
                    </span>
                  </div>

                  {selectedCell.dueTodos.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={t.completed}
                          onChange={() =>
                            onUpdateTodo(t.id, { completed: !t.completed })
                          }
                          className="h-4 w-4 rounded border-slate-300 text-blue-700"
                        />
                        <span
                          className={`truncate ${
                            t.completed
                              ? 'line-through text-slate-400'
                              : 'font-medium text-slate-900'
                          }`}
                        >
                          [{t.company}] {t.task}
                        </span>
                      </label>
                      <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                        {t.assignee}
                      </span>
                    </div>
                  ))}

                  {selectedCell.dueActions.map((da) => (
                    <div
                      key={`${da.meetingId}-${da.item.id}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">
                          [{da.item.company}] {da.item.task}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {da.meetingTopic} · {da.item.assignee}
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-amber-800 whitespace-nowrap shrink-0">
                        {da.item.status || '진행'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* 3. Per-Company To-Do Management Workspace */}
      <CompanyTodoBoard
        todos={filteredData.todos}
        knownCompanies={knownCompanies}
        meetings={combinedMeetings}
        schedules={schedules}
        directory={directory}
        activeMemo={activeMemo}
        defaultDateIso={selectedDateIso}
        projectFilter={projectFilter}
        onCreateTodo={onCreateTodo}
        onUpdateTodo={onUpdateTodo}
        onDeleteTodo={onDeleteTodo}
        onOpenEmailWithDraft={onOpenEmailWithDraft}
        onOpenBusinessCardModal={onOpenBusinessCardModal}
        onRunHomogenizationSync={onRunHomogenizationSync}
      />
    </div>
  );
};

