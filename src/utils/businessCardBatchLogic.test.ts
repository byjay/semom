import test from 'node:test';
import assert from 'node:assert/strict';
import type { DirectoryContact, MeetingMemo } from '../types/meeting';
import {
  annotateBatchDuplicates,
  buildBatchCardsEmailDraft,
  formatKoreanPhoneNumber,
  normalizeOcrCardsResponse,
  parseBusinessCardRawText,
  summarizeBatchCardQueue,
  type ScannedCardQueueItem,
} from './businessCardBatchLogic';

const SAMPLE_DIRECTORY: DirectoryContact[] = [
  {
    id: 'dir-1',
    name: '김철수',
    title: '부장',
    company: '한국해양',
    department: '설계팀',
    email: 'cs.kim@kmarine.co.kr',
    phone: '010-1111-2222',
    isInternal: false,
    createdAt: '2026-11-20T09:00:00Z',
  },
];

const SAMPLE_MEMO: MeetingMemo = {
  id: 'm-1',
  docNumber: 'SGW-MOM-20261122-001',
  organizationName: '에스지더블유',
  organizationSubtitle: '',
  department: '기술본부',
  pageLabel: '1/1',
  author: '홍길동',
  createdDate: '2026. 11. 22.',
  meetingDateTime: '2026.11.22. (일) / 10:00 ~ 11:00',
  location: '대회의실',
  topic: 'WWDMS 선적 인터페이스 협의',
  projectName: 'WWDMS',
  category: '기술·설계미팅',
  groupwareStatus: '임시저장',
  targetEmailDefault: '',
  extraRecipientEmails: [],
  attendees: [],
  speakers: [],
  transcript: [],
  rawInputText: '',
  executiveSummary: 'WWDMS 배관 및 선적 도면 기준을 최종 확정했습니다.',
  keyTakeaways: ['배관 도면 Rev.3 확정'],
  actionItems: [
    {
      id: 'a-1',
      task: '도면 배포',
      assignee: '김철수',
      company: '한국해양',
      targetRecipient: '에스지더블유 홍길동',
      dueDate: '2026-11-25',
      priority: '높음',
      status: '진행',
      alarmEnabled: true,
    },
  ],
  discussions: [],
};

test('normalizeOcrCardsResponse supports both multi-card photo responses and single legacy card responses', () => {
  const multi = normalizeOcrCardsResponse({
    cards: [
      { name: ' 이영희 ', company: ' 한국물류 ', email: ' yh.lee@logis.co.kr ' },
      { name: '박민수', company: '에스지더블유', email: 'ms.park@sgw.co.kr', isInternal: true },
      { name: '', company: '', email: '' },
    ],
  });
  assert.equal(multi.length, 2);
  assert.equal(multi[0].name, '이영희');
  assert.equal(multi[0].company, '한국물류');
  assert.equal(multi[1].isInternal, true);

  const legacySingle = normalizeOcrCardsResponse({
    card: { name: '정수진', company: '대한조선', email: 'sj@daehan.co.kr' },
  });
  assert.equal(legacySingle.length, 1);
  assert.equal(legacySingle[0].name, '정수진');
});

test('annotateBatchDuplicates detects directory duplicates and intra-batch duplicates accurately', () => {
  const queue: ScannedCardQueueItem[] = [
    {
      id: 'q-1',
      sourceFileName: 'card1.jpg',
      previewUrl: null,
      rotationDeg: 0,
      status: 'done',
      selected: true,
      resolution: 'overwrite_new',
      card: {
        name: '김철수',
        title: '상무',
        company: '한국해양',
        department: '설계본부',
        email: 'cs.kim@kmarine.co.kr',
        phone: '010-1111-2222',
        isInternal: false,
      },
    },
    {
      id: 'q-2',
      sourceFileName: 'card2.jpg',
      previewUrl: null,
      rotationDeg: 0,
      status: 'done',
      selected: true,
      resolution: 'overwrite_new',
      card: {
        name: '이영희',
        title: '과장',
        company: '대한물류',
        department: '물류팀',
        email: 'yh.lee@daehan.co.kr',
        phone: '010-3333-4444',
        isInternal: false,
      },
    },
    {
      id: 'q-3',
      sourceFileName: 'card2-dup.jpg',
      previewUrl: null,
      rotationDeg: 0,
      status: 'done',
      selected: true,
      resolution: 'overwrite_new',
      card: {
        name: '이영희',
        title: '과장',
        company: '대한물류',
        department: '물류팀',
        email: 'YH.LEE@daehan.co.kr',
        phone: '010-3333-4444',
        isInternal: false,
      },
    },
  ];

  const annotated = annotateBatchDuplicates(queue, SAMPLE_DIRECTORY);
  assert.equal(annotated[0].directoryDuplicate.isDuplicate, true);
  assert.equal(annotated[0].batchDuplicateIndex, null);
  assert.equal(annotated[1].hasAnyDuplicate, false);
  assert.equal(annotated[2].directoryDuplicate.isDuplicate, false);
  assert.equal(annotated[2].batchDuplicateIndex, 1);
  assert.equal(annotated[2].hasAnyDuplicate, true);

  const summary = summarizeBatchCardQueue(annotated);
  assert.equal(summary.totalCount, 3);
  assert.equal(summary.selectedCount, 3);
  assert.equal(summary.validSelectedCount, 3);
  assert.equal(summary.duplicateSelectedCount, 2);
  assert.equal(summary.emailableSelectedCount, 3);
});

