import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeetingMemo } from '../types/meeting';
import { buildPendingTodosSummaryReport } from './calendarLogic';
import { generateMarkdownReport } from './momLogic';
import {
  buildExportFilename,
  buildTodoSummaryHtmlDocument,
  generateActionItemsCsv,
  generateCombinedPackageHtmlDocument,
  generateSummaryReportHtmlDocument,
  wrapHtmlForWordDocument,
} from './reportExportLogic';

function makeFixtureMemo(overrides: Partial<MeetingMemo> = {}): MeetingMemo {
  return {
    id: 'memo-test-1',
    docNumber: 'MOM-2026-001',
    projectName: 'Sedms',
    category: '공정·업무협의',
    organizationName: 'SEASTAR',
    organizationSubtitle: 'World Shipbuilding & Offshore Design Provider',
    department: '설계기획팀',
    pageLabel: '1/1 페이지',
    author: '홍길동',
    createdDate: '2026. 11. 24.',
    meetingDateTime: '2026. 11. 24. (화) 10:00 ~ 11:00',
    location: '본사 대회의실',
    hostCompany: 'SEASTAR',
    hostPerson: '홍길동',
    topic: '선체 설계 일정 및 도면 <승인> 협의',
    targetEmailDefault: 'partner@example.com',
    rawInputText: '원문 테스트',
    attendees: [
      {
        id: 'att-1',
        name: '홍길동',
        title: '팀장',
        company: 'SEASTAR',
        email: 'hong@seastar.kr',
        isInternal: true,
      },
      {
        id: 'att-2',
        name: '김파트너',
        title: '부장',
        company: '파트너중공업',
        email: 'kim@partner.kr',
        isInternal: false,
      },
    ],
    speakers: [],
    transcript: [],
    executiveSummary: '선체 도면 승인 일정 확정 및 리스크 완화 방안 합의.',
    reportConclusion: '11월 말까지 1차 구조도면 제출 완료 권고.',
    keyTakeaways: ['구조도면 납기 11/30 확정', '용접 사양 검토 완료'],
    takeawayTimestamps: ['01:12', '04:05'],
    discussions: [
      {
        id: 'd-1',
        order: 1,
        text: '용접 검사 지연 리스크 점검 필요',
        status: 'OPEN',
        isCritical: true,
        ownerCompany: '파트너중공업',
        dueDate: '2026-11-30',
        sourceTimestamp: '01:12',
      },
      {
        id: 'd-2',
        order: 2,
        text: '기본 도면 승인 완료',
        status: 'CLOSE',
        isCritical: false,
      },
    ],
    actionItems: [
      {
        id: 'a-1',
        task: '구조 도면 "최종본" 송부',
        assignee: '김파트너',
        company: '파트너중공업',
        targetRecipient: 'SEASTAR 홍길동',
        dueDate: '2026-11-30',
        priority: '긴급',
        status: '진행',
        alarmEnabled: true,
      },
    ],
    groupwareStatus: 'SGW 등록완료',
    ...overrides,
  };
}

test('generateSummaryReportHtmlDocument includes summary, metrics, takeaways, discussions, actions, conclusion, and uses pure hex CSS', () => {
  const memo = makeFixtureMemo();
  const html = generateSummaryReportHtmlDocument(memo);

  assert.match(html, /id="summary-export-sheet"/);
  assert.match(html, /선체 도면 승인 일정 확정/);
  assert.match(html, /11월 말까지 1차 구조도면 제출 완료 권고/);
  assert.match(html, /구조도면 납기 11\/30 확정/);
  assert.match(html, /01:12/);
  assert.match(html, /용접 검사 지연 리스크 점검 필요/);
  assert.match(html, /김파트너/);
  // Must HTML-escape user-provided <승인> in topic
  assert.match(html, /&lt;승인&gt;/);
  // Pure hex styling so html2canvas never fails on oklch()
  assert.equal(html.includes('oklch('), false);
});

test('generateCombinedPackageHtmlDocument contains both MOM sheet and Summary sheet separated by page break', () => {
  const memo = makeFixtureMemo();
  const html = generateCombinedPackageHtmlDocument(memo);

  assert.match(html, /id="mom-export-sheet"/);
  assert.match(html, /id="summary-export-sheet"/);
  assert.match(html, /class="sheet-divider"/);
  assert.equal(html.includes('oklch('), false);
});

test('wrapHtmlForWordDocument prepends UTF-8 BOM and Word XML namespaces', () => {
  const html = generateSummaryReportHtmlDocument(makeFixtureMemo());
  const doc = wrapHtmlForWordDocument(html);

  assert.equal(doc.startsWith('\uFEFF'), true);
  assert.match(doc, /urn:schemas-microsoft-com:office:word/);
  assert.match(doc, /<w:WordDocument>/);
});

test('generateActionItemsCsv produces BOM-prefixed CSV with properly quoted fields', () => {
  const csv = generateActionItemsCsv(makeFixtureMemo());
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.match(csv, /문서번호,프로젝트,회의안건/);
  assert.match(csv, /"구조 도면 ""최종본"" 송부"/);
  assert.match(csv, /2026-11-30/);
});

test('buildExportFilename formats kind-specific safe filenames', () => {
  const memo = makeFixtureMemo();
  assert.equal(buildExportFilename(memo, 'mom', 'pdf'), 'MOM-2026-001.pdf');
  assert.equal(
    buildExportFilename(memo, 'combined', 'doc'),
    'MOM-2026-001_통합_MOM_요약보고서.doc'
  );
  assert.equal(
    buildExportFilename(memo, 'summary', 'html'),
    'MOM-2026-001_경영진_요약보고서.html'
  );
  assert.equal(
    buildExportFilename(memo, 'combined', 'csv'),
    'MOM-2026-001_실행과제.csv'
  );
});

test('generateMarkdownReport keeps section numbering sequential when reportConclusion is empty', () => {
  const mdNoConclusion = generateMarkdownReport(
    makeFixtureMemo({ reportConclusion: '' })
  );
  assert.match(mdNoConclusion, /## 1\. 참석자/);
  assert.match(mdNoConclusion, /## 2\. 종합 핵심 요약/);
  assert.match(mdNoConclusion, /## 3\. 핵심 정리 포인트/);
  assert.match(mdNoConclusion, /## 4\. 상세 논의 안건/);
  assert.match(mdNoConclusion, /## 5\. 회사별 · 담당자별 실행 과제/);

  const mdWithConclusion = generateMarkdownReport(makeFixtureMemo());
  assert.match(mdWithConclusion, /## 3\. 결론 및 권고사항/);
  assert.match(mdWithConclusion, /## 4\. 핵심 정리 포인트/);
  assert.match(mdWithConclusion, /## 6\. 회사별 · 담당자별 실행 과제/);
});

test('buildTodoSummaryHtmlDocument outputs structured A4 report table for pending todos', () => {
  const report = buildPendingTodosSummaryReport(
    [
      {
        id: 't1',
        company: '파트너중공업',
        projectName: 'Sedms',
        task: '도면 검토 제출',
        assignee: '김파트너',
        dueDate: '2026-11-24',
        priority: '긴급',
        completed: false,
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ],
    { scopeLabel: '전체 미완료 To-Do' }
  );

  const html = buildTodoSummaryHtmlDocument(report);
  assert.match(html, /id="todo-summary-export-sheet"/);
  assert.match(html, /파트너중공업/);
  assert.match(html, /도면 검토 제출/);
  assert.equal(html.includes('oklch('), false);
});
