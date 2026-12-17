import type {
  Attendee,
  CompanyTodoItem,
  DirectoryContact,
  KeyActionItem,
  MeetingMemo,
  ProjectScheduleItem,
  ProjectScheduleStatus,
} from '../types/meeting.ts';
import {
  type FollowUpEmailDraft,
  type ScheduleAlarmInfo,
  computeScheduleAlarmInfo,
  groupAttendeesByCompany,
  pad2,
} from './momLogic.ts';

const KOREAN_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export function toIsoDateString(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(year, month - 1, day);
  return (
    check.getFullYear() === year &&
    check.getMonth() === month - 1 &&
    check.getDate() === day
  );
}

/**
 * Parses SGW meetingDateTime ("2026.11.22. (일) / 05:18 ~ 06:18"),
 * createdDate ("2026. 11. 22."), or ISO ("2026-11-22") into "YYYY-MM-DD".
 */
export function parseMeetingDateToIso(raw?: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  const match = /(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/.exec(
    trimmed
  );
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return null;

  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function extractMeetingTimeLabel(meetingDateTime?: string): string {
  const raw = (meetingDateTime || '').trim();
  if (!raw) return '';
  const rangeMatch = /(\d{1,2}:\d{2}\s*~\s*\d{1,2}:\d{2})/.exec(raw);
  if (rangeMatch) return rangeMatch[1].replace(/\s*~\s*/, ' ~ ');
  const singleMatch = /(\d{1,2}:\d{2})/.exec(raw);
  return singleMatch ? singleMatch[1] : '';
}

export function getMeetingDateIso(
  memo: Pick<MeetingMemo, 'meetingDateTime' | 'createdDate'>
): string | null {
  return (
    parseMeetingDateToIso(memo.meetingDateTime) ||
    parseMeetingDateToIso(memo.createdDate)
  );
}

export function formatKoreanDateHeader(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return isoDate;
  const dt = new Date(year, month - 1, day);
  return `${year}년 ${month}월 ${day}일 (${KOREAN_WEEKDAYS[dt.getDay()]})`;
}

export function formatMeetingDateFromIso(
  isoDate: string,
  timeRange = '10:00 ~ 11:00'
): { createdDate: string; meetingDateTime: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!match) {
    const now = new Date();
    const fallbackIso = toIsoDateString(now);
    return formatMeetingDateFromIso(fallbackIso, timeRange);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day);
  const weekday = KOREAN_WEEKDAYS[dt.getDay()];
  return {
    createdDate: `${year}. ${pad2(month)}. ${pad2(day)}.`,
    meetingDateTime: `${year}.${pad2(month)}.${pad2(day)}. (${weekday}) / ${timeRange}`,
  };
}

export interface MeetingCalendarSummary {
  dateIso: string | null;
  timeLabel: string;
  attendeeCount: number;
  attendeeNames: string[];
  companies: string[];
  attendeeSummaryLine: string;
  openCount: number;
  keyTakeawayCount: number;
}

export function summarizeMeetingForCalendar(
  memo: MeetingMemo
): MeetingCalendarSummary {
  const dateIso = getMeetingDateIso(memo);
  const timeLabel = extractMeetingTimeLabel(memo.meetingDateTime);
  const groups = groupAttendeesByCompany(memo.attendees);
  const companies = groups.map((g) => g.company);
  const attendeeNames = memo.attendees
    .map((a) => a.name.trim())
    .filter(Boolean);

  let attendeeSummaryLine = '참석자 미등록';
  if (attendeeNames.length > 0) {
    const firstNames = attendeeNames.slice(0, 2).join(', ');
    const extra = attendeeNames.length > 2 ? ` 외 ${attendeeNames.length - 2}명` : '';
    const companyLabel = companies.length > 0 ? `${companies.slice(0, 2).join('·')} · ` : '';
    attendeeSummaryLine = `${companyLabel}${firstNames}${extra}`;
  }

  return {
    dateIso,
    timeLabel,
    attendeeCount: memo.attendees.length,
    attendeeNames,
    companies,
    attendeeSummaryLine,
    openCount: memo.discussions.filter((d) => d.status === 'OPEN').length,
    keyTakeawayCount: memo.keyTakeaways.length,
  };
}

export function hasSubstantiveMeetingContent(memo: MeetingMemo): boolean {
  return Boolean(
    memo.topic.trim() ||
      memo.attendees.length > 0 ||
      memo.discussions.length > 0 ||
      memo.actionItems.length > 0 ||
      memo.executiveSummary.trim() ||
      memo.rawInputText.trim()
  );
}

/**
 * Combines saved SGW meetings with the currently active draft memo (if populated)
 * without duplicating records that share the same ID.
 */
export function mergeCalendarMeetings(
  savedMeetings: MeetingMemo[],
  activeMemo?: MeetingMemo | null
): MeetingMemo[] {
  const map = new Map<string, MeetingMemo>();
  for (const m of savedMeetings) {
    map.set(m.id, m);
  }
  if (activeMemo && (map.has(activeMemo.id) || hasSubstantiveMeetingContent(activeMemo))) {
    map.set(activeMemo.id, activeMemo);
  }
  return Array.from(map.values());
}

/**
 * Converts a ProjectScheduleItem ("누구와 어떤 프로젝트로") into structured MOM Attendees,
 * enriching details from the known bmail directory if matched by name.
 */
export function buildAttendeesFromSchedule(
  schedule: Pick<ProjectScheduleItem, 'attendees' | 'ownerCompany'>,
  directory: DirectoryContact[] = []
): Attendee[] {
  const defaultCompany = (schedule.ownerCompany || '').trim() || '외부/협력사';
  return schedule.attendees
    .map((rawName) => rawName.trim())
    .filter(Boolean)
    .map((name, idx) => {
      const matched = directory.find(
        (c) =>
          c.name.trim().toLowerCase() === name.toLowerCase() &&
          (!schedule.ownerCompany ||
            c.company.trim().toLowerCase() ===
              schedule.ownerCompany.trim().toLowerCase())
      ) || directory.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());

      if (matched) {
        return {
          id: `att-sch-${idx}-${Date.now()}`,
          name: matched.name,
          title: matched.title,
          company: matched.company,
          department: matched.department,
          phone: matched.phone,
          email: matched.email,
          isInternal: matched.isInternal,
        };
      }

      return {
        id: `att-sch-${idx}-${Date.now()}`,
        name,
        title: '',
        company: defaultCompany,
        email: '',
        isInternal: false,
      };
    });
}

