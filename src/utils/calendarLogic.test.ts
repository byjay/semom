import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  CompanyTodoItem,
  DirectoryContact,
  MeetingMemo,
  ProjectScheduleItem,
} from '../types/meeting';
import {
  auditSgwWwdmsConsistency,
  buildAttendeesFromSchedule,
  buildCompanyProjectTopicMatrix,
  buildMonthCalendarGrid,
  buildPendingTodosReportEmailDraft,
  buildPendingTodosSummaryReport,
  buildTodoEmailDraft,
  cycleProjectScheduleStatus,
  extractMeetingTimeLabel,
  filterCalendarEvents,
  formatKoreanDateHeader,
  formatMeetingDateFromIso,
  groupTodosByCompany,
  mergeCalendarMeetings,
  parseMeetingDateToIso,
  summarizeCalendarMonthMetrics,
  summarizeMeetingForCalendar,
} from './calendarLogic';

function makeMemo(overrides: Partial<MeetingMemo> = {}): MeetingMemo {
  return {
    id: 'm-1',
    docNumber: 'SGW-MOM-20261122-001',
    department: '개발본부',
    pageLabel: '1/1 페이지',
    author: '홍길동',
    createdDate: '2026. 11. 22.',
    meetingDateTime: '2026.11.22. (일) / 14:00 ~ 15:30',
    location: '본사 대회의실',
    topic: 'Sedms 통합 설계 점검 회의',
    category: '기술·설계미팅',
    groupwareStatus: 'SGW 등록완료',
    projectName: 'Sedms',
    attendees: [
      {
        id: 'a-1',
        name: '홍길동',
        title: '팀장',
        company: '알파테크',
        email: 'hong@alpha.example',
      },
      {
        id: 'a-2',
        name: '김영희',
        title: '수석',
        company: '베타솔루션',
        email: 'kim@beta.example',
      },
    ],
    speakers: [],
    transcript: [],
    rawInputText: '',
    executiveSummary: 'Sedms 도면 관리 연동 일정을 확정함.',
    keyTakeaways: ['API 명세 11월 말 동결', '테스트 일정 12월 첫째 주'],
    actionItems: [
      {
        id: 'act-1',
        task: '연동 스키마 검토서 전달',
        assignee: '김영희',
        company: '베타솔루션',
        dueDate: '2026-11-25',
        priority: '높음',
        status: '진행',
        alarmEnabled: true,
      },
    ],
    discussions: [
      {
        id: 'd-1',
        order: 1,
        text: 'Sedms 프로젝트 1차 마일스톤 일정 점검',
        status: 'OPEN',
        isCritical: true,
      },
    ],
    targetEmailDefault: 'kim@beta.example',
    ...overrides,
  };
}

function makeSchedule(
  overrides: Partial<ProjectScheduleItem> = {}
): ProjectScheduleItem {
  return {
    id: 'sch-1',
    projectName: 'Sedms',
    title: 'Sedms 도면 DB 마이그레이션 리허설',
    phase: '개발',
    date: '2026-11-22',
    timeLabel: '16:00 ~ 17:00',
    attendees: ['홍길동', '이민수'],
    ownerCompany: '알파테크',
    status: '진행중',
    notes: '스테이징 환경 점검',
    createdAt: '2026-11-21T00:00:00.000Z',
    ...overrides,
  };
}

function makeTodo(overrides: Partial<CompanyTodoItem> = {}): CompanyTodoItem {
  return {
    id: 'todo-1',
    company: '베타솔루션',
    projectName: 'Sedms',
    task: '인증 모듈 테스트 계정 발급',
    assignee: '김영희',
    dueDate: '2026-11-22',
    priority: '높음',
    completed: false,
    createdAt: '2026-11-21T00:00:00.000Z',
    ...overrides,
  };
}

