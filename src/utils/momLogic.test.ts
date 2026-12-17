import test from 'node:test';
import assert from 'node:assert/strict';
import type { DirectoryContact, MeetingMemo } from '../types/meeting';
import {
  analyzeDiscussionDashboard,
  applySpeakerMappingsToTranscript,
  autoMatchSpeakersWithDirectory,
  buildEnrichedMemoFromAnalysis,
  buildFollowUpReminderEmail,
  buildQuickShareEmailDraft,
  buildTtsScriptFromMemo,
  classifyDiscussionSentiment,
  collectAllAttendeeEmails,
  computeCategoryDistribution,
  computeSafePdfPageSlices,
  computeScheduleAlarmInfo,
  cycleActionStatus,
  extractNewDirectoryContacts,
  extractPendingTodoPayloads,
  filterDiscussionsForView,
  findDuplicateDirectoryContact,
  findRelatedProjectMeetings,
  formatAutoDocDate,
  formatAutoMeetingDateTime,
  generateDocumentCode,
  generateMarkdownReport,
  generateMomHtmlDocument,
  groupAttendeesByCompany,
  registerContactToMomAndRecipients,
  resolveDuplicateDirectoryContact,
  sanitizePdfFilename,
  sortActionItemsByDate,
  summarizeActionScheduleStats,
  validateEmailDispatchInput,
} from './momLogic';

function createSyntheticMemo(): MeetingMemo {
  return {
    id: 'memo-test-1',
    docNumber: 'SGW-MOM-20261121-001',
    organizationName: '알파엔지니어링',
    organizationSubtitle: 'Smart Groupware · Minutes of Meeting',
    department: '기획운영팀',
    pageLabel: '1/1 페이지',
    author: '홍길동',
    createdDate: '2026. 11. 21.',
    meetingDateTime: '2026.11.21. (토) / 14:00 ~ 15:00',
    location: '본사 대회의실',
    topic: '신규 시스템 연동 정기 협의',
    category: '공정·업무협의',
    groupwareStatus: 'SGW 등록완료',
    targetEmailDefault: 'partner@beta.example',
    attendees: [
      {
        id: 'att-1',
        name: '홍길동',
        title: '팀장',
        company: '알파엔지니어링',
        email: 'hong@alpha.example',
        isInternal: true,
      },
      {
        id: 'att-2',
        name: '김영희',
        title: '매니저',
        company: '베타파트너스',
        email: 'partner@beta.example',
        isInternal: false,
      },
    ],
    speakers: [
      {
        speakerId: 'SPK-1',
        detectedLabel: '화자 1',
        assignedName: '홍길동',
        assignedTitle: '팀장',
        assignedCompany: '알파엔지니어링',
        email: 'hong@alpha.example',
        sampleQuote: '일정 검토를 시작하겠습니다.',
        utteranceCount: 2,
      },
      {
        speakerId: 'SPK-2',
        detectedLabel: '화자 2',
        assignedName: '김영희',
        assignedTitle: '매니저',
        assignedCompany: '베타파트너스',
        email: 'partner@beta.example',
        sampleQuote: '금주 내 확인 회신드리겠습니다.',
        utteranceCount: 2,
      },
    ],
    transcript: [
      {
        id: 't1',
        speakerId: 'SPK-1',
        speakerName: '홍길동',
        speakerTitle: '팀장',
        company: '알파엔지니어링',
        timestamp: '00:00',
        text: '일정 검토를 시작하겠습니다.',
      },
      {
        id: 't2',
        speakerId: 'SPK-2',
        speakerName: '김영희',
        speakerTitle: '매니저',
        company: '베타파트너스',
        timestamp: '00:35',
        text: '금주 내 확인 회신드리겠습니다.',
      },
    ],
    rawInputText: '일정 검토 및 회신 협의',
    executiveSummary: '신규 시스템 연동 일정과 담당자별 확인 기한을 합의했습니다.',
    keyTakeaways: ['연동 사양서 금주 내 확정', '주간 진행 점검 실시'],
    actionItems: [
      {
        id: 'act-1',
        task: '연동 사양서 송부',
        assignee: '김영희 매니저',
        company: '베타파트너스',
        dueDate: '2026-11-24',
        priority: '긴급',
        status: '진행',
        alarmEnabled: true,
        recipientEmail: 'partner@beta.example',
      },
    ],
    discussions: [
      {
        id: 'd-1',
        order: 1,
        text: '신규 연동 사양서 1차 검토 및 피드백 공유',
        status: 'OPEN',
        isCritical: true,
      },
    ],
  };
}