export interface CalendarDueActionItem {
  meetingId: string;
  meetingTopic: string;
  projectName?: string;
  item: KeyActionItem;
}

export interface CalendarFilterOptions {
  projectFilter?: string; // 'ALL' or project name e.g. 'Sedms'
  attendeeQuery?: string;
  eventScope?: 'ALL' | 'MEETINGS' | 'SCHEDULES';
}

export function filterCalendarEvents(
  meetings: MeetingMemo[],
  schedules: ProjectScheduleItem[],
  options: CalendarFilterOptions = {},
  todos: CompanyTodoItem[] = []
): {
  meetings: MeetingMemo[];
  schedules: ProjectScheduleItem[];
  dueActions: CalendarDueActionItem[];
  todos: CompanyTodoItem[];
} {
  const projectFilter = (options.projectFilter || 'ALL').trim();
  const query = (options.attendeeQuery || '').trim().toLowerCase();
  const scope = options.eventScope || 'ALL';

  const filteredMeetings =
    scope === 'SCHEDULES'
      ? []
      : meetings.filter((m) => {
          if (
            projectFilter !== 'ALL' &&
            (m.projectName || '').trim().toLowerCase() !==
              projectFilter.toLowerCase()
          ) {
            return false;
          }
          if (!query) return true;
          const haystack = [
            m.topic,
            m.author,
            m.department,
            m.location,
            m.projectName || '',
            ...m.attendees.flatMap((a) => [a.name, a.company, a.title || '']),
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(query);
        });

  const filteredSchedules =
    scope === 'MEETINGS'
      ? []
      : schedules.filter((s) => {
          if (
            projectFilter !== 'ALL' &&
            (s.projectName || '').trim().toLowerCase() !==
              projectFilter.toLowerCase()
          ) {
            return false;
          }
          if (!query) return true;
          const haystack = [
            s.title,
            s.phase,
            s.projectName,
            s.ownerCompany || '',
            s.notes || '',
            ...s.attendees,
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(query);
        });

  const filteredTodos =
    scope === 'MEETINGS'
      ? []
      : todos.filter((t) => {
          if (
            projectFilter !== 'ALL' &&
            (t.projectName || '').trim().toLowerCase() !==
              projectFilter.toLowerCase()
          ) {
            return false;
          }
          if (!query) return true;
          const haystack = `${t.company} ${t.projectName} ${t.task} ${t.assignee}`.toLowerCase();
          return haystack.includes(query);
        });

  const dueActions: CalendarDueActionItem[] = [];
  if (scope !== 'SCHEDULES') {
    for (const m of filteredMeetings) {
      for (const item of m.actionItems) {
        const dueIso = parseMeetingDateToIso(item.dueDate);
        if (!dueIso) continue;
        if (query) {
          const actionHaystack = `${item.task} ${item.assignee} ${item.company} ${m.topic}`.toLowerCase();
          if (!actionHaystack.includes(query)) continue;
        }
        dueActions.push({
          meetingId: m.id,
          meetingTopic: m.topic || '제목 미입력 회의록',
          projectName: m.projectName,
          item: { ...item, dueDate: dueIso },
        });
      }
    }
  }

  return {
    meetings: filteredMeetings,
    schedules: filteredSchedules,
    dueActions,
    todos: filteredTodos,
  };
}

export interface CompanyTodoGroup {
  company: string;
  totalCount: number;
  completedCount: number;
  pendingCount: number;
  items: CompanyTodoItem[];
}

export function groupTodosByCompany(
  todos: CompanyTodoItem[]
): CompanyTodoGroup[] {
  const buckets = new Map<string, CompanyTodoItem[]>();
  for (const item of todos) {
    const company = (item.company || '').trim() || '기타 소속';
    const list = buckets.get(company) || [];
    list.push(item);
    buckets.set(company, list);
  }

  const priorityRank = { 긴급: 0, 높음: 1, 보통: 2 } as const;

  return Array.from(buckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0], 'ko'))
    .map(([company, items]) => {
      const sorted = items.slice().sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        const dateCmp = (a.dueDate || '9999-99-99').localeCompare(
          b.dueDate || '9999-99-99'
        );
        if (dateCmp !== 0) return dateCmp;
        return priorityRank[a.priority] - priorityRank[b.priority];
      });
      const completedCount = sorted.filter((i) => i.completed).length;
      return {
        company,
        totalCount: sorted.length,
        completedCount,
        pendingCount: sorted.length - completedCount,
        items: sorted,
      };
    });
}

export interface CalendarDayCell {
  dateIso: string;
  dayNumber: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  dayOfWeek: number; // 0 (Sun) .. 6 (Sat)
  meetings: MeetingMemo[];
  schedules: ProjectScheduleItem[];
  dueActions: CalendarDueActionItem[];
  dueTodos: CompanyTodoItem[];
  uniqueAttendees: string[];
  uniqueCompanies: string[];
  totalItemCount: number;
}

