import test from 'node:test';
import assert from 'node:assert/strict';
import type { DiscussionItem } from '../types/meeting';
import {
  extractAgendaTocTitle,
  extractMomAgendaTocItems,
} from './momTocLogic';

test('extractAgendaTocTitle extracts prefix before colon or dash separator', () => {
  assert.equal(
    extractAgendaTocTitle('선체 블록 도면 검토: 11월 말까지 승인 완료 필요', 1),
    '선체 블록 도면 검토'
  );
  assert.equal(
    extractAgendaTocTitle('[설계] 배관 간섭 확인 - 기관실 구역 도면 수정 요청', 2),
    '[설계] 배관 간섭 확인'
  );
});

test('extractAgendaTocTitle strips duplicated numbering and truncates long sentences cleanly', () => {
  assert.equal(
    extractAgendaTocTitle('1. 추진축 정렬 기준 확인. 다음 주 월요일 시운전팀과 최종 점검 예정.', 1),
    '추진축 정렬 기준 확인'
  );
  const longTitle = extractAgendaTocTitle(
    '해상풍력 하부구조물 용접 비파괴검사 일정 및 협력사 품질보증 서류 제출 기한 조율',
    3
  );
  assert.ok(Array.from(longTitle).length <= 30);
  assert.ok(longTitle.endsWith('…'));
});

test('extractAgendaTocTitle provides fallback title for empty text', () => {
  assert.equal(extractAgendaTocTitle('   ', 4), '주요 안건 4');
  assert.equal(extractAgendaTocTitle(undefined, 2), '주요 안건 2');
});

test('extractMomAgendaTocItems sorts by order, deduplicates anchors, and preserves metadata', () => {
  const sample: DiscussionItem[] = [
    {
      id: 'd-2',
      order: 2,
      text: '전기 의장 케이블 트레이 변경: 발주처 승인 대기 중',
      subLines: ['세부 도면 2종 첨부', '협력사 회신 확인'],
      status: 'OPEN',
      isCritical: true,
    },
    {
      id: 'd-1',
      order: 1,
      text: '선체 외판 도장 사양 확정',
      status: 'CLOSE',
      isCritical: false,
    },
    {
      id: 'd-2',
      order: 3,
      text: '',
      status: 'NONE',
      isCritical: false,
    },
  ];

  const items = extractMomAgendaTocItems(sample);
  assert.equal(items.length, 3);
  assert.deepEqual(
    items.map((item) => item.order),
    [1, 2, 3]
  );
  assert.equal(items[0].title, '선체 외판 도장 사양 확정');
  assert.equal(items[0].anchorId, 'mom-agenda-d-1');
  assert.equal(items[1].title, '전기 의장 케이블 트레이 변경');
  assert.equal(items[1].isCritical, true);
  assert.equal(items[1].status, 'OPEN');
  assert.equal(items[1].subLineCount, 2);
  assert.equal(items[1].anchorId, 'mom-agenda-d-2');
  assert.equal(items[2].title, '주요 안건 3');
  assert.equal(items[2].anchorId, 'mom-agenda-d-2-2');
});

test('extractMomAgendaTocItems handles null or empty arrays safely', () => {
  assert.deepEqual(extractMomAgendaTocItems(null), []);
  assert.deepEqual(extractMomAgendaTocItems(undefined), []);
  assert.deepEqual(extractMomAgendaTocItems([]), []);
});