const SYNTHETIC_DIRECTORY: DirectoryContact[] = [
  {
    id: 'dir-test-1',
    name: '홍길동',
    title: '팀장',
    company: '알파엔지니어링',
    email: 'hong@alpha.example',
    isInternal: true,
    createdAt: '2026-11-01T09:00:00.000Z',
  },
  {
    id: 'dir-test-2',
    name: '김영희',
    title: '매니저',
    company: '베타파트너스',
    email: 'partner@beta.example',
    isInternal: false,
    createdAt: '2026-11-01T09:05:00.000Z',
  },
];

test('auto date formatters produce Korean groupware MOM formats', () => {
  const sample = new Date(2026, 10, 21, 14, 30);
  assert.equal(formatAutoDocDate(sample), '2026. 11. 21.');
  assert.equal(
    formatAutoMeetingDateTime(sample),
    '2026.11.21. (토) / 14:30 ~ 15:30'
  );
  assert.equal(generateDocumentCode(sample, 3), 'SGW-MOM-20261121-003');
});

test('groupAttendeesByCompany separates companies cleanly', () => {
  const groups = groupAttendeesByCompany([
    { id: '1', name: '홍길동', title: '팀장', company: '알파엔지니어링' },
    { id: '2', name: '김영희', title: '매니저', company: '베타파트너스' },
    { id: '3', name: '박철수', title: '대리', company: '베타파트너스' },
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].company, '알파엔지니어링');
  assert.equal(groups[0].membersLine, '홍길동 팀장');
  assert.equal(groups[1].company, '베타파트너스');
  assert.equal(groups[1].membersLine, '김영희 매니저, 박철수 대리');
});

test('applySpeakerMappingsToTranscript propagates edited names and companies to all turns', () => {
  const updated = applySpeakerMappingsToTranscript(
    [
      {
        id: 't1',
        speakerId: 'SPK-1',
        speakerName: '화자 1',
        company: '미지정',
        timestamp: '00:10',
        text: '자료 송부하겠습니다.',
      },
    ],
    [
      {
        speakerId: 'SPK-1',
        detectedLabel: '화자 1',
        assignedName: '홍길동',
        assignedTitle: '팀장',
        assignedCompany: '알파엔지니어링',
        sampleQuote: '자료 송부하겠습니다.',
        utteranceCount: 1,
      },
    ]
  );

  assert.equal(updated[0].speakerName, '홍길동');
  assert.equal(updated[0].speakerTitle, '팀장');
  assert.equal(updated[0].company, '알파엔지니어링');
});