export function buildMonthCalendarGrid(
  year: number,
  month1Based: number,
  data: {
    meetings: MeetingMemo[];
    schedules: ProjectScheduleItem[];
    dueActions?: CalendarDueActionItem[];
    todos?: CompanyTodoItem[];
    todayIso?: string;
  }
): CalendarDayCell[] {
  const firstDayOfMonth = new Date(year, month1Based - 1, 1);
  const firstWeekday = firstDayOfMonth.getDay(); // 0 = Sunday
  const daysInMonth = new Date(year, month1Based, 0).getDate();
  const totalSlots = firstWeekday + daysInMonth > 35 ? 42 : 35;

  const gridStartDate = new Date(year, month1Based - 1, 1 - firstWeekday);
  const todayIso = data.todayIso || toIsoDateString(new Date());

  const meetingsByDate = new Map<string, MeetingMemo[]>();
  for (const m of data.meetings) {
    const iso = getMeetingDateIso(m);
    if (!iso) continue;
    const list = meetingsByDate.get(iso) || [];
    list.push(m);
    meetingsByDate.set(iso, list);
  }

  const schedulesByDate = new Map<string, ProjectScheduleItem[]>();
  for (const s of data.schedules) {
    const iso = parseMeetingDateToIso(s.date);
    if (!iso) continue;
    const list = schedulesByDate.get(iso) || [];
    list.push(s);
    schedulesByDate.set(iso, list);
  }

  const dueByDate = new Map<string, CalendarDueActionItem[]>();
  for (const d of data.dueActions || []) {
    const iso = parseMeetingDateToIso(d.item.dueDate);
    if (!iso) continue;
    const list = dueByDate.get(iso) || [];
    list.push(d);
    dueByDate.set(iso, list);
  }

  const todosByDate = new Map<string, CompanyTodoItem[]>();
  for (const t of data.todos || []) {
    const iso = parseMeetingDateToIso(t.dueDate);
    if (!iso) continue;
    const list = todosByDate.get(iso) || [];
    list.push(t);
    todosByDate.set(iso, list);
  }

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < totalSlots; i += 1) {
    const cellDate = new Date(
      gridStartDate.getFullYear(),
      gridStartDate.getMonth(),
      gridStartDate.getDate() + i
    );
    const dateIso = toIsoDateString(cellDate);
    const isCurrentMonth =
      cellDate.getFullYear() === year && cellDate.getMonth() + 1 === month1Based;

    const dayMeetings = (meetingsByDate.get(dateIso) || []).slice().sort((a, b) =>
      extractMeetingTimeLabel(a.meetingDateTime).localeCompare(
        extractMeetingTimeLabel(b.meetingDateTime)
      )
    );
    const daySchedules = (schedulesByDate.get(dateIso) || []).slice().sort((a, b) =>
      (a.timeLabel || '').localeCompare(b.timeLabel || '')
    );
    const dayDueActions = dueByDate.get(dateIso) || [];
    const dayDueTodos = todosByDate.get(dateIso) || [];

    const attendeeSet = new Set<string>();
    const companySet = new Set<string>();

    for (const m of dayMeetings) {
      for (const a of m.attendees) {
        if (a.name.trim()) attendeeSet.add(a.name.trim());
        if (a.company.trim()) companySet.add(a.company.trim());
      }
    }
    for (const s of daySchedules) {
      for (const person of s.attendees) {
        if (person.trim()) attendeeSet.add(person.trim());
      }
      if (s.ownerCompany?.trim()) companySet.add(s.ownerCompany.trim());
    }
    for (const t of dayDueTodos) {
      if (t.assignee.trim()) attendeeSet.add(t.assignee.trim());
      if (t.company.trim()) companySet.add(t.company.trim());
    }

    cells.push({
      dateIso,
      dayNumber: cellDate.getDate(),
      isCurrentMonth,
      isToday: dateIso === todayIso,
      dayOfWeek: cellDate.getDay(),
      meetings: dayMeetings,
      schedules: daySchedules,
      dueActions: dayDueActions,
      dueTodos: dayDueTodos,
      uniqueAttendees: Array.from(attendeeSet),
      uniqueCompanies: Array.from(companySet),
      totalItemCount:
        dayMeetings.length +
        daySchedules.length +
        dayDueActions.length +
        dayDueTodos.length,
    });
  }

  return cells;
}

export interface CalendarMonthMetrics {
  meetingCount: number;
  scheduleCount: number;
  completedScheduleCount: number;
  delayedScheduleCount: number;
  dueActionCount: number;
  dueTodoCount: number;
  uniqueAttendeeCount: number;
}

export function summarizeCalendarMonthMetrics(
  cells: CalendarDayCell[]
): CalendarMonthMetrics {
  let meetingCount = 0;
  let scheduleCount = 0;
  let completedScheduleCount = 0;
  let delayedScheduleCount = 0;
  let dueActionCount = 0;
  let dueTodoCount = 0;
  const attendeeSet = new Set<string>();

  for (const cell of cells) {
    if (!cell.isCurrentMonth) continue;
    meetingCount += cell.meetings.length;
    scheduleCount += cell.schedules.length;
    dueActionCount += cell.dueActions.length;
    dueTodoCount += cell.dueTodos.length;
    for (const s of cell.schedules) {
      if (s.status === '완료') completedScheduleCount += 1;
      if (s.status === '지연') delayedScheduleCount += 1;
    }
    for (const name of cell.uniqueAttendees) {
      attendeeSet.add(name);
    }
  }

  return {
    meetingCount,
    scheduleCount,
    completedScheduleCount,
    delayedScheduleCount,
    dueActionCount,
    dueTodoCount,
    uniqueAttendeeCount: attendeeSet.size,
  };
}

export function cycleProjectScheduleStatus(
  status: ProjectScheduleStatus
): ProjectScheduleStatus {
  if (status === '예정') return '진행중';
  if (status === '진행중') return '완료';
  if (status === '완료') return '예정';
  return '진행중';
}

export interface PendingTodoReportItem {
  todo: CompanyTodoItem;
  normalizedDueDate: string;
  alarmInfo: ScheduleAlarmInfo;
}

export interface PendingTodoAssigneeGroup {
  assignee: string;
  totalPendingCount: number;
  earliestDueDate: string;
  earliestAlarmInfo: ScheduleAlarmInfo;
  items: PendingTodoReportItem[];
}

export interface PendingTodoCompanySummaryGroup {
  company: string;
  totalPendingCount: number;
  earliestDueDate: string;
  earliestAlarmInfo: ScheduleAlarmInfo;
  overdueCount: number;
  imminentCount: number;
  assignees: PendingTodoAssigneeGroup[];
}

export interface PendingTodoTextReportResult {
  generatedDateIso: string;
  scopeLabel: string;
  totalPendingCount: number;
  companyCount: number;
  assigneeCount: number;
  overdueCount: number;
  imminentCount: number;
  groups: PendingTodoCompanySummaryGroup[];
  reportText: string;
}

