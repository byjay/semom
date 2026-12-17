import test from 'node:test';
import assert from 'node:assert/strict';
import type { MeetingMemo } from '../types/meeting.ts';
import {
  addCustomTopicKeyword,
  doesTextMatchKeyword,
  extractTopicKeywords,
  removeTopicKeywordFromMemo,
  resetTopicKeywordsFromMemo,
} from './topicKeywordLogic.ts';

function makeMemo(overrides: Partial<MeetingMemo> = {}): MeetingMemo {
  return {
    id: 'mom-test-1',
    docNumber: 'SGW-MOM-20261124-001',
    department: '선체설계팀',
    pageLabel: '1/1 페이지',
    author: '김민수',
    createdDate: '2026. 11. 24.',
    meetingDateTime: '2026.11.24. (화) / 14:00 ~ 15:00',
    location: '대회의실',
    topic: '',
    category: '기술·설계미팅',
    groupwareStatus: '임시저장',
    attendees: [],
    speakers: [],
    transcript: [],
    rawInputText: '',
    executiveSummary: '',
    keyTakeaways: [],
    actionItems: [],
    discussions: [],
    targetEmailDefault: '',
    ...overrides,
  };
}

test('extractTopicKeywords returns empty array for completely blank draft memo', () => {
  const blank = makeMemo();
  assert.deepEqual(extractTopicKeywords(blank), []);
});

test('extractTopicKeywords extracts weighted Korean and English domain keywords while filtering stopwords', () => {
  const memo = makeMemo({
    projectName: 'Sedms',
    topic: 'LNG선 선체설계 및 배관간섭 도면승인 협의',
    keyTakeaways: [
      '[핵심결정] Sedms 도면승인 일정을 금요일까지 확정',
      '[리스크·보완] 배관간섭 구간 HVAC 덕트 위치 재조정 필요',
    ],
    discussions: [
      {
        id: 'd1',
        order: 1,
        text: '배관간섭 해결을 위한 HVAC 덕트 간격 조정 및 선체설계 수정',
        status: 'OPEN',
        isCritical: true,
      },
      {
        id: 'd2',
        order: 2,
        text: '도면승인 체크리스트 제출 및 BOM 검수',
        status: 'CLOSE',
        isCritical: false,
      },
    ],
    rawInputText:
      '[00:12] 화자 1: 이번 회의에서 선체설계와 배관간섭 문제를 확인하겠습니다.\n[00:35] 화자 2: HVAC 덕트 간격과 BOM 수량을 다시 검토해야 합니다.',
  });

  const tags = extractTopicKeywords(memo, { maxTags: 6 });
  const labels = tags.map((t) => t.keyword.toLowerCase());

  assert.equal(tags.length <= 6, true);
  assert.equal(labels.includes('sedms'), true);
  assert.equal(labels.includes('배관간섭'), true);
  assert.equal(labels.includes('선체설계'), true);
  assert.equal(labels.includes('hvac'), true);
  // Stopwords & speaker placeholders must not leak into tags
  assert.equal(labels.includes('화자'), false);
  assert.equal(labels.includes('회의'), false);
  assert.equal(labels.includes('이번'), false);
  assert.equal(labels.includes('확인하겠'), false);
  assert.equal(labels.includes('확정하겠'), false);
});

test('extractTopicKeywords prioritizes AI/custom keywords and respects suppressed keywords', () => {
  const memo = makeMemo({
    topic: '해상풍력 하부구조물 용접 품질 점검',
    topicKeywords: ['해상풍력', '용접품질', '비파괴검사'],
    suppressedTopicKeywords: ['비파괴검사'],
  });

  const tags = extractTopicKeywords(memo);
  const labels = tags.map((t) => t.keyword);

  assert.equal(labels.includes('해상풍력'), true);
  assert.equal(labels.includes('용접품질'), true);
  assert.equal(labels.includes('비파괴검사'), false);
});

test('addCustomTopicKeyword, removeTopicKeywordFromMemo, and resetTopicKeywordsFromMemo manage tags cleanly', () => {
  let memo = makeMemo({
    topic: '조선소 공정관리 주간회의',
    discussions: [
      {
        id: 'd1',
        order: 1,
        text: '블록탑재 일정 및 크레인 가동률 점검',
        status: 'OPEN',
        isCritical: false,
      },
    ],
  });

  const added = addCustomTopicKeyword(memo, '#크레인가동률');
  memo = { ...memo, ...added };
  assert.equal(memo.topicKeywords?.includes('크레인가동률'), true);

  const removed = removeTopicKeywordFromMemo(memo, '크레인가동률');
  memo = { ...memo, ...removed };
  assert.equal(memo.topicKeywords?.includes('크레인가동률'), false);
  assert.equal(memo.suppressedTopicKeywords?.includes('크레인가동률'), true);
  assert.equal(
    extractTopicKeywords(memo).some((k) => k.keyword === '크레인가동률'),
    false
  );

  const reset = resetTopicKeywordsFromMemo();
  memo = { ...memo, ...reset };
  assert.equal(memo.topicKeywords, undefined);
  assert.equal(memo.suppressedTopicKeywords, undefined);
});

test('doesTextMatchKeyword matches case-insensitively across Korean and English text', () => {
  assert.equal(doesTextMatchKeyword('Sedms 배관간섭 도면 검토', 'sedms'), true);
  assert.equal(doesTextMatchKeyword('선체설계 변경 사항', '선체설계'), true);
  assert.equal(doesTextMatchKeyword('선체설계 변경 사항', '예산'), false);
  assert.equal(doesTextMatchKeyword('아무 텍스트', ''), true);
});