test('validateEmailDispatchInput enforces valid recipient emails and non-empty fields', () => {
  const bad = validateEmailDispatchInput({
    to: 'invalid-email',
    subject: '',
    body: '내용',
  });
  assert.equal(bad.valid, false);
  assert.equal(bad.errors.length, 2);

  const ok = validateEmailDispatchInput({
    to: 'partner@beta.example, user@gamma.example',
    cc: 'hong@alpha.example',
    subject: '[SGW 회의록] 정기 협의',
    body: '첨부 회의록 확인 부탁드립니다.',
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.toList, ['partner@beta.example', 'user@gamma.example']);
  assert.deepEqual(ok.ccList, ['hong@alpha.example']);
});

test('generateMomHtmlDocument renders dynamic organization MOM structure, host, action plan, and escapes unsafe HTML', () => {
  const memo = createSyntheticMemo();
  memo.topic = '연동 <script>alert(1)</script> 협의';
  memo.hostCompany = '세아스타조선';
  memo.hostPerson = '김봉정 부장';
  memo.actionItems = [
    {
      id: 'act-mom-1',
      company: '한국물류',
      assignee: '박민수 책임',
      targetRecipient: '세아스타조선 김봉정 부장',
      dueDate: '2026-11-28',
      task: '선적 도면 최종본 회신',
      priority: '긴급',
      status: '진행',
    },
  ];
  const html = generateMomHtmlDocument(memo);
  assert.equal(html.includes('MINUTES of MEETING'), true);
  assert.equal(html.includes('알파엔지니어링'), true);
  assert.equal(html.includes('세아스타조선 · 김봉정 부장'), true);
  assert.equal(html.includes('한국물류'), true);
  assert.equal(html.includes('박민수 책임'), true);
  assert.equal(html.includes('2026-11-28'), true);
  assert.equal(html.includes('선적 도면 최종본 회신'), true);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
});

test('PDF filename sanitizer and page slice calculator prevent invalid names and row splitting', () => {
  assert.equal(
    sanitizePdfFilename('SGW-MOM-20261121-001', '안건'),
    'SGW-MOM-20261121-001.pdf'
  );
  assert.equal(
    sanitizePdfFilename('', '신규 / 일정:협의*안건'),
    '신규_일정_협의_안건.pdf'
  );

  const slices = computeSafePdfPageSlices(2300, 1000, [400, 820, 960, 1300, 1880, 2250]);
  assert.equal(slices.length, 3);
  assert.equal(slices[0].startY, 0);
  assert.equal(slices[0].height, 960);
  assert.equal(slices[1].startY, 960);
  assert.equal(slices[1].height, 920);
  assert.equal(slices[2].startY, 1880);
  assert.equal(slices[2].height, 420);
});

test('buildTtsScriptFromMemo prepares both single-speaker summary and dual-speaker dialogue', () => {
  const memo = createSyntheticMemo();
  const summary = buildTtsScriptFromMemo(memo, 'summary');
  assert.equal(summary.mode, 'summary');
  assert.equal(summary.singleText.includes(memo.topic), true);

  const dialogue = buildTtsScriptFromMemo(memo, 'dialogue');
  assert.equal(dialogue.mode, 'dialogue');
  assert.equal(dialogue.dialogueParts.length >= 2, true);
});

test('computeCategoryDistribution aggregates meeting categories with accurate percentages', () => {
  const empty = computeCategoryDistribution([]);
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.slices, []);

  const baseA = createSyntheticMemo();
  const baseB: MeetingMemo = {
    ...createSyntheticMemo(),
    id: 'memo-test-2',
    category: '기술·설계미팅',
    topic: '기술 사양 미팅',
  };
  const dist = computeCategoryDistribution([
    baseA,
    baseB,
    { ...baseA, id: 'extra-1', topic: '추가 공정협의' },
  ]);
  assert.equal(dist.total, 3);
  assert.equal(dist.slices[0].category, '공정·업무협의');
  assert.equal(dist.slices[0].count, 2);
  assert.equal(dist.slices[0].percentage, 66.7);
  assert.equal(dist.slices[1].category, '기술·설계미팅');
  assert.equal(dist.slices[1].count, 1);
  assert.equal(dist.slices[1].percentage, 33.3);
});

