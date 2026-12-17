import test from 'node:test';
import assert from 'node:assert/strict';
import type { MeetingMemo, TranscriptTurn } from '../types/meeting';
import {
  buildFallbackWaveformPeaks,
  buildSummarySyncLinks,
  extractInlineTimestamp,
  findActiveTranscriptTurnId,
  formatSecondsToTimestamp,
  matchTextToBestTranscriptTurn,
  parseTimestampToSeconds,
  splitExecutiveSummarySentences,
} from './transcriptSyncLogic';

const SAMPLE_TRANSCRIPT: TranscriptTurn[] = [
  {
    id: 'tr-1',
    speakerId: 'SPK-1',
    speakerName: '김철수',
    speakerTitle: '부장',
    company: '에스지더블유',
    timestamp: '00:05',
    text: '안녕하세요. 오늘 WWDMS 물류 연동과 Sedms 공정 일정 회의를 시작하겠습니다.',
  },
  {
    id: 'tr-2',
    speakerId: 'SPK-2',
    speakerName: '박민수',
    speakerTitle: '책임',
    company: '한국물류',
    timestamp: '00:24',
    text: '배관 도면 Rev.3 수정본은 이번 주 목요일까지 최종 검증해서 회신드리겠습니다.',
  },
  {
    id: 'tr-3',
    speakerId: 'SPK-3',
    speakerName: '이영희',
    speakerTitle: '과장',
    company: '한국물류',
    timestamp: '00:48',
    text: '선적 일정이 3일 지연될 리스크가 있어 긴급 물류 예비 라인을 검토해야 합니다.',
  },
];

test('parseTimestampToSeconds and formatSecondsToTimestamp convert MM:SS, HH:MM:SS, and bracketed strings', () => {
  assert.equal(parseTimestampToSeconds('00:24'), 24);
  assert.equal(parseTimestampToSeconds('[01:15]'), 75);
  assert.equal(parseTimestampToSeconds('1:02:05'), 3725);
  assert.equal(parseTimestampToSeconds('14.5s'), 14.5);
  assert.equal(parseTimestampToSeconds('invalid'), -1);

  assert.equal(formatSecondsToTimestamp(24), '00:24');
  assert.equal(formatSecondsToTimestamp(75), '01:15');
  assert.equal(formatSecondsToTimestamp(3725), '01:02:05');
  assert.equal(extractInlineTimestamp('[일정] 배관 도면 확인 [00:24]'), '00:24');
});

test('matchTextToBestTranscriptTurn resolves explicit timestamps and Korean semantic similarity accurately', () => {
  const bySemantic = matchTextToBestTranscriptTurn(
    '배관 도면 Rev.3 목요일 최종 검증 회신',
    SAMPLE_TRANSCRIPT
  );
  assert.ok(bySemantic);
  assert.equal(bySemantic.turnId, 'tr-2');
  assert.equal(bySemantic.timestamp, '00:24');
  assert.equal(bySemantic.seconds, 24);
  assert.equal(bySemantic.matchSource, 'semantic_similarity');

  const byRisk = matchTextToBestTranscriptTurn(
    '선적 지연 리스크 및 예비 라인 검토',
    SAMPLE_TRANSCRIPT
  );
  assert.ok(byRisk);
  assert.equal(byRisk.turnId, 'tr-3');
  assert.equal(byRisk.seconds, 48);

  const byExplicit = matchTextToBestTranscriptTurn(
    '개회 인사',
    SAMPLE_TRANSCRIPT,
    '00:48'
  );
  assert.ok(byExplicit);
  assert.equal(byExplicit.turnId, 'tr-3');
  assert.equal(byExplicit.matchSource, 'explicit_timestamp');
});

test('findActiveTranscriptTurnId tracks active utterance during audio playback', () => {
  assert.equal(findActiveTranscriptTurnId(SAMPLE_TRANSCRIPT, 0), 'tr-1');
  assert.equal(findActiveTranscriptTurnId(SAMPLE_TRANSCRIPT, 12), 'tr-1');
  assert.equal(findActiveTranscriptTurnId(SAMPLE_TRANSCRIPT, 24), 'tr-2');
  assert.equal(findActiveTranscriptTurnId(SAMPLE_TRANSCRIPT, 47), 'tr-2');
  assert.equal(findActiveTranscriptTurnId(SAMPLE_TRANSCRIPT, 52), 'tr-3');
});

test('buildSummarySyncLinks builds bidirectional forward and reverse links across summary, takeaways, discussions, and actions', () => {
  const memo: MeetingMemo = {
    id: 'mom-sync-1',
    docNumber: 'DOC-2026-01',
    department: '설계팀',
    pageLabel: '1/1',
    author: '김철수',
    createdDate: '2026. 11. 22.',
    meetingDateTime: '2026.11.22. / 14:00',
    location: '본사',
    topic: 'WWDMS · Sedms 연동 회의',
    category: '기술·설계미팅',
    groupwareStatus: 'SGW 등록완료',
    targetEmailDefault: 'minsoo.park@korealogis.co.kr',
    attendees: [],
    speakers: [],
    transcript: SAMPLE_TRANSCRIPT,
    rawInputText: '',
    executiveSummary:
      '금일 WWDMS 및 Sedms 공정 일정을 점검했습니다. 배관 도면 Rev.3는 목요일까지 최종 검증하기로 합의했습니다. 선적 지연 리스크 대응을 위해 예비 물류 라인을 검토합니다.',
    keyTakeaways: [
      '[기술] 배관 도면 Rev.3 수정본 목요일까지 검증 완료',
      '[리스크] 선적 3일 지연 우려에 따른 예비 라인 확보',
    ],
    takeawayTimestamps: ['', '00:48'],
    actionItems: [
      {
        id: 'act-1',
        task: '배관 도면 Rev.3 최종 검증 회신',
        assignee: '박민수',
        company: '한국물류',
        dueDate: '2026-11-26',
        priority: '긴급',
        status: '진행',
      },
    ],
    discussions: [
      {
        id: 'disc-1',
        order: 1,
        text: '선적 일정 3일 지연 리스크 및 긴급 물류 예비 라인 검토',
        status: 'OPEN',
        isCritical: true,
        sentiment: '부정',
      },
    ],
  };

  assert.equal(splitExecutiveSummarySentences(memo.executiveSummary).length, 3);
  const index = buildSummarySyncLinks(memo);

  assert.equal(index.takeaways[0].match?.turnId, 'tr-2');
  assert.equal(index.takeaways[1].match?.turnId, 'tr-3');
  assert.equal(index.discussionsById['disc-1']?.turnId, 'tr-3');
  assert.equal(index.actionsById['act-1']?.turnId, 'tr-2');
  assert.ok((index.reverseTurnMap['tr-3'] || []).length >= 2);

  const peaks = buildFallbackWaveformPeaks(SAMPLE_TRANSCRIPT, 32);
  assert.equal(peaks.length, 32);
  assert.ok(peaks.every((p) => p >= 0.18 && p <= 1));
});