test('parseMeetingDateToIso and extractMeetingTimeLabel parse SGW date formats accurately', () => {
  assert.equal(
    parseMeetingDateToIso('2026.11.22. (일) / 14:00 ~ 15:30'),
    '2026-11-22'
  );
  assert.equal(parseMeetingDateToIso('2026. 11. 5.'), '2026-11-05');
  assert.equal(parseMeetingDateToIso('2026-12-01'), '2026-12-01');
  assert.equal(parseMeetingDateToIso('2026-02-30'), null);
  assert.equal(parseMeetingDateToIso('날짜없음'), null);

  assert.equal(
    extractMeetingTimeLabel('2026.11.22. (일) / 14:00 ~ 15:30'),
    '14:00 ~ 15:30'
  );
  assert.equal(
    formatKoreanDateHeader('2026-11-22'),
    '2026년 11월 22일 (일)'
  );

  const formatted = formatMeetingDateFromIso('2026-11-24', '09:30 ~ 10:30');
  assert.equal(formatted.createdDate, '2026. 11. 24.');
  assert.equal(
    formatted.meetingDateTime,
    '2026.11.24. (화) / 09:30 ~ 10:30'
  );
});

test('summarizeMeetingForCalendar and mergeCalendarMeetings aggregate attendees and deduplicate active memo', () => {
  const saved = makeMemo({ id: 'm-saved' });
  const updatedActive = makeMemo({
    id: 'm-saved',
    topic: '업데이트된 Sedms 회의',
  });
  const blankDraft = makeMemo({
    id: 'm-blank',
    topic: '',
    attendees: [],
    discussions: [],
    actionItems: [],
    executiveSummary: '',
    rawInputText: '',
  });

  const mergedUpdated = mergeCalendarMeetings([saved], updatedActive);
  assert.equal(mergedUpdated.length, 1);
  assert.equal(mergedUpdated[0].topic, '업데이트된 Sedms 회의');

  const mergedWithBlank = mergeCalendarMeetings([saved], blankDraft);
  assert.equal(mergedWithBlank.length, 1);

  const summary = summarizeMeetingForCalendar(saved);
  assert.equal(summary.dateIso, '2026-11-22');
  assert.equal(summary.timeLabel, '14:00 ~ 15:30');
  assert.equal(summary.attendeeCount, 2);
  assert.deepEqual(summary.companies, ['알파테크', '베타솔루션']);
  assert.equal(summary.openCount, 1);
  assert.equal(summary.attendeeSummaryLine, '알파테크·베타솔루션 · 홍길동, 김영희');
});

test('filterCalendarEvents filters by Sedms project, attendee query, and event scope including todos', () => {
  const m1 = makeMemo({ id: 'm-1', projectName: 'Sedms' });
  const m2 = makeMemo({
    id: 'm-2',
    projectName: '기타업무',
    topic: '월간 일반 회의',
    attendees: [{ id: 'a-3', name: '박철수', title: '과장', company: '감마' }],
    actionItems: [],
  });
  const s1 = makeSchedule({ id: 's-1', projectName: 'Sedms' });
  const s2 = makeSchedule({
    id: 's-2',
    projectName: '내부운영',
    title: '보안 점검',
    attendees: ['박철수'],
  });
  const t1 = makeTodo({ id: 't-1', projectName: 'Sedms', company: '베타솔루션' });
  const t2 = makeTodo({
    id: 't-2',
    projectName: '내부운영',
    company: '감마',
    assignee: '박철수',
  });

  const sedmsOnly = filterCalendarEvents(
    [m1, m2],
    [s1, s2],
    { projectFilter: 'Sedms' },
    [t1, t2]
  );
  assert.equal(sedmsOnly.meetings.length, 1);
  assert.equal(sedmsOnly.schedules.length, 1);
  assert.equal(sedmsOnly.dueActions.length, 1);
  assert.equal(sedmsOnly.todos.length, 1);

  const byAttendee = filterCalendarEvents(
    [m1, m2],
    [s1, s2],
    { attendeeQuery: '김영희' },
    [t1, t2]
  );
  assert.equal(byAttendee.meetings.length, 1);
  assert.equal(byAttendee.meetings[0].id, 'm-1');
  assert.equal(byAttendee.schedules.length, 0);
  assert.equal(byAttendee.todos.length, 1);
});