test('schedule alarm computation, date sorting, status cycling, and follow-up email builder work deterministically', () => {
  const refDate = new Date(2026, 10, 21);

  const overdue = computeScheduleAlarmInfo('2026-11-19', '진행', true, refDate);
  assert.equal(overdue.urgency, '기한초과');
  assert.equal(overdue.dDayLabel, 'D+2 지연');
  assert.equal(overdue.needsAlarm, true);

  const today = computeScheduleAlarmInfo('2026-11-21', '진행', true, refDate);
  assert.equal(today.urgency, '오늘마감');
  assert.equal(today.dDayLabel, 'D-Day');
  assert.equal(today.needsAlarm, true);

  const soon = computeScheduleAlarmInfo('2026-11-23', '진행', true, refDate);
  assert.equal(soon.urgency, '임박');
  assert.equal(soon.dDayLabel, 'D-2');
  assert.equal(soon.needsAlarm, true);

  const muted = computeScheduleAlarmInfo('2026-11-23', '진행', false, refDate);
  assert.equal(muted.needsAlarm, false);

  const done = computeScheduleAlarmInfo('2026-11-19', '완료', true, refDate);
  assert.equal(done.urgency, '완료');
  assert.equal(done.needsAlarm, false);

  assert.equal(cycleActionStatus('진행'), '완료');
  assert.equal(cycleActionStatus('완료'), '리마인드');
  assert.equal(cycleActionStatus('리마인드'), '진행');

  const sorted = sortActionItemsByDate([
    {
      id: 'a1',
      task: '완료 항목',
      assignee: '김영희',
      company: '베타파트너스',
      dueDate: '2026-11-18',
      priority: '보통',
      status: '완료',
    },
    {
      id: 'a2',
      task: '나중 일정',
      assignee: '홍길동',
      company: '알파엔지니어링',
      dueDate: '2026-11-25',
      priority: '높음',
      status: '진행',
    },
    {
      id: 'a3',
      task: '빠른 일정',
      assignee: '박철수',
      company: '베타파트너스',
      dueDate: '2026-11-22',
      priority: '긴급',
      status: '리마인드',
    },
  ]);
  assert.deepEqual(
    sorted.map((x) => x.id),
    ['a3', 'a2', 'a1']
  );

  const stats = summarizeActionScheduleStats(sorted, refDate);
  assert.equal(stats.total, 3);
  assert.equal(stats.inProgress, 1);
  assert.equal(stats.completed, 1);
  assert.equal(stats.remind, 1);
  assert.equal(stats.alarmActiveCount, 1);

  const memo = createSyntheticMemo();
  const draft = buildFollowUpReminderEmail(memo, memo.actionItems[0], '재반송·확인요청');
  assert.equal(draft.to, 'partner@beta.example');
  assert.equal(draft.dispatchType, '재반송·확인요청');
  assert.equal(draft.subject.includes('재반송'), true);
  assert.equal(draft.body.includes(memo.actionItems[0].task), true);
});

test('bmail duplicate checker and MOM attendee/recipient registration behave cleanly', () => {
  const emailDup = findDuplicateDirectoryContact(
    { name: '다른이름', company: '베타파트너스', email: 'PARTNER@beta.example' },
    SYNTHETIC_DIRECTORY
  );
  assert.equal(emailDup.isDuplicate, true);
  assert.equal(emailDup.matchType, 'email');
  assert.equal(emailDup.existingContact?.name, '김영희');

  const nameCompDup = findDuplicateDirectoryContact(
    { name: '김영희', company: '베타파트너스', email: 'new@beta.example' },
    SYNTHETIC_DIRECTORY
  );
  assert.equal(nameCompDup.isDuplicate, true);
  assert.equal(nameCompDup.matchType, 'name_company');

  const fresh = findDuplicateDirectoryContact(
    { name: '이민호', company: '감마솔루션', email: 'lee@gamma.example' },
    SYNTHETIC_DIRECTORY
  );
  assert.equal(fresh.isDuplicate, false);
  assert.equal(fresh.matchType, null);

  const updatedMemo = registerContactToMomAndRecipients(createSyntheticMemo(), {
    name: '이민호',
    title: '차장',
    company: '감마솔루션',
    department: '개발팀',
    phone: '010-1234-5678',
    email: 'lee@gamma.example',
    isInternal: false,
  });

  assert.equal(
    updatedMemo.attendees.some(
      (a) => a.name === '이민호' && a.email === 'lee@gamma.example'
    ),
    true
  );
  assert.equal(
    updatedMemo.extraRecipientEmails?.includes('lee@gamma.example'),
    true
  );

  const existingContact = SYNTHETIC_DIRECTORY[1];
  const incomingOcr = {
    name: '김영희',
    title: '수석매니저',
    company: '베타파트너스그룹',
    department: '협력본부',
    phone: '010-9999-8888',
    email: 'partner@beta.example',
    isInternal: false,
  };

  const kept = resolveDuplicateDirectoryContact(
    existingContact,
    incomingOcr,
    'keep_existing'
  );
  assert.equal(kept.title, '매니저');
  assert.equal(kept.company, '베타파트너스');

  const overwritten = resolveDuplicateDirectoryContact(
    existingContact,
    incomingOcr,
    'overwrite_new'
  );
  assert.equal(overwritten.id, existingContact.id);
  assert.equal(overwritten.title, '수석매니저');
  assert.equal(overwritten.company, '베타파트너스그룹');
  assert.equal(overwritten.phone, '010-9999-8888');
});