test('buildBatchCardsEmailDraft collects unique recipient emails and formats meeting summary', () => {
  const draft = buildBatchCardsEmailDraft({
    cards: [
      {
        name: '김철수',
        title: '부장',
        company: '한국해양',
        department: '',
        email: 'cs.kim@kmarine.co.kr',
        phone: '',
        isInternal: false,
      },
      {
        name: '이영희',
        title: '과장',
        company: '대한물류',
        department: '',
        email: 'yh.lee@daehan.co.kr',
        phone: '',
        isInternal: false,
      },
      {
        name: '김철수',
        title: '부장',
        company: '한국해양',
        department: '',
        email: 'CS.KIM@kmarine.co.kr',
        phone: '',
        isInternal: false,
      },
    ],
    memo: SAMPLE_MEMO,
  });

  assert.equal(draft.to, 'cs.kim@kmarine.co.kr, yh.lee@daehan.co.kr');
  assert.match(draft.subject, /WWDMS 선적 인터페이스 협의/);
  assert.match(draft.body, /한국해양 김철수 부장/);
  assert.match(draft.body, /대한물류 이영희 과장/);
  assert.match(draft.body, /배관 및 선적 도면 기준/);
  assert.match(draft.body, /에스지더블유 홍길동/);
});

test('formatKoreanPhoneNumber and parseBusinessCardRawText extract vCard, MECARD, and email signatures accurately', () => {
  assert.equal(formatKoreanPhoneNumber('+82 10 1234 5678'), '010-1234-5678');
  assert.equal(formatKoreanPhoneNumber('0234567890'), '02-3456-7890');

  const vcardParsed = parseBusinessCardRawText(`BEGIN:VCARD
VERSION:3.0
FN:박민수
ORG:SEASTAR;설계본부
TITLE:수석연구원
TEL;TYPE=CELL:+82 10 9876 5432
EMAIL:ms.park@seastar.co.kr
END:VCARD`);
  assert.equal(vcardParsed.name, '박민수');
  assert.equal(vcardParsed.company, 'SEASTAR');
  assert.equal(vcardParsed.department, '설계본부');
  assert.equal(vcardParsed.phone, '010-9876-5432');
  assert.equal(vcardParsed.isInternal, true);

  const mecardParsed = parseBusinessCardRawText(
    'MECARD:N:이영희;ORG:대한물류;TITLE:팀장;TEL:01022223333;EMAIL:yh@daehan.kr;;'
  );
  assert.equal(mecardParsed.name, '이영희');
  assert.equal(mecardParsed.company, '대한물류');
  assert.equal(mecardParsed.phone, '010-2222-3333');

  const freeformParsed = parseBusinessCardRawText(
    '㈜한국해양엔지니어링\n플랜트사업부\n홍길동 부장\nMobile: 010-5555-7777\nE-mail: gd.hong@kmarine.co.kr'
  );
  assert.equal(freeformParsed.company, '㈜한국해양엔지니어링');
  assert.equal(freeformParsed.department, '플랜트사업부');
  assert.equal(freeformParsed.name, '홍길동');
  assert.equal(freeformParsed.title, '부장');
  assert.equal(freeformParsed.phone, '010-5555-7777');
  assert.equal(freeformParsed.email, 'gd.hong@kmarine.co.kr');
});