test('buildAttendeesFromSchedule maps directory info and groupTodosByCompany groups and sorts company todos', () => {
  const directory: DirectoryContact[] = [
    {
      id: 'dir-1',
      name: '홍길동',
      title: '팀장',
      company: '알파테크',
      email: 'hong@alpha.example',
      isInternal: true,
      createdAt: '2026-11-21T00:00:00.000Z',
    },
  ];
  const attendees = buildAttendeesFromSchedule(
    { attendees: ['홍길동', '외부담당자'], ownerCompany: '협력파트너' },
    directory
  );
  assert.equal(attendees.length, 2);
  assert.equal(attendees[0].company, '알파테크');
  assert.equal(attendees[0].email, 'hong@alpha.example');
  assert.equal(attendees[1].company, '협력파트너');

  const todos: CompanyTodoItem[] = [
    makeTodo({ id: 't-1', company: '알파테크', dueDate: '2026-11-24', completed: true }),
    makeTodo({ id: 't-2', company: '알파테크', dueDate: '2026-11-23', completed: false }),
    makeTodo({ id: 't-3', company: '베타솔루션', dueDate: '2026-11-22', completed: false }),
  ];
  const groups = groupTodosByCompany(todos);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].company, '베타솔루션');
  assert.equal(groups[1].company, '알파테크');
  assert.equal(groups[1].pendingCount, 1);
  assert.equal(groups[1].completedCount, 1);
  assert.equal(groups[1].items[0].id, 't-2'); // incomplete sorted before completed
});

test('buildMonthCalendarGrid and summarizeCalendarMonthMetrics place meetings, Sedms schedules, due actions, and todos on exact days', () => {
  const memo = makeMemo();
  const schedule = makeSchedule({ date: '2026-11-22', status: '완료' });
  const todo = makeTodo({ dueDate: '2026-11-22' });
  const filtered = filterCalendarEvents([memo], [schedule], {}, [todo]);

  const cells = buildMonthCalendarGrid(2026, 11, {
    meetings: filtered.meetings,
    schedules: filtered.schedules,
    dueActions: filtered.dueActions,
    todos: filtered.todos,
    todayIso: '2026-11-22',
  });

  assert.equal(cells.length, 35);
  const nov22 = cells.find((c) => c.dateIso === '2026-11-22');
  assert.ok(nov22);
  assert.equal(nov22.isToday, true);
  assert.equal(nov22.meetings.length, 1);
  assert.equal(nov22.schedules.length, 1);
  assert.equal(nov22.dueTodos.length, 1);
  assert.deepEqual(nov22.uniqueAttendees, ['홍길동', '김영희', '이민수']);

  const metrics = summarizeCalendarMonthMetrics(cells);
  assert.equal(metrics.meetingCount, 1);
  assert.equal(metrics.scheduleCount, 1);
  assert.equal(metrics.completedScheduleCount, 1);
  assert.equal(metrics.dueActionCount, 1);
  assert.equal(metrics.dueTodoCount, 1);
  assert.equal(metrics.uniqueAttendeeCount, 3);

  assert.equal(cycleProjectScheduleStatus('예정'), '진행중');
  assert.equal(cycleProjectScheduleStatus('진행중'), '완료');
  assert.equal(cycleProjectScheduleStatus('완료'), '예정');
  assert.equal(cycleProjectScheduleStatus('지연'), '진행중');
});