test('collectAllAttendeeEmails gathers external/internal attendees and flags missing emails', () => {
  const base = createSyntheticMemo();
  const res = collectAllAttendeeEmails({
    ...base,
    attendees: [
      ...base.attendees,
      {
        id: 'att-no-email',
        name: '박미정',
        title: '대리',
        company: '감마건설',
        isInternal: false,
      },
    ],
  });
  assert.deepEqual(res.toList, ['partner@beta.example']);
  assert.deepEqual(res.ccList, ['hong@alpha.example']);
  assert.equal(res.missingEmailAttendees.length, 1);
  assert.equal(res.missingEmailAttendees[0].name, '박미정');

  // When only internal attendees have emails, promote them into TO
  const internalOnly = collectAllAttendeeEmails({
    ...base,
    targetEmailDefault: '',
    extraRecipientEmails: [],
    attendees: [base.attendees[0]],
  });
  assert.deepEqual(internalOnly.toList, ['hong@alpha.example']);
  assert.deepEqual(internalOnly.ccList, []);
});

test('analyzeDiscussionDashboard classifies positive, negative, in-progress, completed, and filters critical items', () => {
  const sample = [
    {
      id: 'd1',
      order: 1,
      text: 'Sedms 인터페이스 일정 최종 승인 및 합의',
      status: 'CLOSE' as const,
      isCritical: false,
    },
    {
      id: 'd2',
      order: 2,
      text: '자재 납기 지연 리스크 발생 및 인력 부족 우려',
      status: 'OPEN' as const,
      isCritical: true,
    },
    {
      id: 'd3',
      order: 3,
      text: '상세 도면 검토 회의 진행',
      status: 'OPEN' as const,
      isCritical: false,
    },
    {
      id: 'd4',
      order: 4,
      text: '1차 설계 기준서 제출 완료',
      status: 'CLOSE' as const,
      isCritical: false,
    },
  ];

  assert.equal(classifyDiscussionSentiment(sample[0]), '긍정');
  assert.equal(classifyDiscussionSentiment(sample[1]), '부정');
  assert.equal(classifyDiscussionSentiment(sample[2]), '진행 중');
  assert.equal(classifyDiscussionSentiment(sample[3]), '완료');

  const summary = analyzeDiscussionDashboard(sample);
  assert.equal(summary.total, 4);
  assert.equal(summary.positiveCount, 1);
  assert.equal(summary.negativeCount, 1);
  assert.equal(summary.inProgressCount, 1);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.criticalCount, 1);

  const criticalOnly = filterDiscussionsForView(sample, 'CRITICAL');
  assert.equal(criticalOnly.length, 1);
  assert.equal(criticalOnly[0].id, 'd2');

  const positiveOnly = filterDiscussionsForView(sample, '긍정');
  assert.equal(positiveOnly.length, 1);
  assert.equal(positiveOnly[0].id, 'd1');
});

test('autoMatchSpeakersWithDirectory, generateMarkdownReport, and report TTS mode enrich meeting outputs', () => {
  const base = createSyntheticMemo();
  const dir: DirectoryContact[] = [
    {
      id: 'dir-1',
      name: '홍길동',
      title: '수석팀장',
      company: '알파엔지니어링',
      email: 'hong.new@alpha.example',
      isInternal: true,
      createdAt: '2026-11-21T00:00:00.000Z',
    },
  ];
  const matched = autoMatchSpeakersWithDirectory(base.speakers, dir);
  assert.equal(matched[0].assignedTitle, '수석팀장');
  assert.equal(matched[0].email, 'hong.new@alpha.example');

  const md = generateMarkdownReport({ ...base, projectName: 'Sedms' });
  assert.ok(md.includes('MINUTES of MEETING'));
  assert.ok(md.includes('Sedms'));
  assert.ok(md.includes('상세 논의 안건'));

  const ttsReport = buildTtsScriptFromMemo(
    { ...base, projectName: 'Sedms', reportConclusion: '일정 준수 권고' },
    'report'
  );
  assert.equal(ttsReport.mode, 'report');
  assert.ok(ttsReport.singleText.includes('공식 회의록 전체 보고입니다'));
  assert.ok(ttsReport.singleText.includes('일정 준수 권고'));
});