const TODO_PRIORITY_RANK: Record<'긴급' | '높음' | '보통', number> = {
  긴급: 0,
  높음: 1,
  보통: 2,
};

function compareNormalizedDueDates(aDate: string, bDate: string): number {
  const aValid = Boolean(parseMeetingDateToIso(aDate));
  const bValid = Boolean(parseMeetingDateToIso(bDate));
  if (aValid && bValid) return aDate.localeCompare(bDate);
  if (aValid && !bValid) return -1;
  if (!aValid && bValid) return 1;
  return 0;
}

function comparePendingTodoReportItems(
  a: PendingTodoReportItem,
  b: PendingTodoReportItem
): number {
  const dateCmp = compareNormalizedDueDates(
    a.normalizedDueDate,
    b.normalizedDueDate
  );
  if (dateCmp !== 0) return dateCmp;

  const prioCmp =
    (TODO_PRIORITY_RANK[a.todo.priority] ?? 2) -
    (TODO_PRIORITY_RANK[b.todo.priority] ?? 2);
  if (prioCmp !== 0) return prioCmp;

  return (a.todo.task || '').localeCompare(b.todo.task || '', 'ko');
}

export function buildPendingTodosSummaryReport(
  todos: CompanyTodoItem[],
  options?: {
    scopeLabel?: string;
    referenceDate?: Date;
  }
): PendingTodoTextReportResult {
  const referenceDate = options?.referenceDate || new Date();
  const generatedDateIso = toIsoDateString(referenceDate);
  const scopeLabel = (options?.scopeLabel || '').trim() || '전체 미완료 To-Do';

  const pendingTodos = todos.filter((t) => !t.completed);
  if (pendingTodos.length === 0) {
    return {
      generatedDateIso,
      scopeLabel,
      totalPendingCount: 0,
      companyCount: 0,
      assigneeCount: 0,
      overdueCount: 0,
      imminentCount: 0,
      groups: [],
      reportText: [
        '[SGW 미완료 To-Do 회사·담당자별 요약 리포트]',
        `기준일: ${generatedDateIso} · 범위: ${scopeLabel}`,
        '총괄: 미완료 0건 (현재 모든 To-Do 항목이 완료되었습니다.)',
      ].join('\n'),
    };
  }

  const companyBuckets = new Map<string, Map<string, PendingTodoReportItem[]>>();
  let totalOverdueCount = 0;
  let totalImminentCount = 0;

  for (const todo of pendingTodos) {
    const company = (todo.company || '').trim() || '기타 소속';
    const assignee = (todo.assignee || '').trim() || '담당자 미지정';
    const normalizedDueDate =
      parseMeetingDateToIso(todo.dueDate) || (todo.dueDate || '').trim() || '미정';
    const alarmInfo = computeScheduleAlarmInfo(
      normalizedDueDate,
      '진행',
      true,
      referenceDate
    );

    if (alarmInfo.urgency === '기한초과') totalOverdueCount += 1;
    if (alarmInfo.urgency === '오늘마감' || alarmInfo.urgency === '임박') {
      totalImminentCount += 1;
    }

    let assigneeMap = companyBuckets.get(company);
    if (!assigneeMap) {
      assigneeMap = new Map<string, PendingTodoReportItem[]>();
      companyBuckets.set(company, assigneeMap);
    }
    const list = assigneeMap.get(assignee) || [];
    list.push({
      todo,
      normalizedDueDate,
      alarmInfo,
    });
    assigneeMap.set(assignee, list);
  }

  let totalAssigneeCount = 0;
  const companyGroups: PendingTodoCompanySummaryGroup[] = Array.from(
    companyBuckets.entries()
  )
    .map(([company, assigneeMap]) => {
      const assignees: PendingTodoAssigneeGroup[] = Array.from(
        assigneeMap.entries()
      )
        .map(([assignee, rawItems]) => {
          const items = rawItems.slice().sort(comparePendingTodoReportItems);
          const first = items[0];
          return {
            assignee,
            totalPendingCount: items.length,
            earliestDueDate: first.normalizedDueDate,
            earliestAlarmInfo: first.alarmInfo,
            items,
          };
        })
        .sort((a, b) => {
          const dateCmp = compareNormalizedDueDates(
            a.earliestDueDate,
            b.earliestDueDate
          );
          if (dateCmp !== 0) return dateCmp;
          return a.assignee.localeCompare(b.assignee, 'ko');
        });

      totalAssigneeCount += assignees.length;

      const allCompanyItems = assignees
        .flatMap((g) => g.items)
        .sort(comparePendingTodoReportItems);
      const earliestItem = allCompanyItems[0];
      const overdueCount = allCompanyItems.filter(
        (i) => i.alarmInfo.urgency === '기한초과'
      ).length;
      const imminentCount = allCompanyItems.filter(
        (i) =>
          i.alarmInfo.urgency === '오늘마감' || i.alarmInfo.urgency === '임박'
      ).length;

      return {
        company,
        totalPendingCount: allCompanyItems.length,
        earliestDueDate: earliestItem.normalizedDueDate,
        earliestAlarmInfo: earliestItem.alarmInfo,
        overdueCount,
        imminentCount,
        assignees,
      };
    })
    .sort((a, b) => {
      const dateCmp = compareNormalizedDueDates(
        a.earliestDueDate,
        b.earliestDueDate
      );
      if (dateCmp !== 0) return dateCmp;
      return a.company.localeCompare(b.company, 'ko');
    });

  const lines: string[] = [
    '[SGW 미완료 To-Do 회사·담당자별 요약 리포트]',
    `기준일: ${generatedDateIso} · 범위: ${scopeLabel}`,
    `총괄: 미완료 ${pendingTodos.length}건 · ${companyGroups.length}개 회사 · ${totalAssigneeCount}명 담당 (기한초과 ${totalOverdueCount}건 / 당일·임박 ${totalImminentCount}건)`,
    '',
  ];

  companyGroups.forEach((companyGroup, companyIdx) => {
    lines.push(
      `${companyIdx + 1}. ${companyGroup.company} (미완료 ${
        companyGroup.totalPendingCount
      }건 · 최우선 마감 ${companyGroup.earliestDueDate} [${
        companyGroup.earliestAlarmInfo.dDayLabel
      }])`
    );

    companyGroup.assignees.forEach((assigneeGroup) => {
      lines.push(
        `  [담당: ${assigneeGroup.assignee} · ${assigneeGroup.totalPendingCount}건]`
      );
      assigneeGroup.items.forEach((entry) => {
        const proj = entry.todo.projectName?.trim() || 'Sedms';
        lines.push(
          `    - [${entry.alarmInfo.dDayLabel} | ${entry.todo.priority}] ${entry.todo.task} (마감: ${entry.normalizedDueDate} · 프로젝트: ${proj})`
        );
      });
    });

    if (companyIdx < companyGroups.length - 1) {
      lines.push('');
    }
  });

  return {
    generatedDateIso,
    scopeLabel,
    totalPendingCount: pendingTodos.length,
    companyCount: companyGroups.length,
    assigneeCount: totalAssigneeCount,
    overdueCount: totalOverdueCount,
    imminentCount: totalImminentCount,
    groups: companyGroups,
    reportText: lines.join('\n'),
  };
}