test('buildPendingTodosSummaryReport groups incomplete todos by company and assignee sorted by imminent due date', () => {
  const referenceDate = new Date(2026, 10, 22); // 2026-11-22
  const sampleTodos: CompanyTodoItem[] = [
    makeTodo({
      id: 't-done',
      company: '완료기업',
      assignee: '박완료',
      task: '이미 끝난 작업',
      dueDate: '2026-11-20',
      completed: true,
    }),
    makeTodo({
      id: 't-a-later',
      company: '알파테크',
      assignee: '김철수',
      task: '후순위 테스트',
      dueDate: '2026-11-28',
      priority: '보통',
      completed: false,
    }),
    makeTodo({
      id: 't-b-urgent',
      company: '베타솔루션',
      assignee: '이영희',
      task: '기한초과 긴급 배포',
      dueDate: '2026-11-21',
      priority: '긴급',
      completed: false,
    }),
    makeTodo({
      id: 't-a-soon',
      company: '알파테크',
      assignee: '박민수',
      task: '오늘 마감 API 검수',
      dueDate: '2026-11-22',
      priority: '높음',
      completed: false,
    }),
    makeTodo({
      id: 't-b-same-day-urgent',
      company: '베타솔루션',
      assignee: '최수진',
      task: '긴급 보안 패치',
      dueDate: '2026-11-23',
      priority: '긴급',
      completed: false,
    }),
    makeTodo({
      id: 't-b-same-day-normal',
      company: '베타솔루션',
      assignee: '최수진',
      task: '보통 문서 정리',
      dueDate: '2026-11-23',
      priority: '보통',
      completed: false,
    }),
  ];

  const report = buildPendingTodosSummaryReport(sampleTodos, {
    referenceDate,
    scopeLabel: '전체 미완료 To-Do',
  });

  assert.equal(report.totalPendingCount, 5);
  assert.equal(report.companyCount, 2);
  assert.equal(report.assigneeCount, 4);
  assert.equal(report.overdueCount, 1);
  assert.equal(report.imminentCount, 3); // D-Day + two D-1 items

  // 베타솔루션 has earliest due date 2026-11-21 -> sorted before 알파테크 (2026-11-22)
  assert.equal(report.groups[0].company, '베타솔루션');
  assert.equal(report.groups[1].company, '알파테크');

  // Within 베타솔루션: 이영희 (2026-11-21) before 최수진 (2026-11-23)
  assert.equal(report.groups[0].assignees[0].assignee, '이영희');
  assert.equal(report.groups[0].assignees[1].assignee, '최수진');
  // Within 최수진 on same date 2026-11-23: 긴급 before 보통
  assert.equal(report.groups[0].assignees[1].items[0].todo.id, 't-b-same-day-urgent');
  assert.equal(report.groups[0].assignees[1].items[1].todo.id, 't-b-same-day-normal');

  // Within 알파테크: 박민수 (2026-11-22) before 김철수 (2026-11-28)
  assert.equal(report.groups[1].assignees[0].assignee, '박민수');
  assert.equal(report.groups[1].assignees[1].assignee, '김철수');

  // Completed item must not appear in reportText
  assert.equal(report.reportText.includes('이미 끝난 작업'), false);
  assert.ok(report.reportText.includes('1. 베타솔루션'));
  assert.ok(report.reportText.includes('[담당: 이영희 · 1건]'));
  assert.ok(report.reportText.includes('[D+1 지연 | 긴급] 기한초과 긴급 배포'));

  const emptyReport = buildPendingTodosSummaryReport(
    [makeTodo({ completed: true })],
    { referenceDate }
  );
  assert.equal(emptyReport.totalPendingCount, 0);
  assert.ok(emptyReport.reportText.includes('미완료 0건'));
});