test('findRelatedProjectMeetings aggregates discussions and sentiment counts for matching project only', () => {
  const base = createSyntheticMemo();
  const active: MeetingMemo = {
    ...base,
    id: 'mom-current',
    projectName: 'Sedms',
    createdDate: '2026. 11. 22.',
  };
  const prevNewer: MeetingMemo = {
    ...base,
    id: 'mom-prev-2',
    docNumber: 'SGW-MOM-20261120-002',
    topic: 'Sedms 2차 도면 검토',
    projectName: 'sedms',
    createdDate: '2026. 11. 20.',
    discussions: [
      { id: 'd1', order: 1, text: '납기 지연 우려', status: 'OPEN', sentiment: '부정', isCritical: true },
      { id: 'd2', order: 2, text: '기본 설계 합의 완료', status: 'CLOSE', sentiment: '완료', isCritical: false },
    ],
  };
  const prevOlder: MeetingMemo = {
    ...base,
    id: 'mom-prev-1',
    docNumber: 'SGW-MOM-20261110-001',
    topic: 'Sedms 킥오프',
    projectName: 'Sedms',
    createdDate: '2026. 11. 10.',
    discussions: [
      { id: 'd3', order: 1, text: '전체 일정 합의', status: 'NONE', sentiment: '긍정', isCritical: false },
    ],
  };
  const otherProj: MeetingMemo = {
    ...base,
    id: 'mom-other',
    projectName: 'OtherProject',
    createdDate: '2026. 11. 21.',
  };

  const related = findRelatedProjectMeetings(active, [
    active,
    prevOlder,
    otherProj,
    prevNewer,
  ]);

  assert.equal(related.length, 2);
  assert.equal(related[0].meeting.id, 'mom-prev-2');
  assert.equal(related[1].meeting.id, 'mom-prev-1');
  assert.equal(related[0].discussionSummary.negativeCount, 1);
  assert.equal(related[0].discussionSummary.completedCount, 1);
  assert.equal(related[0].discussionSummary.criticalCount, 1);
  assert.equal(related[0].discussionSummary.openCount, 1);

  assert.deepEqual(
    findRelatedProjectMeetings({ id: 'mom-current', projectName: '' }, [prevNewer]),
    []
  );
});