function findContactEmailInDirectoryAndMeetings(
  name: string,
  company: string,
  directory: DirectoryContact[],
  meetings: MeetingMemo[] = []
): { toEmail: string; companyEmails: string[]; internalCc: string[] } {
  const normName = name.trim().toLowerCase();
  const normComp = company.trim().toLowerCase();

  const exactDir = directory.find(
    (c) =>
      c.email?.trim() &&
      c.name.trim().toLowerCase() === normName &&
      (!normComp || c.company.trim().toLowerCase() === normComp)
  );
  const nameDir = !exactDir
    ? directory.find(
        (c) => c.email?.trim() && c.name.trim().toLowerCase() === normName
      )
    : undefined;

  let matchedAttendeeEmail = '';
  for (const m of meetings) {
    for (const att of m.attendees) {
      if (
        att.email?.trim() &&
        att.name.trim().toLowerCase() === normName &&
        (!normComp || att.company.trim().toLowerCase() === normComp)
      ) {
        matchedAttendeeEmail = att.email.trim();
        break;
      }
    }
    if (matchedAttendeeEmail) break;
  }

  const companyDirEmails = directory
    .filter(
      (c) =>
        c.email?.trim() &&
        normComp &&
        c.company.trim().toLowerCase() === normComp
    )
    .map((c) => c.email.trim());

  const toEmail =
    exactDir?.email.trim() ||
    nameDir?.email.trim() ||
    matchedAttendeeEmail ||
    companyDirEmails[0] ||
    '';

  const internalCc = Array.from(
    new Set(
      directory
        .filter((c) => c.isInternal && c.email?.trim() && c.email.trim() !== toEmail)
        .map((c) => c.email.trim())
    )
  );

  return {
    toEmail,
    companyEmails: Array.from(new Set(companyDirEmails)),
    internalCc,
  };
}

export function buildTodoEmailDraft(params: {
  todo: CompanyTodoItem;
  directory: DirectoryContact[];
  meetings?: MeetingMemo[];
  authorName?: string;
  department?: string;
  referenceDate?: Date;
}): FollowUpEmailDraft {
  const { todo, directory, meetings = [], referenceDate } = params;
  const alarm = computeScheduleAlarmInfo(
    todo.dueDate,
    todo.completed ? '완료' : '진행',
    true,
    referenceDate
  );
  const resolved = findContactEmailInDirectoryAndMeetings(
    todo.assignee,
    todo.company,
    directory,
    meetings
  );

  const isUrgent = alarm.urgency === '기한초과' || alarm.urgency === '오늘마감';
  const subject = `[SGW To-Do ${isUrgent ? '긴급확인·독촉' : '진행확인'}] ${todo.company} · ${todo.projectName || 'Sedms'} — ${todo.task} (${todo.dueDate})`;

  const senderName = (params.authorName || '').trim() || '담당자';
  const senderDept = (params.department || '').trim() || 'SGW 스마트 그룹웨어';

  const body = `수신: ${todo.company} ${todo.assignee} 님

안녕하세요, ${senderName} (${senderDept})입니다.
프로젝트(${todo.projectName || 'Sedms'}) 관련 미완료 To-Do 항목의 진행 현황 확인 및 회신을 요청드립니다.

[요청 To-Do 내역]
- 담당 회사 / 담당자: ${todo.company} · ${todo.assignee}
- 프로젝트: ${todo.projectName || 'Sedms'}
- 과업 내용: ${todo.task}
- 마감 기한: ${todo.dueDate} (${alarm.dDayLabel})
- 우선순위: ${todo.priority}

기한 내 처리 결과 또는 예상 일정을 본 메일로 회신 부탁드립니다.
감사합니다.

${senderName} 드림`;

  return {
    to: resolved.toEmail,
    cc: resolved.internalCc.join(', '),
    subject,
    body,
    dispatchType: isUrgent ? '리마인드' : '재반송·확인요청',
  };
}