test('buildTodoEmailDraft and buildPendingTodosReportEmailDraft resolve bmail recipients and urgent subjects', () => {
  const referenceDate = new Date(2026, 10, 22);
  const directory: DirectoryContact[] = [
    {
      id: 'd-1',
      name: '홍길동',
      title: '팀장',
      company: '알파테크',
      email: 'hong@alpha.example',
      isInternal: true,
      createdAt: '2026-11-21T00:00:00.000Z',
    },
    {
      id: 'd-2',
      name: '김영희',
      title: '수석',
      company: '베타솔루션',
      email: 'kim@beta.example',
      isInternal: false,
      createdAt: '2026-11-21T00:00:00.000Z',
    },
  ];
  const overdueTodo = makeTodo({
    id: 'todo-late',
    company: '베타솔루션',
    projectName: 'WWDMS',
    assignee: '김영희',
    task: 'WWDMS 도면 연동 API 확인',
    dueDate: '2026-11-21',
    priority: '긴급',
    completed: false,
  });

  const singleDraft = buildTodoEmailDraft({
    todo: overdueTodo,
    directory,
    authorName: '홍길동',
    department: '설계본부',
    referenceDate,
  });
  assert.equal(singleDraft.to, 'kim@beta.example');
  assert.equal(singleDraft.cc, 'hong@alpha.example');
  assert.equal(singleDraft.dispatchType, '리마인드');
  assert.ok(singleDraft.subject.includes('긴급확인·독촉'));
  assert.ok(singleDraft.body.includes('D+1 지연'));

  const report = buildPendingTodosSummaryReport([overdueTodo], {
    referenceDate,
  });
  const reportDraft = buildPendingTodosReportEmailDraft({
    report,
    todos: [overdueTodo],
    directory,
    authorName: '홍길동',
  });
  assert.equal(reportDraft.to, 'kim@beta.example');
  assert.equal(reportDraft.cc, 'hong@alpha.example');
  assert.ok(reportDraft.subject.includes('미완료 To-Do 요약 리포트'));
  assert.ok(reportDraft.body.includes('WWDMS 도면 연동 API 확인'));
});

test('buildCompanyProjectTopicMatrix and auditSgwWwdmsConsistency trace topics, WWDMS link, and sync gaps', () => {
  const referenceDate = new Date(2026, 10, 22);
  const directory: DirectoryContact[] = [
    {
      id: 'd-1',
      name: '홍길동',
      title: '팀장',
      company: '알파테크',
      email: 'hong@alpha.example',
      isInternal: true,
      createdAt: '2026-11-21T00:00:00.000Z',
    },
  ];
  const wwdmsMemo = makeMemo({
    id: 'm-wwdms',
    projectName: 'WWDMS',
    topic: 'WWDMS 배관 인터페이스 점검',
    groupwareStatus: '임시저장',
    linkedScheduleId: undefined,
    attendees: [
      { id: 'a1', name: '홍길동', title: '팀장', company: '알파테크', email: 'hong@alpha.example', isInternal: true },
      { id: 'a2', name: '박미등록', title: '과장', company: '감마중공업', email: '', isInternal: false },
    ],
    actionItems: [
      {
        id: 'act-w1',
        task: 'WWDMS 모델 파일 송부',
        assignee: '박미등록',
        company: '감마중공업',
        dueDate: '2026-11-22',
        priority: '긴급',
        status: '진행',
        alarmEnabled: true,
      },
    ],
  });
  const matchingTodo = makeTodo({
    id: 't-1',
    company: '감마중공업',
    projectName: 'WWDMS',
    task: 'WWDMS 긴급 체크리스트 제출',
    assignee: '박미등록',
    dueDate: '2026-11-22',
    completed: false,
  });

  const matrix = buildCompanyProjectTopicMatrix({
    meetings: [wwdmsMemo],
    schedules: [],
    todos: [matchingTodo],
    directory,
    referenceDate,
  });

  const gammaRow = matrix.find(
    (r) => r.company === '감마중공업' && r.projectName === 'WWDMS'
  );
  assert.ok(gammaRow);
  assert.equal(gammaRow.systemLinkLabel, 'WWDMS 연동');
  assert.equal(gammaRow.urgentTodoCount, 1);
  assert.ok(gammaRow.topics.includes('WWDMS 배관 인터페이스 점검'));
  assert.equal(gammaRow.missingEmailContacts.length, 1);
  assert.equal(gammaRow.missingEmailContacts[0].name, '박미등록');

  const audit = auditSgwWwdmsConsistency({
    meetings: [wwdmsMemo],
    schedules: [],
    todos: [matchingTodo],
    directory,
  });
  assert.equal(audit.unregisteredMeetingsCount, 1);
  assert.equal(audit.unlinkedScheduleMeetingsCount, 1);
  assert.equal(audit.missingTodosFromActionsCount, 1);
  assert.equal(audit.missingEmailContacts.length, 1);
  assert.ok(audit.consistencyPercent < 100);
  assert.ok(audit.projectBreakdown.some((p) => p.systemLinkLabel === 'WWDMS 연동'));
});