test('one-stop enrichment helpers populate memo, dedupe todos, and extract new bmail contacts', () => {
  const blank = {
    ...createSyntheticMemo(),
    id: 'mom-blank',
    author: '',
    topic: '',
    projectName: '',
    attendees: [],
    speakers: [],
    transcript: [],
    actionItems: [],
    discussions: [],
  };

  const enriched = buildEnrichedMemoFromAnalysis(blank, {
    transcriptText: '[00:05] 화자 1: Sedms 도면 일정 확인합니다.',
    directory: [
      {
        id: 'dir-1',
        name: '박영희',
        title: '과장',
        company: '한빛기계',
        email: 'park@hanbit.example',
        isInternal: false,
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ],
    analysis: {
      topic: 'Sedms 도면 공정 회의',
      projectName: 'Sedms',
      category: '기술·설계미팅',
      executiveSummary: '도면 일정 확정',
      reportConclusion: '납기 준수 필요',
      keyTakeaways: ['[일정] 11월 28일 확정'],
      speakers: [
        {
          speakerId: 'SPK-1',
          detectedLabel: '화자 1',
          assignedName: '박영희',
          assignedTitle: '',
          assignedCompany: '한빛기계',
          email: '',
          sampleQuote: '일정 확인합니다',
          utteranceCount: 1,
        },
        {
          speakerId: 'SPK-2',
          detectedLabel: '화자 2',
          assignedName: '최민수',
          assignedTitle: '팀장',
          assignedCompany: '동양플랜트',
          email: 'choi@dongyang.example',
          sampleQuote: '다음 주 제출하겠습니다',
          utteranceCount: 1,
        },
      ],
      transcript: [
        {
          speakerId: 'SPK-1',
          speakerName: '박영희',
          company: '한빛기계',
          timestamp: '00:05',
          text: 'Sedms 도면 일정 확인합니다.',
        },
      ],
      actionItems: [
        {
          task: '도면 제출',
          assignee: '최민수',
          company: '동양플랜트',
          dueDate: '2026-11-28',
          priority: '긴급',
        },
      ],
      discussions: [
        {
          order: 1,
          text: '도면 Rev.3 승인 합의',
          status: 'CLOSE',
          sentiment: '긍정',
          isCritical: true,
        },
      ],
    },
  });

  assert.equal(enriched.topic, 'Sedms 도면 공정 회의');
  assert.equal(enriched.projectName, 'Sedms');
  assert.equal(enriched.author, '박영희');
  assert.equal(enriched.speakers[0].email, 'park@hanbit.example');
  assert.equal(enriched.attendees.length, 2);

  const todoPayloads = extractPendingTodoPayloads(enriched, [], '2026-11-22');
  assert.equal(todoPayloads.length, 1);
  assert.equal(todoPayloads[0].company, '동양플랜트');
  assert.equal(todoPayloads[0].projectName, 'Sedms');

  const newContacts = extractNewDirectoryContacts(enriched, [
    {
      id: 'dir-1',
      name: '박영희',
      title: '과장',
      company: '한빛기계',
      email: 'park@hanbit.example',
      isInternal: false,
      createdAt: '2026-11-20T00:00:00.000Z',
    },
  ]);
  assert.equal(newContacts.length, 1);
  assert.equal(newContacts[0].email, 'choi@dongyang.example');
});

test('buildQuickShareEmailDraft formats executive summary, date-sorted action items, and directory fallback emails', () => {
  const base = createSyntheticMemo();
  const memo: MeetingMemo = {
    ...base,
    projectName: 'WWDMS',
    executiveSummary: 'WWDMS 연동 API 스펙 및 일정 확정',
    keyTakeaways: ['API v2 인증 방식 통일'],
    attendees: [
      ...base.attendees,
      {
        id: 'att-no-email-lookup',
        name: '최민수',
        title: '과장',
        company: '동양플랜트',
        isInternal: false,
      },
    ],
    actionItems: [
      {
        id: 'a-late',
        dueDate: '2026-11-28',
        company: '동양플랜트',
        assignee: '최민수',
        task: '최종 인터페이스 정의서 전달',
        priority: '긴급',
        status: '진행',
      },
      {
        id: 'a-early',
        dueDate: '2026-11-23',
        company: '베타파트너스',
        assignee: '김영희',
        task: '인증 토큰 테스트 완료',
        priority: '높음',
        status: '진행',
      },
    ],
  };

  const dir: DirectoryContact[] = [
    {
      id: 'dir-choi',
      name: '최민수',
      title: '과장',
      company: '동양플랜트',
      email: 'choi@dongyang.example',
      isInternal: false,
      createdAt: '2026-11-20T00:00:00.000Z',
    },
  ];

  const draft = buildQuickShareEmailDraft(memo, dir, new Date(2026, 10, 22));
  assert.ok(draft.subject.includes('WWDMS'));
  assert.ok(draft.subject.includes(memo.topic));
  assert.ok(draft.to.includes('partner@beta.example'));
  assert.ok(draft.to.includes('choi@dongyang.example'));
  assert.ok(draft.cc.includes('hong@alpha.example'));
  assert.ok(draft.body.includes('WWDMS 연동 API 스펙 및 일정 확정'));
  assert.ok(draft.body.includes('API v2 인증 방식 통일'));
  assert.ok(draft.body.indexOf('인증 토큰 테스트 완료') < draft.body.indexOf('최종 인터페이스 정의서 전달'));
  assert.equal(draft.dispatchType, '초기송부');
});