export function buildPendingTodosReportEmailDraft(params: {
  report: PendingTodoTextReportResult;
  todos: CompanyTodoItem[];
  directory: DirectoryContact[];
  meetings?: MeetingMemo[];
  companyFilter?: string;
  authorName?: string;
  department?: string;
}): FollowUpEmailDraft {
  const { report, todos, directory, meetings = [], companyFilter } = params;
  const pendingTodos = todos.filter((t) => {
    if (t.completed) return false;
    if (
      companyFilter &&
      companyFilter !== 'ALL' &&
      t.company.trim() !== companyFilter
    ) {
      return false;
    }
    return true;
  });

  const externalRecipients = new Set<string>();
  const internalRecipients = new Set<string>();

  for (const todo of pendingTodos) {
    const res = findContactEmailInDirectoryAndMeetings(
      todo.assignee,
      todo.company,
      directory,
      meetings
    );
    if (res.toEmail) {
      const contact = directory.find(
        (c) => c.email.trim().toLowerCase() === res.toEmail.toLowerCase()
      );
      if (contact?.isInternal) internalRecipients.add(res.toEmail);
      else externalRecipients.add(res.toEmail);
    }
    for (const email of res.companyEmails) {
      const contact = directory.find(
        (c) => c.email.trim().toLowerCase() === email.toLowerCase()
      );
      if (contact?.isInternal) internalRecipients.add(email);
      else externalRecipients.add(email);
    }
  }

  for (const c of directory) {
    if (c.isInternal && c.email?.trim()) {
      internalRecipients.add(c.email.trim());
    }
  }

  const toList =
    externalRecipients.size > 0
      ? Array.from(externalRecipients)
      : Array.from(internalRecipients);
  const toLower = new Set(toList.map((e) => e.toLowerCase()));
  const ccList = Array.from(internalRecipients).filter(
    (e) => !toLower.has(e.toLowerCase())
  );

  const scopeTitle =
    companyFilter && companyFilter !== 'ALL'
      ? companyFilter
      : report.scopeLabel || '전체 회사·담당자별';

  const senderName = (params.authorName || '').trim() || '담당자';
  const senderDept = (params.department || '').trim() || 'SGW 스마트 그룹웨어';

  return {
    to: toList.join(', '),
    cc: ccList.join(', '),
    subject: `[SGW 미완료 To-Do 요약 리포트] ${scopeTitle} (${report.totalPendingCount}건 · ${report.generatedDateIso})`,
    body: `수신 제위,\n\n현재 기준 미완료된 To-Do 항목을 회사·담당자별 기한 임박순으로 정리하여 공유드립니다.\n\n${report.reportText}\n\n각 담당자께서는 기한 내 처리 결과를 회신 부탁드립니다.\n감사합니다.\n\n${senderName} (${senderDept}) 드림`,
    dispatchType: '재반송·확인요청',
  };
}

export interface CompanyProjectTopicSummary {
  key: string;
  company: string;
  projectName: string;
  systemLinkLabel: 'WWDMS 연동' | 'Sedms 연동' | 'SGW 표준';
  topics: string[];
  discussionThemes: string[];
  meetingCount: number;
  scheduleCount: number;
  pendingTodoCount: number;
  urgentTodoCount: number;
  completedTodoCount: number;
  assignees: string[];
  matchedEmailCount: number;
  missingEmailContacts: Array<{ name: string; company: string }>;
}

function classifyProjectSystemLink(
  projectName: string
): 'WWDMS 연동' | 'Sedms 연동' | 'SGW 표준' {
  const norm = projectName.trim().toLowerCase();
  if (norm.includes('wwdms')) return 'WWDMS 연동';
  if (norm.includes('sedms')) return 'Sedms 연동';
  return 'SGW 표준';
}

export function buildCompanyProjectTopicMatrix(params: {
  meetings: MeetingMemo[];
  schedules: ProjectScheduleItem[];
  todos: CompanyTodoItem[];
  directory: DirectoryContact[];
  referenceDate?: Date;
}): CompanyProjectTopicSummary[] {
  const { meetings, schedules, todos, directory, referenceDate } = params;

  type MutableEntry = {
    company: string;
    projectName: string;
    topics: Set<string>;
    discussionThemes: Set<string>;
    meetingIds: Set<string>;
    scheduleIds: Set<string>;
    pendingTodoCount: number;
    urgentTodoCount: number;
    completedTodoCount: number;
    personNames: Set<string>;
  };

  const buckets = new Map<string, MutableEntry>();

  const ensureBucket = (rawCompany: string, rawProject: string): MutableEntry => {
    const company = rawCompany.trim() || '미지정';
    const projectName = rawProject.trim() || 'Sedms';
    const key = `${company.toLowerCase()}||${projectName.toLowerCase()}`;
    let existing = buckets.get(key);
    if (!existing) {
      existing = {
        company,
        projectName,
        topics: new Set<string>(),
        discussionThemes: new Set<string>(),
        meetingIds: new Set<string>(),
        scheduleIds: new Set<string>(),
        pendingTodoCount: 0,
        urgentTodoCount: 0,
        completedTodoCount: 0,
        personNames: new Set<string>(),
      };
      buckets.set(key, existing);
    }
    return existing;
  };

  for (const m of meetings) {
    const proj = (m.projectName || '').trim() || 'Sedms';
    const companiesInMeeting = new Set<string>();
    for (const att of m.attendees) {
      if (att.company?.trim()) companiesInMeeting.add(att.company.trim());
    }
    for (const act of m.actionItems) {
      if (act.company?.trim() && act.company.trim() !== '미지정') {
        companiesInMeeting.add(act.company.trim());
      }
    }
    if (companiesInMeeting.size === 0 && m.organizationName?.trim()) {
      companiesInMeeting.add(m.organizationName.trim());
    }

    for (const comp of companiesInMeeting) {
      const bucket = ensureBucket(comp, proj);
      bucket.meetingIds.add(m.id);
      if (m.topic?.trim()) bucket.topics.add(m.topic.trim());
      for (const att of m.attendees) {
        if (att.company.trim().toLowerCase() === comp.toLowerCase() && att.name.trim()) {
          bucket.personNames.add(att.name.trim());
        }
      }
      for (const disc of m.discussions) {
        if (
          disc.text?.trim() &&
          (!disc.ownerCompany ||
            disc.ownerCompany.trim().toLowerCase() === comp.toLowerCase())
        ) {
          bucket.discussionThemes.add(disc.text.trim());
        }
      }
    }
  }

  for (const s of schedules) {
    const proj = (s.projectName || '').trim() || 'Sedms';
    const comp = (s.ownerCompany || '').trim();
    if (!comp) continue;
    const bucket = ensureBucket(comp, proj);
    bucket.scheduleIds.add(s.id);
    if (s.title?.trim()) bucket.topics.add(s.title.trim());
    for (const rawPerson of s.attendees) {
      const person = rawPerson.trim();
      if (!person) continue;
      const dirMatch = directory.find(
        (c) =>
          c.name.trim().toLowerCase() === person.toLowerCase() ||
          (c.company &&
            person.toLowerCase().includes(c.company.trim().toLowerCase()) &&
            person.toLowerCase().includes(c.name.trim().toLowerCase()))
      );
      if (
        dirMatch &&
        dirMatch.company.trim() &&
        dirMatch.company.trim().toLowerCase() !== comp.toLowerCase()
      ) {
        const dirBucket = ensureBucket(dirMatch.company, proj);
        dirBucket.scheduleIds.add(s.id);
        if (s.title?.trim()) dirBucket.topics.add(s.title.trim());
        dirBucket.personNames.add(dirMatch.name.trim());
      } else {
        bucket.personNames.add(dirMatch ? dirMatch.name.trim() : person);
      }
    }
  }

  for (const t of todos) {
    const comp = (t.company || '').trim() || '기타 소속';
    const proj = (t.projectName || '').trim() || 'Sedms';
    const bucket = ensureBucket(comp, proj);
    if (t.assignee?.trim() && t.assignee.trim() !== '담당자') {
      bucket.personNames.add(t.assignee.trim());
    }
    if (t.task?.trim()) {
      bucket.discussionThemes.add(t.task.trim());
    }
    if (t.completed) {
      bucket.completedTodoCount += 1;
    } else {
      bucket.pendingTodoCount += 1;
      const alarm = computeScheduleAlarmInfo(
        t.dueDate,
        '진행',
        true,
        referenceDate
      );
      if (alarm.urgency === '기한초과' || alarm.urgency === '오늘마감') {
        bucket.urgentTodoCount += 1;
      }
    }
  }

  const results: CompanyProjectTopicSummary[] = [];
  for (const [key, b] of buckets.entries()) {
    const assignees = Array.from(b.personNames);
    const missingEmailContacts: Array<{ name: string; company: string }> = [];
    let matchedEmailCount = 0;

    for (const personName of assignees) {
      const resolved = findContactEmailInDirectoryAndMeetings(
        personName,
        b.company,
        directory,
        meetings
      );
      const hasDirectPersonEmail =
        directory.some(
          (c) =>
            c.email?.trim() &&
            c.name.trim().toLowerCase() === personName.toLowerCase() &&
            (c.company.trim().toLowerCase() === b.company.toLowerCase() ||
              c.isInternal)
        ) ||
        meetings.some((m) =>
          m.attendees.some(
            (a) =>
              a.email?.trim() &&
              a.name.trim().toLowerCase() === personName.toLowerCase() &&
              a.company.trim().toLowerCase() === b.company.toLowerCase()
          )
        );

      if (hasDirectPersonEmail) {
        matchedEmailCount += 1;
      } else if (!resolved.toEmail || !hasDirectPersonEmail) {
        missingEmailContacts.push({ name: personName, company: b.company });
      }
    }

    results.push({
      key,
      company: b.company,
      projectName: b.projectName,
      systemLinkLabel: classifyProjectSystemLink(b.projectName),
      topics: Array.from(b.topics).slice(0, 4),
      discussionThemes: Array.from(b.discussionThemes).slice(0, 4),
      meetingCount: b.meetingIds.size,
      scheduleCount: b.scheduleIds.size,
      pendingTodoCount: b.pendingTodoCount,
      urgentTodoCount: b.urgentTodoCount,
      completedTodoCount: b.completedTodoCount,
      assignees,
      matchedEmailCount,
      missingEmailContacts,
    });
  }

  return results.sort((a, b) => {
    if (a.urgentTodoCount !== b.urgentTodoCount) {
      return b.urgentTodoCount - a.urgentTodoCount;
    }
    if (a.pendingTodoCount !== b.pendingTodoCount) {
      return b.pendingTodoCount - a.pendingTodoCount;
    }
    const compCmp = a.company.localeCompare(b.company, 'ko');
    if (compCmp !== 0) return compCmp;
    return a.projectName.localeCompare(b.projectName, 'ko');
  });
}

export interface HomogenizationIssue {
  id: string;
  severity: 'warning' | 'info';
  category: 'SGW 등록' | '캘린더 연계' | 'To-Do 동기화' | 'bmail 주소록';
  title: string;
  detail: string;
  actionType: 'SYNC_ALL' | 'REGISTER_CARD';
  targetName?: string;
  targetCompany?: string;
}

export interface SgwHomogenizationAudit {
  totalChecks: number;
  syncedChecks: number;
  consistencyPercent: number;
  unregisteredMeetingsCount: number;
  unlinkedScheduleMeetingsCount: number;
  missingTodosFromActionsCount: number;
  statusMismatchTodos: Array<{
    todoId: string;
    task: string;
    expectedCompleted: boolean;
  }>;
  missingEmailContacts: Array<{ name: string; company: string }>;
  projectBreakdown: Array<{
    projectName: string;
    systemLinkLabel: 'WWDMS 연동' | 'Sedms 연동' | 'SGW 표준';
    meetingsCount: number;
    schedulesCount: number;
    pendingTodosCount: number;
  }>;
  issues: HomogenizationIssue[];
}

export function auditSgwWwdmsConsistency(params: {
  activeMemo?: MeetingMemo | null;
  meetings: MeetingMemo[];
  schedules: ProjectScheduleItem[];
  todos: CompanyTodoItem[];
  directory: DirectoryContact[];
}): SgwHomogenizationAudit {
  const { activeMemo, meetings, schedules, todos, directory } = params;
  const allMeetings = mergeCalendarMeetings(meetings, activeMemo);

  let totalChecks = 0;
  let syncedChecks = 0;
  const issues: HomogenizationIssue[] = [];

  let unregisteredMeetingsCount = 0;
  let unlinkedScheduleMeetingsCount = 0;
  let missingTodosFromActionsCount = 0;
  const statusMismatchTodos: SgwHomogenizationAudit['statusMismatchTodos'] = [];

  const todoByKey = new Map<string, CompanyTodoItem>();
  for (const t of todos) {
    const key = `${t.company.trim().toLowerCase()}|${t.task.trim().toLowerCase()}|${t.dueDate.trim()}`;
    todoByKey.set(key, t);
  }

  for (const m of allMeetings) {
    totalChecks += 1;
    if (m.groupwareStatus === '임시저장') {
      unregisteredMeetingsCount += 1;
      issues.push({
        id: `sgw-unreg-${m.id}`,
        severity: 'warning',
        category: 'SGW 등록',
        title: `미등록 회의록: ${m.topic || m.docNumber}`,
        detail: `${m.projectName || 'Sedms'} 프로젝트 회의록이 아직 SGW 그룹웨어에 등록되지 않았습니다.`,
        actionType: 'SYNC_ALL',
      });
    } else {
      syncedChecks += 1;
    }

    totalChecks += 1;
    const hasLinkedSchedule = Boolean(
      m.linkedScheduleId && schedules.some((s) => s.id === m.linkedScheduleId)
    ) || schedules.some((s) => s.linkedMeetingId === m.id);
    if (!hasLinkedSchedule) {
      unlinkedScheduleMeetingsCount += 1;
      issues.push({
        id: `cal-unlink-${m.id}`,
        severity: 'info',
        category: '캘린더 연계',
        title: `캘린더 미연계 회의: ${m.topic || m.docNumber}`,
        detail: `${m.projectName || 'Sedms'} 일정이 프로젝트 캘린더에 아직 연결되지 않았습니다.`,
        actionType: 'SYNC_ALL',
      });
    } else {
      syncedChecks += 1;
    }

    for (const act of m.actionItems) {
      if (!act.task?.trim()) continue;
      totalChecks += 1;
      const key = `${(act.company || '미지정').trim().toLowerCase()}|${act.task.trim().toLowerCase()}|${(act.dueDate || '').trim()}`;
      const matchedTodo = todoByKey.get(key);
      if (!matchedTodo) {
        missingTodosFromActionsCount += 1;
        issues.push({
          id: `todo-miss-${m.id}-${act.id}`,
          severity: 'warning',
          category: 'To-Do 동기화',
          title: `To-Do 미반영 과제: ${act.task}`,
          detail: `${act.company} (${act.assignee}) 실행 과제가 회사별 To-Do 보드에 누락되어 있습니다.`,
          actionType: 'SYNC_ALL',
        });
      } else {
        const expectedCompleted = act.status === '완료';
        if (matchedTodo.completed !== expectedCompleted) {
          statusMismatchTodos.push({
            todoId: matchedTodo.id,
            task: matchedTodo.task,
            expectedCompleted,
          });
          issues.push({
            id: `todo-mismatch-${matchedTodo.id}`,
            severity: 'warning',
            category: 'To-Do 동기화',
            title: `완료 상태 불일치: ${matchedTodo.task}`,
            detail: `SGW 회의록 상태(${act.status})와 To-Do 보드 완료 여부가 다릅니다.`,
            actionType: 'SYNC_ALL',
          });
        } else {
          syncedChecks += 1;
        }
      }
    }
  }

  // Check bmail directory coverage for To-Do assignees & active attendees
  const checkedPersons = new Map<string, { name: string; company: string }>();
  for (const t of todos.filter((item) => !item.completed)) {
    const name = (t.assignee || '').trim();
    const company = (t.company || '').trim();
    if (!name || name === '담당자' || name === '담당자 미지정') continue;
    checkedPersons.set(`${company.toLowerCase()}|${name.toLowerCase()}`, {
      name,
      company: company || '기타 소속',
    });
  }
  for (const m of allMeetings) {
    for (const a of m.attendees) {
      const name = a.name.trim();
      const company = a.company.trim();
      if (!name || /^화자\s*\d*/.test(name)) continue;
      checkedPersons.set(`${company.toLowerCase()}|${name.toLowerCase()}`, {
        name,
        company: company || '기타 소속',
      });
    }
  }

  const missingEmailContacts: Array<{ name: string; company: string }> = [];
  for (const person of checkedPersons.values()) {
    totalChecks += 1;
    const hasEmail =
      directory.some(
        (c) =>
          c.email?.trim() &&
          c.name.trim().toLowerCase() === person.name.toLowerCase() &&
          c.company.trim().toLowerCase() === person.company.toLowerCase()
      ) ||
      allMeetings.some((m) =>
        m.attendees.some(
          (a) =>
            a.email?.trim() &&
            a.name.trim().toLowerCase() === person.name.toLowerCase() &&
            a.company.trim().toLowerCase() === person.company.toLowerCase()
        )
      );
    if (hasEmail) {
      syncedChecks += 1;
    } else {
      missingEmailContacts.push(person);
      issues.push({
        id: `bmail-miss-${person.company}-${person.name}`,
        severity: 'warning',
        category: 'bmail 주소록',
        title: `bmail 이메일 미등록: ${person.company} ${person.name}`,
        detail: `바로 메일 발송을 위해 명함 OCR 또는 주소록 등록으로 이메일을 연결하세요.`,
        actionType: 'REGISTER_CARD',
        targetName: person.name,
        targetCompany: person.company,
      });
    }
  }

  const projectMap = new Map<
    string,
    {
      projectName: string;
      meetingsCount: number;
      schedulesCount: number;
      pendingTodosCount: number;
    }
  >();
  const ensureProj = (rawName?: string) => {
    const name = (rawName || '').trim() || 'Sedms';
    const key = name.toLowerCase();
    let entry = projectMap.get(key);
    if (!entry) {
      entry = {
        projectName: name,
        meetingsCount: 0,
        schedulesCount: 0,
        pendingTodosCount: 0,
      };
      projectMap.set(key, entry);
    }
    return entry;
  };

  for (const m of allMeetings) ensureProj(m.projectName).meetingsCount += 1;
  for (const s of schedules) ensureProj(s.projectName).schedulesCount += 1;
  for (const t of todos) {
    if (!t.completed) ensureProj(t.projectName).pendingTodosCount += 1;
  }

  const projectBreakdown = Array.from(projectMap.values())
    .map((p) => ({
      ...p,
      systemLinkLabel: classifyProjectSystemLink(p.projectName),
    }))
    .sort((a, b) => a.projectName.localeCompare(b.projectName, 'ko'));

  const consistencyPercent =
    totalChecks === 0 ? 100 : Math.round((syncedChecks / totalChecks) * 100);

  return {
    totalChecks,
    syncedChecks,
    consistencyPercent,
    unregisteredMeetingsCount,
    unlinkedScheduleMeetingsCount,
    missingTodosFromActionsCount,
    statusMismatchTodos,
    missingEmailContacts,
    projectBreakdown,
    issues,
  };
}


