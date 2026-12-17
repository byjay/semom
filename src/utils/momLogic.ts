import type {
  ActionItemStatus,
  Attendee,
  CompanyTodoItem,
  DirectoryContact,
  DiscussionItem,
  DiscussionSentiment,
  DiscussionStatus,
  DualAsrVerificationSummary,
  EmailDispatchType,
  GroupwareCategory,
  KeyActionItem,
  MeetingMemo,
  SpeakerCluster,
  TranscriptTurn,
  TripleAnalysisSummary,
  VoiceAcousticAnalysis,
} from '../types/meeting.ts';
import { attachAcousticMetricsToSpeakers } from './voiceAcousticDiarizer.ts';
import {
  extractTopicKeywords,
  normalizeKeywordLabel,
} from './topicKeywordLogic.ts';

const KOREAN_DAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatAutoDocDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}. ${month}. ${day}.`;
}

export function formatAutoMeetingDateTime(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const weekday = KOREAN_DAYS[date.getDay()];
  const startHour = pad2(date.getHours());
  const startMin = pad2(date.getMinutes());
  const endDate = new Date(date.getTime() + 60 * 60 * 1000);
  const endHour = pad2(endDate.getHours());
  const endMin = pad2(endDate.getMinutes());
  return `${year}.${month}.${day}. (${weekday}) / ${startHour}:${startMin} ~ ${endHour}:${endMin}`;
}

export function generateDocumentCode(
  date: Date = new Date(),
  sequence = 1
): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const seq = String(Math.max(1, sequence)).padStart(3, '0');
  return `SGW-MOM-${year}${month}${day}-${seq}`;
}

export interface CompanyAttendeeGroup {
  company: string;
  membersLine: string;
  attendees: Attendee[];
}

export function groupAttendeesByCompany(
  attendees: Attendee[]
): CompanyAttendeeGroup[] {
  const order: string[] = [];
  const buckets = new Map<string, Attendee[]>();

  for (const person of attendees) {
    const companyName = (person.company || '').trim() || '기타 소속';
    if (!buckets.has(companyName)) {
      order.push(companyName);
      buckets.set(companyName, []);
    }
    buckets.get(companyName)!.push(person);
  }

  return order.map((company) => {
    const list = buckets.get(company)!;
    const membersLine = list
      .map((a) => `${a.name}${a.title ? ` ${a.title}` : ''}`.trim())
      .join(', ');
    return {
      company,
      membersLine,
      attendees: list,
    };
  });
}

export function applySpeakerMappingsToTranscript(
  turns: TranscriptTurn[],
  speakers: SpeakerCluster[]
): TranscriptTurn[] {
  const map = new Map<string, SpeakerCluster>();
  for (const spk of speakers) {
    map.set(spk.speakerId, spk);
  }

  return turns.map((turn) => {
    const matched = map.get(turn.speakerId);
    if (!matched) {
      return turn;
    }
    return {
      ...turn,
      speakerName: matched.assignedName.trim() || turn.speakerName,
      speakerTitle: matched.assignedTitle.trim() || turn.speakerTitle,
      company: matched.assignedCompany.trim() || turn.company,
    };
  });
}

export function syncAttendeesFromSpeakers(
  existingAttendees: Attendee[],
  speakers: SpeakerCluster[],
  organizationName?: string
): Attendee[] {
  const result: Attendee[] = [...existingAttendees];
  const orgNorm = (organizationName || '').trim().toUpperCase();
  for (const spk of speakers) {
    const name = spk.assignedName.trim();
    const company = spk.assignedCompany.trim();
    const title = spk.assignedTitle.trim();
    const email = (spk.email || '').trim();
    if (!name || name.startsWith('화자 ')) continue;

    const spkAttId = `att-${spk.speakerId}`;
    const existingByIdIdx = result.findIndex((a) => a.id === spkAttId);
    const existingByNameIdx = result.findIndex(
      (a) =>
        a.name.trim() === name &&
        (a.company.trim() === company || !a.company.trim() || a.company.trim() === '미지정')
    );

    const targetIdx =
      existingByIdIdx >= 0 ? existingByIdIdx : existingByNameIdx;

    const isInternal = Boolean(orgNorm && company.toUpperCase() === orgNorm);

    if (targetIdx >= 0) {
      const curr = result[targetIdx];
      result[targetIdx] = {
        ...curr,
        name,
        title: title || curr.title,
        company: company && company !== '미지정' ? company : curr.company || '미지정',
        email: email || curr.email || '',
        isInternal: curr.isInternal ?? isInternal,
      };
    } else {
      result.push({
        id: spkAttId,
        name,
        title,
        company: company || '미지정',
        email,
        isInternal,
      });
    }
  }
  return result;
}

export function autoMatchSpeakersWithDirectory(
  speakers: SpeakerCluster[],
  directory: DirectoryContact[]
): SpeakerCluster[] {
  return speakers.map((spk) => {
    const emailNorm = (spk.email || '').trim().toLowerCase();
    const nameNorm = spk.assignedName.trim();
    const matched = directory.find(
      (d) =>
        (emailNorm && d.email.trim().toLowerCase() === emailNorm) ||
        (nameNorm && !nameNorm.startsWith('화자 ') && d.name.trim() === nameNorm)
    );
    if (!matched) return spk;
    return {
      ...spk,
      assignedName: matched.name,
      assignedTitle: matched.title || spk.assignedTitle,
      assignedCompany:
        matched.company ||
        (spk.assignedCompany !== '미지정' ? spk.assignedCompany : '미지정'),
      email: matched.email || spk.email || '',
    };
  });
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseEmailList(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export interface EmailValidationResult {
  valid: boolean;
  errors: string[];
  toList: string[];
  ccList: string[];
}

export function validateEmailDispatchInput(input: {
  to: string;
  cc?: string;
  subject: string;
  body: string;
}): EmailValidationResult {
  const errors: string[] = [];
  const toList = parseEmailList(input.to || '');
  const ccList = parseEmailList(input.cc || '');

  if (toList.length === 0) {
    errors.push('수신자 이메일 주소를 1개 이상 입력해 주세요.');
  } else {
    const invalidTo = toList.filter((addr) => !EMAIL_REGEX.test(addr));
    if (invalidTo.length > 0) {
      errors.push(`올바르지 않은 수신자 이메일: ${invalidTo.join(', ')}`);
    }
  }

  const invalidCc = ccList.filter((addr) => !EMAIL_REGEX.test(addr));
  if (invalidCc.length > 0) {
    errors.push(`올바르지 않은 참조(CC) 이메일: ${invalidCc.join(', ')}`);
  }

  if (!input.subject || !input.subject.trim()) {
    errors.push('이메일 제목을 입력해 주세요.');
  }

  if (!input.body || !input.body.trim()) {
    errors.push('이메일 본문 내용을 입력해 주세요.');
  }

  return {
    valid: errors.length === 0,
    errors,
    toList,
    ccList,
  };
}

export function escapeHtml(raw: string): string {
  return String(raw)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function generateMomHtmlDocument(memo: MeetingMemo): string {
  const groups = groupAttendeesByCompany(memo.attendees);
  const colCount = Math.max(1, groups.length);

  const companyHeaders =
    groups.length > 0
      ? groups
          .map(
            (g) =>
              `<th style="border:1px solid #0f172a;padding:6px 10px;background:#f8fafc;font-weight:600;text-align:center;">${escapeHtml(
                g.company
              )}</th>`
          )
          .join('')
      : `<th style="border:1px solid #0f172a;padding:6px 10px;background:#f8fafc;">참석자</th>`;

  const companyMembers =
    groups.length > 0
      ? groups
          .map(
            (g) =>
              `<td style="border:1px solid #0f172a;padding:6px 10px;text-align:left;">${escapeHtml(
                g.membersLine || '-'
              )}</td>`
          )
          .join('')
      : `<td style="border:1px solid #0f172a;padding:6px 10px;">-</td>`;

  const discussionRows = memo.discussions
    .map((item) => {
      const textColor = item.isCritical ? '#dc2626' : '#0f172a';
      const fontWeight = item.isCritical ? '700' : '400';
      const subLinesHtml =
        item.subLines && item.subLines.length > 0
          ? `<div style="margin-top:4px;padding-left:16px;font-weight:400;color:${
              item.isCritical ? '#b91c1c' : '#334155'
            };">${item.subLines
              .map((line) => `<div>${escapeHtml(line)}</div>`)
              .join('')}</div>`
          : '';
      const openMark = item.status === 'OPEN' ? '○' : '';
      const closeMark = item.status === 'CLOSE' ? '✓' : '';

      return `
        <tr>
          <td style="border:1px solid #0f172a;padding:7px 10px;vertical-align:top;color:${textColor};font-weight:${fontWeight};line-height:1.48;">
            <div>${item.order}. ${escapeHtml(item.text)}</div>
            ${subLinesHtml}
          </td>
          <td style="border:1px solid #0f172a;padding:7px 6px;text-align:center;vertical-align:middle;font-weight:700;color:#b45309;">${openMark}</td>
          <td style="border:1px solid #0f172a;padding:7px 6px;text-align:center;vertical-align:middle;font-weight:700;color:#15803d;">${closeMark}</td>
        </tr>`;
    })
    .join('');

  const rawOrg = (memo.organizationName || '').trim();
  const brandName =
    !rawOrg || rawOrg === 'SGW Groupware' ? 'SEASTAR' : rawOrg;
  const rawSubtitle = (memo.organizationSubtitle || '').trim();
  const brandSubtitle =
    !rawSubtitle || rawSubtitle === 'Smart Groupware · Minutes of Meeting'
      ? 'World Shipbuilding & Offshore Design Provider'
      : rawSubtitle;

  const discussionBody =
    memo.discussions.length > 0
      ? `${discussionRows}
        <tr style="height:100%;">
          <td style="border:1px solid #0f172a;padding:6px 10px;">&nbsp;</td>
          <td style="border:1px solid #0f172a;padding:6px 6px;">&nbsp;</td>
          <td style="border:1px solid #0f172a;padding:6px 6px;">&nbsp;</td>
        </tr>`
      : `<tr style="height:100%;">
          <td style="border:1px solid #0f172a;padding:24px 12px;text-align:center;vertical-align:middle;color:#64748b;">등록된 상세 논의사항이 없습니다.</td>
          <td style="border:1px solid #0f172a;padding:6px 6px;">&nbsp;</td>
          <td style="border:1px solid #0f172a;padding:6px 6px;">&nbsp;</td>
        </tr>`;

  const hostLabel =
    [
      (memo.hostCompany || '').trim() || brandName,
      (memo.hostPerson || '').trim() || (memo.author || '').trim(),
    ]
      .filter(Boolean)
      .join(' · ') || '-';

  const sortedActionsForMom = [...memo.actionItems].sort((a, b) => {
    const cmpCompany = (a.company || '미지정').localeCompare(
      b.company || '미지정',
      'ko'
    );
    if (cmpCompany !== 0) return cmpCompany;
    return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
  });

  const actionPlanRows =
    sortedActionsForMom.length > 0
      ? sortedActionsForMom
          .map((item) => {
            const st = item.status || '진행';
            const stColor =
              st === '완료'
                ? '#15803d'
                : item.priority === '긴급'
                  ? '#dc2626'
                  : '#b45309';
            return `
        <tr>
          <td style="border:1px solid #0f172a;padding:6px 8px;font-weight:600;text-align:center;background:#f8fafc;">${escapeHtml(
            item.company || '미지정'
          )}</td>
          <td style="border:1px solid #0f172a;padding:6px 8px;text-align:center;">${escapeHtml(
            item.assignee || '미지정'
          )}</td>
          <td style="border:1px solid #0f172a;padding:6px 8px;text-align:center;font-weight:700;color:#1d4ed8;white-space:nowrap;">${escapeHtml(
            item.dueDate || '-'
          )}</td>
          <td style="border:1px solid #0f172a;padding:6px 8px;text-align:center;color:#334155;">${escapeHtml(
            item.targetRecipient || hostLabel
          )}</td>
          <td style="border:1px solid #0f172a;padding:6px 8px;line-height:1.45;">${escapeHtml(
            item.task || '-'
          )}</td>
          <td style="border:1px solid #0f172a;padding:6px 6px;text-align:center;font-weight:700;color:${stColor};white-space:nowrap;">${escapeHtml(
            st
          )}</td>
        </tr>`;
          })
          .join('')
      : `<tr><td colspan="6" style="border:1px solid #0f172a;padding:14px 12px;text-align:center;color:#64748b;">등록된 회사·담당자별 실행 계획이 없습니다.</td></tr>`;

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(memo.topic || memo.docNumber || 'MINUTES of MEETING')} - MINUTES of MEETING</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #fff; }
  .sheet { width: 746px; max-width: 100%; min-height: 1060px; margin: 0 auto; background: #fff; display: flex; flex-direction: column; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  td, th { word-break: break-word; overflow-wrap: anywhere; }
  @page { size: A4 portrait; margin: 10mm; }
  @media print { body { padding: 0; margin: 0; } .sheet { min-height: 277mm; } }
</style>
</head>
<body>
<div class="sheet" id="mom-export-sheet">
  <div class="mom-block" style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;gap:16px;">
    <div>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <svg width="46" height="42" viewBox="0 0 48 44" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M27 36C14 33 7 24 8 11C10 21 17 28 31 32.5L27 36Z" fill="#9CC2E5"/>
          <path d="M32 34C18 30 12 20 14 7C16 18 22 25.5 36 30.5L32 34Z" fill="#4D88C4"/>
          <path d="M37 32C23.5 27.5 18 17.5 20.5 4C22.5 15.5 28 23 41 28.5L37 32Z" fill="#1A4D8C"/>
        </svg>
        <div>
          <div style="font-size:24px;font-weight:900;letter-spacing:-0.02em;color:#C81E1E;line-height:1;">${escapeHtml(brandName)}</div>
          <div style="font-size:10px;font-style:italic;color:#1E3A5F;margin-top:2px;">${escapeHtml(brandSubtitle)}</div>
        </div>
      </div>
      <div style="font-size:27px;font-weight:900;letter-spacing:-0.01em;color:#000000;">MINUTES of MEETING</div>
    </div>
    <table style="width:248px;font-size:12px;">
      <tr><td style="border:1px solid #0f172a;padding:5px 8px;background:#ffffff;width:90px;text-align:center;font-weight:500;">부 서</td><td style="border:1px solid #0f172a;padding:5px 8px;text-align:center;">${escapeHtml(memo.department || '')}</td></tr>
      <tr><td style="border:1px solid #0f172a;padding:5px 8px;background:#ffffff;text-align:center;font-weight:500;">페이지번호</td><td style="border:1px solid #0f172a;padding:5px 8px;text-align:center;">${escapeHtml(memo.pageLabel || '1/1 페이지')}</td></tr>
      <tr><td style="border:1px solid #0f172a;padding:5px 8px;background:#ffffff;text-align:center;font-weight:500;">작 성 자</td><td style="border:1px solid #0f172a;padding:5px 8px;text-align:center;">${escapeHtml(memo.author || '-')}</td></tr>
      <tr><td style="border:1px solid #0f172a;padding:5px 8px;background:#ffffff;text-align:center;font-weight:500;">작성일자</td><td style="border:1px solid #0f172a;padding:5px 8px;text-align:center;">${escapeHtml(memo.createdDate)}</td></tr>
    </table>
  </div>

  <table class="mom-block" style="table-layout:fixed;">
    <colgroup>
      <col style="width:104px;" />
      <col />
      <col style="width:88px;" />
      <col style="width:176px;" />
    </colgroup>
    <tr>
      <th style="border:1px solid #0f172a;padding:6px 10px;background:#e2e8f0;text-align:center;">Date / Time</th>
      <td style="border:1px solid #0f172a;padding:6px 10px;color:#dc2626;font-weight:700;">${escapeHtml(memo.meetingDateTime)}</td>
      <th style="border:1px solid #0f172a;padding:6px 10px;background:#e2e8f0;text-align:center;">Location</th>
      <td style="border:1px solid #0f172a;padding:6px 10px;text-align:center;">${escapeHtml(memo.location || '-')}</td>
    </tr>
    <tr>
      <th style="border:1px solid #0f172a;padding:6px 10px;background:#e2e8f0;text-align:center;">주최 / 주관</th>
      <td style="border:1px solid #0f172a;padding:6px 10px;font-weight:600;" colspan="3">${escapeHtml(hostLabel)}</td>
    </tr>
  </table>
  <table class="mom-block" style="table-layout:fixed;margin-top:-1px;margin-bottom:12px;">
    <colgroup>
      <col style="width:104px;" />
      ${Array.from({ length: colCount })
        .map(() => '<col />')
        .join('')}
    </colgroup>
    <tr>
      <th style="border:1px solid #0f172a;padding:6px 10px;background:#e2e8f0;text-align:center;" rowspan="2">Attendees</th>
      ${companyHeaders}
    </tr>
    <tr>
      ${companyMembers}
    </tr>
    <tr>
      <th style="border:1px solid #0f172a;padding:6px 10px;background:#e2e8f0;text-align:center;">Topic</th>
      <td style="border:1px solid #0f172a;padding:6px 10px;font-weight:600;" colspan="${colCount}">${escapeHtml(memo.topic || '-')}</td>
    </tr>
  </table>

  <div style="flex:1;display:flex;flex-direction:column;margin-bottom:14px;">
    <table style="table-layout:fixed;flex:1;height:100%;">
      <colgroup>
        <col />
        <col style="width:64px;" />
        <col style="width:64px;" />
      </colgroup>
      <thead>
        <tr style="background:#333333;color:#ffffff;">
          <th style="border:1px solid #0f172a;padding:7px 10px;text-align:center;">상 세 내 용 (Discussion)</th>
          <th style="border:1px solid #0f172a;padding:7px 8px;width:64px;text-align:center;">OPEN</th>
          <th style="border:1px solid #0f172a;padding:7px 8px;width:64px;text-align:center;">CLOSE</th>
        </tr>
      </thead>
      <tbody>
        ${discussionBody}
      </tbody>
    </table>
  </div>

  <table style="table-layout:fixed;">
    <colgroup>
      <col style="width:96px;" />
      <col style="width:76px;" />
      <col style="width:88px;" />
      <col style="width:118px;" />
      <col />
      <col style="width:54px;" />
    </colgroup>
    <thead>
      <tr style="background:#333333;color:#ffffff;">
        <th colspan="6" style="border:1px solid #0f172a;padding:7px 10px;text-align:center;font-size:12.5px;">회사별 · 담당자별 실행 과제 및 To-Do (Action Plan — 누가 · 언제까지 · 누구에게 · 무엇을)</th>
      </tr>
      <tr style="background:#e2e8f0;color:#0f172a;">
        <th style="border:1px solid #0f172a;padding:6px 8px;text-align:center;">담당 회사</th>
        <th style="border:1px solid #0f172a;padding:6px 8px;text-align:center;">담당자</th>
        <th style="border:1px solid #0f172a;padding:6px 8px;text-align:center;">기한(언제까지)</th>
        <th style="border:1px solid #0f172a;padding:6px 8px;text-align:center;">대상(누구에게)</th>
        <th style="border:1px solid #0f172a;padding:6px 8px;text-align:center;">실행 내용(무엇을)</th>
        <th style="border:1px solid #0f172a;padding:6px 6px;text-align:center;">상태</th>
      </tr>
    </thead>
    <tbody>
      ${actionPlanRows}
    </tbody>
  </table>
</div>
</body>
</html>`;
}

export type TtsBriefingMode = 'summary' | 'dialogue' | 'report';

export interface TtsPreparedScript {
  mode: TtsBriefingMode;
  singleText: string;
  dialogueParts: Array<{
    speaker: string;
    voiceName: string;
    style: string;
    text: string;
  }>;
}

export function buildTtsScriptFromMemo(
  memo: MeetingMemo,
  mode: TtsBriefingMode
): TtsPreparedScript {
  if (mode === 'summary') {
    const keyPoints = memo.keyTakeaways.slice(0, 4).join('. ');
    const urgentActions = memo.actionItems
      .slice(0, 3)
      .map((a) => `${a.company} ${a.assignee}: ${a.task} (${a.dueDate})`)
      .join('. ');

    const singleText = [
      `회의록 브리핑입니다. 안건은 ${memo.topic || '미지정'} 입니다.`,
      `회의 일시는 ${memo.meetingDateTime}, 장소는 ${memo.location || '미지정'} 입니다.`,
      memo.executiveSummary ? `핵심 요약입니다. ${memo.executiveSummary}` : '',
      keyPoints ? `주요 정리 사항입니다. ${keyPoints}.` : '',
      urgentActions ? `주요 실행 과제입니다. ${urgentActions}.` : '',
    ]
      .filter(Boolean)
      .join(' ');

    return {
      mode: 'summary',
      singleText,
      dialogueParts: [],
    };
  }

  if (mode === 'report') {
    const attendeeLine = groupAttendeesByCompany(memo.attendees)
      .map((g) => `${g.company} ${g.membersLine}`)
      .join(', ');
    const discussionLines = memo.discussions
      .map(
        (d) =>
          `${d.order}번 안건${d.isCritical ? ' (중요)' : ''}, ${d.text}${
            d.status !== 'NONE' ? `, 상태 ${d.status}` : ''
          }.`
      )
      .join(' ');
    const actionLines = memo.actionItems
      .map(
        (a) =>
          `${a.company} ${a.assignee} 담당, ${a.task}, 마감일 ${a.dueDate}.`
      )
      .join(' ');

    const singleText = [
      `공식 회의록 전체 보고입니다. 문서번호 ${memo.docNumber}${
        memo.projectName ? `, 프로젝트 ${memo.projectName}` : ''
      }.`,
      `안건은 ${memo.topic || '미지정'}, 회의 일시는 ${memo.meetingDateTime}, 장소는 ${
        memo.location || '미지정'
      } 입니다.`,
      attendeeLine ? `참석자는 ${attendeeLine} 입니다.` : '',
      memo.executiveSummary ? `종합 요약입니다. ${memo.executiveSummary}` : '',
      discussionLines ? `상세 논의사항입니다. ${discussionLines}` : '',
      actionLines ? `실행 과제 및 일정입니다. ${actionLines}` : '',
      memo.reportConclusion ? `결론 및 권고사항입니다. ${memo.reportConclusion}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    return {
      mode: 'report',
      singleText,
      dialogueParts: [],
    };
  }

  // Dual-speaker dialogue mode for gemini-3.8-flash-tts multiSpeakerVoiceConfig (requires exactly 2 speakers)
  const groups = groupAttendeesByCompany(memo.attendees);
  const speakerAName = groups[0]?.company || '화자A';
  const speakerBName = groups[1]?.company || '화자B';

  const turns = memo.transcript.slice(0, 6);
  const dialogueParts =
    turns.length >= 2
      ? turns.map((turn, idx) => {
          const isFirstCompany =
            turn.company === speakerAName || idx % 2 === 0;
          const speakerLabel = isFirstCompany ? 'Host' : 'Partner';
          return {
            speaker: speakerLabel,
            voiceName: isFirstCompany ? 'Charon' : 'Kore',
            style: isFirstCompany
              ? 'Calm, authoritative shipbuilding engineering director'
              : 'Clear, cooperative client engineering executive',
            text: `${turn.speakerName} (${turn.company}): ${turn.text}`,
          };
        })
      : [
          {
            speaker: 'Host',
            voiceName: 'Charon',
            style: 'Calm, authoritative meeting host',
            text: `${speakerAName} 측 보고입니다. ${memo.executiveSummary}`,
          },
          {
            speaker: 'Partner',
            voiceName: 'Kore',
            style: 'Clear, cooperative partner representative',
            text: `${speakerBName} 확인했습니다. ${
              memo.keyTakeaways[0] || '합의된 일정대로 진행하겠습니다.'
            }`,
          },
        ];

  return {
    mode: 'dialogue',
    singleText: dialogueParts.map((p) => p.text).join('\n'),
    dialogueParts,
  };
}

export interface CategorySlice {
  category: string;
  count: number;
  percentage: number;
  color: string;
  latestTopic: string;
  latestMeetingId: string;
}

export interface CategoryDistributionResult {
  total: number;
  slices: CategorySlice[];
}

const CATEGORY_COLORS: Record<string, string> = {
  '공정·업무협의': '#1D4ED8',
  '기술·설계미팅': '#0F3A60',
  '주간정기회의': '#16A34A',
  '경영·계약협의': '#D97706',
};

const FALLBACK_COLORS = ['#1D4ED8', '#0F3A60', '#16A34A', '#D97706', '#475569'];

export function computeCategoryDistribution(
  meetings: MeetingMemo[]
): CategoryDistributionResult {
  const total = meetings.length;
  if (total === 0) {
    return { total: 0, slices: [] };
  }

  const buckets = new Map<
    string,
    { count: number; latestTopic: string; latestMeetingId: string }
  >();

  for (const m of meetings) {
    const key = (m.category || '기타 협의').trim();
    const existing = buckets.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      buckets.set(key, {
        count: 1,
        latestTopic: m.topic,
        latestMeetingId: m.id,
      });
    }
  }

  const slices: CategorySlice[] = Array.from(buckets.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([category, info], idx) => ({
      category,
      count: info.count,
      percentage: Math.round((info.count / total) * 1000) / 10,
      color:
        CATEGORY_COLORS[category] ||
        FALLBACK_COLORS[idx % FALLBACK_COLORS.length],
      latestTopic: info.latestTopic,
      latestMeetingId: info.latestMeetingId,
    }));

  return { total, slices };
}

export type ScheduleUrgency =
  | '완료'
  | '기한초과'
  | '오늘마감'
  | '임박'
  | '예정'
  | '일정미정';

export interface ScheduleAlarmInfo {
  urgency: ScheduleUrgency;
  dDayLabel: string;
  daysRemaining: number | null;
  needsAlarm: boolean;
}

export function normalizeActionStatus(
  status?: ActionItemStatus
): ActionItemStatus {
  if (status === '완료' || status === '리마인드') return status;
  return '진행';
}

export function cycleActionStatus(
  current?: ActionItemStatus
): ActionItemStatus {
  const normalized = normalizeActionStatus(current);
  if (normalized === '진행') return '완료';
  if (normalized === '완료') return '리마인드';
  return '진행';
}

function parseIsoDateStart(raw: string): Date | null {
  const trimmed = (raw || '').trim();
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const parsed = new Date(year, month, day);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

export function computeScheduleAlarmInfo(
  dueDate: string,
  status?: ActionItemStatus,
  alarmEnabled = true,
  referenceDate: Date = new Date()
): ScheduleAlarmInfo {
  const normalizedStatus = normalizeActionStatus(status);
  if (normalizedStatus === '완료') {
    return {
      urgency: '완료',
      dDayLabel: '완료',
      daysRemaining: null,
      needsAlarm: false,
    };
  }

  const due = parseIsoDateStart(dueDate);
  if (!due) {
    return {
      urgency: '일정미정',
      dDayLabel: '일정확인',
      daysRemaining: null,
      needsAlarm: Boolean(alarmEnabled && normalizedStatus === '리마인드'),
    };
  }

  const refStart = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const diffDays = Math.round(
    (due.getTime() - refStart.getTime()) / (24 * 60 * 60 * 1000)
  );

  if (diffDays < 0) {
    return {
      urgency: '기한초과',
      dDayLabel: `D+${Math.abs(diffDays)} 지연`,
      daysRemaining: diffDays,
      needsAlarm: Boolean(alarmEnabled),
    };
  }

  if (diffDays === 0) {
    return {
      urgency: '오늘마감',
      dDayLabel: 'D-Day',
      daysRemaining: 0,
      needsAlarm: Boolean(alarmEnabled),
    };
  }

  if (diffDays <= 3) {
    return {
      urgency: '임박',
      dDayLabel: `D-${diffDays}`,
      daysRemaining: diffDays,
      needsAlarm: Boolean(alarmEnabled),
    };
  }

  return {
    urgency: '예정',
    dDayLabel: `D-${diffDays}`,
    daysRemaining: diffDays,
    needsAlarm: Boolean(alarmEnabled && normalizedStatus === '리마인드'),
  };
}

export function sortActionItemsByDate(
  items: KeyActionItem[]
): KeyActionItem[] {
  return [...items].sort((a, b) => {
    const statusRank = (s?: ActionItemStatus) => {
      const norm = normalizeActionStatus(s);
      if (norm === '리마인드') return 0;
      if (norm === '진행') return 1;
      return 2;
    };
    const dateA = parseIsoDateStart(a.dueDate);
    const dateB = parseIsoDateStart(b.dueDate);

    // Primary sort: active/incomplete before completed, then chronological dueDate
    const aDone = normalizeActionStatus(a.status) === '완료';
    const bDone = normalizeActionStatus(b.status) === '완료';
    if (aDone !== bDone) return aDone ? 1 : -1;

    if (dateA && dateB) {
      const diff = dateA.getTime() - dateB.getTime();
      if (diff !== 0) return diff;
    } else if (dateA && !dateB) {
      return -1;
    } else if (!dateA && dateB) {
      return 1;
    }

    return statusRank(a.status) - statusRank(b.status);
  });
}

export interface ActionScheduleStats {
  total: number;
  inProgress: number;
  completed: number;
  remind: number;
  alarmActiveCount: number;
}

export function summarizeActionScheduleStats(
  items: KeyActionItem[],
  referenceDate: Date = new Date()
): ActionScheduleStats {
  let inProgress = 0;
  let completed = 0;
  let remind = 0;
  let alarmActiveCount = 0;

  for (const item of items) {
    const status = normalizeActionStatus(item.status);
    if (status === '완료') completed += 1;
    else if (status === '리마인드') remind += 1;
    else inProgress += 1;

    const alarm = computeScheduleAlarmInfo(
      item.dueDate,
      status,
      item.alarmEnabled !== false,
      referenceDate
    );
    if (alarm.needsAlarm) alarmActiveCount += 1;
  }

  return {
    total: items.length,
    inProgress,
    completed,
    remind,
    alarmActiveCount,
  };
}

export interface FollowUpEmailDraft {
  to: string;
  cc: string;
  subject: string;
  body: string;
  dispatchType: EmailDispatchType;
  actionItemId?: string;
}

export function buildFollowUpReminderEmail(
  memo: MeetingMemo,
  item: KeyActionItem,
  kind: '재반송·확인요청' | '리마인드'
): FollowUpEmailDraft {
  const matchedAttendee = memo.attendees.find(
    (a) =>
      a.email &&
      (item.assignee.includes(a.name) ||
        a.company.trim().toLowerCase() === item.company.trim().toLowerCase())
  );
  const fallbackExternal = memo.attendees.find(
    (a) => !a.isInternal && a.email
  )?.email;
  const to =
    item.recipientEmail?.trim() ||
    matchedAttendee?.email?.trim() ||
    memo.targetEmailDefault ||
    fallbackExternal ||
    '';

  const internalCc = memo.attendees
    .filter((a) => a.isInternal && a.email && a.email.trim() !== to)
    .map((a) => a.email!.trim());

  const alarmInfo = computeScheduleAlarmInfo(
    item.dueDate,
    item.status,
    item.alarmEnabled !== false
  );

  const prefix =
    kind === '리마인드'
      ? '[SGW 일정 리마인드]'
      : '[SGW 회의록 재반송 · 확인요청]';

  const subject = `${prefix} ${memo.topic} — ${item.task} (${item.dueDate})`;

  const body = `수신: ${item.company} ${item.assignee} 님

안녕하세요, ${memo.author} (${memo.department})입니다.
기존 송부드린 회의록(${memo.docNumber})의 실행 일정에 따라 ${
    kind === '리마인드' ? '진행 리마인드' : '회의록 재반송 및 확인 요청'
  }을 드립니다.

[요청 및 확인 사항]
- 안건: ${memo.topic}
- 요청 과업: ${item.task}
- 담당자 / 소속: ${item.company} · ${item.assignee}
- 완료 기한: ${item.dueDate} (${alarmInfo.dDayLabel})
- 현재 상태: ${normalizeActionStatus(item.status)}

기한 내 처리 결과 및 회신 여부를 본 메일로 확인 부탁드립니다.
감사합니다.

${memo.author} (${memo.department}) 드림`;

  return {
    to,
    cc: Array.from(new Set(internalCc)).join(', '),
    subject,
    body,
    dispatchType: kind,
    actionItemId: item.id,
  };
}

export interface DuplicateDirectoryMatch {
  isDuplicate: boolean;
  matchType: 'email' | 'name_company' | null;
  existingContact: DirectoryContact | null;
}

export function findDuplicateDirectoryContact(
  candidate: { name: string; company: string; email?: string },
  directory: DirectoryContact[]
): DuplicateDirectoryMatch {
  const emailNorm = (candidate.email || '').trim().toLowerCase();
  if (emailNorm) {
    const byEmail = directory.find(
      (c) => (c.email || '').trim().toLowerCase() === emailNorm
    );
    if (byEmail) {
      return {
        isDuplicate: true,
        matchType: 'email',
        existingContact: byEmail,
      };
    }
  }

  const nameNorm = (candidate.name || '').trim().toLowerCase();
  const compNorm = (candidate.company || '').trim().toLowerCase();
  if (nameNorm && compNorm) {
    const byNameCompany = directory.find(
      (c) =>
        c.name.trim().toLowerCase() === nameNorm &&
        c.company.trim().toLowerCase() === compNorm
    );
    if (byNameCompany) {
      return {
        isDuplicate: true,
        matchType: 'name_company',
        existingContact: byNameCompany,
      };
    }
  }

  return {
    isDuplicate: false,
    matchType: null,
    existingContact: null,
  };
}

export function registerContactToMomAndRecipients(
  memo: MeetingMemo,
  contact: {
    name: string;
    title?: string;
    company: string;
    department?: string;
    phone?: string;
    email?: string;
    isInternal?: boolean;
  }
): MeetingMemo {
  const cleanName = contact.name.trim();
  const cleanCompany = contact.company.trim() || '기타';
  const cleanEmail = (contact.email || '').trim();
  const memoOrg = (memo.organizationName || '').trim().toLowerCase();
  const isInternal =
    typeof contact.isInternal === 'boolean'
      ? contact.isInternal
      : Boolean(memoOrg && cleanCompany.toLowerCase() === memoOrg);

  const existingIdx = memo.attendees.findIndex(
    (a) =>
      (cleanEmail &&
        a.email &&
        a.email.trim().toLowerCase() === cleanEmail.toLowerCase()) ||
      (a.name.trim().toLowerCase() === cleanName.toLowerCase() &&
        a.company.trim().toLowerCase() === cleanCompany.toLowerCase())
  );

  const nextAttendee: Attendee = {
    id: existingIdx >= 0 ? memo.attendees[existingIdx].id : `att-ocr-${Date.now()}`,
    name: cleanName,
    title: (contact.title || '').trim(),
    company: cleanCompany,
    department: (contact.department || '').trim() || undefined,
    phone: (contact.phone || '').trim() || undefined,
    email: cleanEmail || undefined,
    isInternal,
  };

  const nextAttendees =
    existingIdx >= 0
      ? memo.attendees.map((a, idx) =>
          idx === existingIdx ? { ...a, ...nextAttendee } : a
        )
      : [...memo.attendees, nextAttendee];

  const existingExtras = Array.isArray(memo.extraRecipientEmails)
    ? memo.extraRecipientEmails
    : [];
  const nextExtras =
    cleanEmail &&
    !existingExtras.some((e) => e.toLowerCase() === cleanEmail.toLowerCase())
      ? [...existingExtras, cleanEmail]
      : existingExtras;

  const nextTargetDefault =
    memo.targetEmailDefault?.trim() || (!isInternal ? cleanEmail : '');

  return {
    ...memo,
    attendees: nextAttendees,
    extraRecipientEmails: nextExtras,
    targetEmailDefault: nextTargetDefault,
  };
}

export type DuplicateResolutionMode = 'keep_existing' | 'overwrite_new';

export function resolveDuplicateDirectoryContact(
  existing: DirectoryContact,
  incoming: {
    name: string;
    title?: string;
    company: string;
    department?: string;
    phone?: string;
    email?: string;
    isInternal?: boolean;
  },
  mode: DuplicateResolutionMode
): DirectoryContact {
  if (mode === 'keep_existing') {
    return existing;
  }

  return {
    ...existing,
    name: incoming.name.trim() || existing.name,
    title: (incoming.title ?? '').trim(),
    company: incoming.company.trim() || existing.company,
    department: (incoming.department ?? '').trim() || undefined,
    phone: (incoming.phone ?? '').trim() || undefined,
    email: (incoming.email ?? '').trim() || existing.email,
    isInternal:
      typeof incoming.isInternal === 'boolean'
        ? incoming.isInternal
        : existing.isInternal,
    createdAt: new Date().toISOString(),
  };
}

export function sanitizePdfFilename(
  docNumber?: string,
  topic?: string
): string {
  const raw = (docNumber || '').trim() || (topic || '').trim() || 'MINUTES_OF_MEETING';
  const cleaned = raw
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return `${cleaned || 'MINUTES_OF_MEETING'}.pdf`;
}

export interface PdfPageSlice {
  startY: number;
  height: number;
}

export function computeSafePdfPageSlices(
  totalHeightPx: number,
  maxPageHeightPx: number,
  rowBottomsPx: number[]
): PdfPageSlice[] {
  if (totalHeightPx <= 0 || maxPageHeightPx <= 0) {
    return [];
  }

  const sortedBottoms = Array.from(
    new Set(
      rowBottomsPx
        .filter((y) => Number.isFinite(y) && y > 0 && y <= totalHeightPx)
        .map((y) => Math.round(y))
    )
  ).sort((a, b) => a - b);

  const slices: PdfPageSlice[] = [];
  let cursor = 0;

  while (cursor < totalHeightPx) {
    const targetEnd = cursor + maxPageHeightPx;
    if (targetEnd >= totalHeightPx) {
      slices.push({
        startY: cursor,
        height: totalHeightPx - cursor,
      });
      break;
    }

    // Find the last clean row boundary before targetEnd that still makes meaningful progress (> 25% page)
    let splitY = targetEnd;
    for (let i = sortedBottoms.length - 1; i >= 0; i -= 1) {
      const candidate = sortedBottoms[i];
      if (candidate <= targetEnd && candidate > cursor + maxPageHeightPx * 0.25) {
        splitY = candidate;
        break;
      }
    }

    const sliceHeight = Math.max(1, splitY - cursor);
    slices.push({
      startY: cursor,
      height: sliceHeight,
    });
    cursor += sliceHeight;
  }

  return slices;
}

export interface AttendeeRecipientSummary {
  allEmails: string[];
  toList: string[];
  ccList: string[];
  missingEmailAttendees: Attendee[];
}

export function collectAllAttendeeEmails(
  memo: MeetingMemo
): AttendeeRecipientSummary {
  const externalEmails: string[] = [];
  const internalEmails: string[] = [];
  const missingEmailAttendees: Attendee[] = [];

  for (const att of memo.attendees) {
    const email = (att.email || '').trim();
    if (!email) {
      missingEmailAttendees.push(att);
      continue;
    }
    if (att.isInternal) {
      internalEmails.push(email);
    } else {
      externalEmails.push(email);
    }
  }

  const extraEmails = (memo.extraRecipientEmails || [])
    .map((e) => e.trim())
    .filter(Boolean);

  const defaultTarget = (memo.targetEmailDefault || '').trim();

  const dedupedExternal = Array.from(
    new Set([defaultTarget, ...externalEmails, ...extraEmails].filter(Boolean))
  );
  const dedupedInternal = Array.from(new Set(internalEmails));

  const toList =
    dedupedExternal.length > 0 ? dedupedExternal : dedupedInternal;
  const toLower = new Set(toList.map((e) => e.toLowerCase()));
  const ccList = dedupedInternal.filter((e) => !toLower.has(e.toLowerCase()));
  const allEmails = Array.from(new Set([...toList, ...ccList]));

  return {
    allEmails,
    toList,
    ccList,
    missingEmailAttendees,
  };
}

const NEGATIVE_DISCUSSION_PATTERN =
  /지연|차질|리스크|위험|문제|반대|불가|취소|보류|우려|부족|미달|경고|지적|결함|오류|누락|초과|충돌|긴급수정|중단|장애/;

const POSITIVE_DISCUSSION_PATTERN =
  /합의|승인|채택|동의|우호|통과|원활|개선|단축|절감|성과|만족|지원|협력|긍정|확보|가능|순조/;

const COMPLETED_DISCUSSION_PATTERN = /완료|종결|마감|제출완료|처리완료|이관|확정종료/;

export function classifyDiscussionSentiment(
  item: DiscussionItem
): DiscussionSentiment {
  if (
    item.sentiment === '긍정' ||
    item.sentiment === '부정' ||
    item.sentiment === '진행 중' ||
    item.sentiment === '완료'
  ) {
    return item.sentiment;
  }

  const combinedText = [item.text, ...(item.subLines || [])].join(' ');
  const hasNegative = NEGATIVE_DISCUSSION_PATTERN.test(combinedText);
  const hasPositive = POSITIVE_DISCUSSION_PATTERN.test(combinedText);
  const hasCompletedWord = COMPLETED_DISCUSSION_PATTERN.test(combinedText);

  if (hasNegative || (item.isCritical && item.status !== 'CLOSE')) {
    return '부정';
  }

  if (item.status === 'CLOSE') {
    if (hasPositive && !hasCompletedWord) {
      return '긍정';
    }
    return '완료';
  }

  if (item.status === 'OPEN') {
    return '진행 중';
  }

  if (hasCompletedWord) {
    return '완료';
  }

  if (hasPositive) {
    return '긍정';
  }

  return '진행 중';
}

export type DiscussionFilterMode =
  | 'ALL'
  | 'CRITICAL'
  | DiscussionSentiment;

export interface DiscussionDashboardSummary {
  total: number;
  positiveCount: number;
  negativeCount: number;
  inProgressCount: number;
  completedCount: number;
  criticalCount: number;
  openCount: number;
  closeCount: number;
  positiveRate: number;
  negativeRate: number;
  inProgressRate: number;
  completedRate: number;
  items: Array<DiscussionItem & { resolvedSentiment: DiscussionSentiment }>;
}

export function analyzeDiscussionDashboard(
  discussions: DiscussionItem[]
): DiscussionDashboardSummary {
  const items = discussions.map((item) => ({
    ...item,
    resolvedSentiment: classifyDiscussionSentiment(item),
  }));

  const total = items.length;
  let positiveCount = 0;
  let negativeCount = 0;
  let inProgressCount = 0;
  let completedCount = 0;
  let criticalCount = 0;
  let openCount = 0;
  let closeCount = 0;

  for (const item of items) {
    if (item.isCritical) criticalCount += 1;
    if (item.status === 'OPEN') openCount += 1;
    if (item.status === 'CLOSE') closeCount += 1;

    switch (item.resolvedSentiment) {
      case '긍정':
        positiveCount += 1;
        break;
      case '부정':
        negativeCount += 1;
        break;
      case '완료':
        completedCount += 1;
        break;
      default:
        inProgressCount += 1;
        break;
    }
  }

  const pct = (count: number) =>
    total > 0 ? Math.round((count / total) * 1000) / 10 : 0;

  return {
    total,
    positiveCount,
    negativeCount,
    inProgressCount,
    completedCount,
    criticalCount,
    openCount,
    closeCount,
    positiveRate: pct(positiveCount),
    negativeRate: pct(negativeCount),
    inProgressRate: pct(inProgressCount),
    completedRate: pct(completedCount),
    items,
  };
}

export function filterDiscussionsForView(
  discussions: DiscussionItem[],
  filter: DiscussionFilterMode
): DiscussionItem[] {
  if (filter === 'ALL') return discussions;
  if (filter === 'CRITICAL') {
    return discussions.filter((d) => d.isCritical);
  }
  return discussions.filter(
    (d) => classifyDiscussionSentiment(d) === filter
  );
}

export function generateMarkdownReport(memo: MeetingMemo): string {
  const groups = groupAttendeesByCompany(memo.attendees)
    .map((g) => `- **${g.company}**: ${g.membersLine}`)
    .join('\n');

  const takeaways = memo.keyTakeaways.map((k, idx) => `${idx + 1}. ${k}`).join('\n');

  const discussionRows = memo.discussions
    .map((d) => {
      const sent = classifyDiscussionSentiment(d);
      const crit = d.isCritical ? '[중요] ' : '';
      const sub =
        d.subLines && d.subLines.length > 0
          ? ` (${d.subLines.join(' / ')})`
          : '';
      return `| ${d.order} | ${sent} | ${crit}${d.text}${sub} | ${d.status} |`;
    })
    .join('\n');

  const actionRows = memo.actionItems
    .map(
      (a) =>
        `| ${a.dueDate} | ${a.company} | ${a.assignee} | ${
          a.targetRecipient || '-'
        } | ${a.task} | ${a.status || '진행'} |`
    )
    .join('\n');

  const hostSummary = [memo.hostCompany, memo.hostPerson]
    .filter(Boolean)
    .join(' · ');

  const dashSummary = analyzeDiscussionDashboard(memo.discussions);
  const statusLine =
    dashSummary.total > 0
      ? `- **안건 분석**: 총 ${dashSummary.total}건 (긍정 ${dashSummary.positiveCount} · 진행 중 ${dashSummary.inProgressCount} · 리스크/부정 ${dashSummary.negativeCount} · 완료 ${dashSummary.completedCount} · OPEN ${dashSummary.openCount} / CLOSE ${dashSummary.closeCount})`
      : '';

  const sections: Array<{ title: string; body: string }> = [
    {
      title: '참석자 (회사별)',
      body: groups || '- 미등록',
    },
    {
      title: '종합 핵심 요약',
      body: memo.executiveSummary || '-',
    },
  ];

  if (memo.reportConclusion?.trim()) {
    sections.push({
      title: '결론 및 권고사항',
      body: memo.reportConclusion.trim(),
    });
  }

  sections.push(
    {
      title: '핵심 정리 포인트',
      body: takeaways || '- 없음',
    },
    {
      title: '상세 논의 안건 (Discussion)',
      body: [
        '| No. | 구분 | 안건 내용 | 상태 |',
        '| :---: | :---: | :--- | :---: |',
        discussionRows || '| - | - | 등록된 안건 없음 | - |',
      ].join('\n'),
    },
    {
      title: '회사별 · 담당자별 실행 과제 (누가 · 언제까지 · 누구에게 · 무엇을)',
      body: [
        '| 마감일(언제까지) | 담당 회사 | 담당자 | 대상(누구에게) | 실행 내용(무엇을) | 상태 |',
        '| :---: | :--- | :--- | :--- | :--- | :---: |',
        actionRows || '| - | - | - | - | 등록된 할일 없음 | - |',
      ].join('\n'),
    }
  );

  const renderedSections = sections.flatMap((sec, idx) => [
    `## ${idx + 1}. ${sec.title}`,
    sec.body,
    '',
  ]);

  return [
    `# MINUTES of MEETING — ${memo.topic || memo.docNumber}`,
    '',
    `- **문서번호**: ${memo.docNumber}`,
    `- **프로젝트**: ${memo.projectName || '미지정'}`,
    `- **주최 / 주관**: ${hostSummary || memo.organizationName || memo.author || '-'}`,
    `- **작성자 / 부서**: ${memo.author || '-'} (${memo.department || '-'})`,
    `- **회의일시**: ${memo.meetingDateTime}`,
    `- **회의장소**: ${memo.location || '-'}`,
    ...(statusLine ? [statusLine] : []),
    '',
    ...renderedSections,
  ]
    .join('\n')
    .trimEnd();
}

export interface RelatedProjectDiscussionEntry {
  id: string;
  order: number;
  text: string;
  status: DiscussionStatus;
  isCritical: boolean;
  sentiment: DiscussionSentiment;
}

export interface RelatedProjectMeetingSummary {
  meeting: MeetingMemo;
  projectName: string;
  docNumber: string;
  topic: string;
  dateLabel: string;
  discussionSummary: DiscussionDashboardSummary;
  discussions: RelatedProjectDiscussionEntry[];
}

function getMeetingSortTimestamp(m: MeetingMemo): number {
  const isoMatch = /(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/.exec(
    m.createdDate || m.meetingDateTime || ''
  );
  if (isoMatch) {
    const dt = new Date(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3])
    );
    if (!Number.isNaN(dt.getTime())) {
      const reg = m.registeredAt ? Date.parse(m.registeredAt) : 0;
      return dt.getTime() + (Number.isNaN(reg) ? 0 : (reg % 86400000));
    }
  }
  const regTs = m.registeredAt ? Date.parse(m.registeredAt) : 0;
  return Number.isNaN(regTs) ? 0 : regTs;
}

export function findRelatedProjectMeetings(
  activeMemo: Pick<MeetingMemo, 'id' | 'projectName'>,
  allMeetings: MeetingMemo[]
): RelatedProjectMeetingSummary[] {
  const activeProj = (activeMemo.projectName || '').trim().toLowerCase();
  if (!activeProj) return [];

  return allMeetings
    .filter(
      (m) =>
        m.id !== activeMemo.id &&
        (m.projectName || '').trim().toLowerCase() === activeProj
    )
    .slice()
    .sort((a, b) => getMeetingSortTimestamp(b) - getMeetingSortTimestamp(a))
    .map((m) => {
      const discussionSummary = analyzeDiscussionDashboard(m.discussions);
      return {
        meeting: m,
        projectName: (m.projectName || '').trim(),
        docNumber: m.docNumber,
        topic: m.topic || m.docNumber,
        dateLabel: m.createdDate || '-',
        discussionSummary,
        discussions: discussionSummary.items.map((item) => ({
          id: item.id,
          order: item.order,
          text: item.text,
          status: item.status,
          isCritical: item.isCritical,
          sentiment: item.resolvedSentiment,
        })),
      };
    });
}

const VALID_GROUPWARE_CATEGORIES: GroupwareCategory[] = [
  '공정·업무협의',
  '기술·설계미팅',
  '주간정기회의',
  '경영·계약협의',
];

const VALID_SENTIMENTS: DiscussionSentiment[] = [
  '긍정',
  '부정',
  '진행 중',
  '완료',
];

export function buildEnrichedMemoFromAnalysis(
  prev: MeetingMemo,
  params: {
    transcriptText: string;
    analysis: Record<string, unknown>;
    directory: DirectoryContact[];
    acousticAnalysis?: VoiceAcousticAnalysis | null;
    asrVerification?: DualAsrVerificationSummary | null;
    tripleAnalysisSummary?: TripleAnalysisSummary | null;
    now?: Date;
  }
): MeetingMemo {
  const now = params.now || new Date();
  const analysis = params.analysis || {};
  const rawSpeakers = Array.isArray(analysis.speakers)
    ? (analysis.speakers as Array<Record<string, unknown>>)
    : [];
  const rawTranscript = Array.isArray(analysis.transcript)
    ? (analysis.transcript as Array<Record<string, unknown>>)
    : [];
  const rawActions = Array.isArray(analysis.actionItems)
    ? (analysis.actionItems as Array<Record<string, unknown>>)
    : [];
  const rawDiscussions = Array.isArray(analysis.discussions)
    ? (analysis.discussions as Array<Record<string, unknown>>)
    : [];
  const rawTakeaways = Array.isArray(analysis.keyTakeaways)
    ? (analysis.keyTakeaways as string[])
    : [];

  const resolvedAcoustic =
    params.acousticAnalysis ??
    (analysis.acousticAnalysis as VoiceAcousticAnalysis | undefined) ??
    prev.acousticAnalysis;

  const rawMappedSpeakers: SpeakerCluster[] = rawSpeakers.map((s, idx) => ({
    speakerId: String(s.speakerId || `SPK-${idx + 1}`),
    detectedLabel: String(s.detectedLabel || `화자 ${idx + 1}`),
    assignedName: String(s.assignedName || `화자 ${idx + 1}`),
    assignedTitle: String(s.assignedTitle || ''),
    assignedCompany: String(s.assignedCompany || '미지정'),
    email: String(s.email || ''),
    sampleQuote: String(s.sampleQuote || ''),
    utteranceCount: Number(s.utteranceCount || 1),
    medianPitchHz:
      typeof s.medianPitchHz === 'number' ? s.medianPitchHz : undefined,
    pitchRangeLabel: s.pitchRangeLabel ? String(s.pitchRangeLabel) : undefined,
    spectralCentroidHz:
      typeof s.spectralCentroidHz === 'number'
        ? s.spectralCentroidHz
        : undefined,
    vocalRegister: s.vocalRegister ? String(s.vocalRegister) : undefined,
    speakingSharePercent:
      typeof s.speakingSharePercent === 'number'
        ? s.speakingSharePercent
        : undefined,
  }));

  const speakers = attachAcousticMetricsToSpeakers(
    autoMatchSpeakersWithDirectory(rawMappedSpeakers, params.directory),
    resolvedAcoustic
  );
  const speakerMap = new Map(speakers.map((s) => [s.speakerId, s]));

  const transcript: TranscriptTurn[] = rawTranscript.map((t, idx) => {
    const spkId = String(t.speakerId || 'SPK-1');
    const matchedSpk = speakerMap.get(spkId);
    return {
      id: `tr-${now.getTime()}-${idx}`,
      speakerId: spkId,
      speakerName: matchedSpk?.assignedName || String(t.speakerName || '화자 1'),
      speakerTitle: matchedSpk?.assignedTitle || String(t.speakerTitle || ''),
      company: matchedSpk?.assignedCompany || String(t.company || '미지정'),
      timestamp: String(t.timestamp || '00:00'),
      text: String(t.text || ''),
    };
  });

  const rawTakeawayTimestamps = Array.isArray(analysis.takeawayTimestamps)
    ? (analysis.takeawayTimestamps as unknown[]).map((v) => String(v || '').trim())
    : undefined;
  const fallbackDueDate = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(
    now.getDate()
  )}`;
  const actionItems = sortActionItemsByDate(
    rawActions.map((a, idx) => {
      const rawStatus = String(a.status || '진행');
      const status: ActionItemStatus =
        rawStatus === '완료' || rawStatus === '리마인드' ? rawStatus : '진행';
      return {
        id: `act-${now.getTime()}-${idx}`,
        task: String(a.task || ''),
        assignee: String(a.assignee || '미지정'),
        company: String(a.company || '미지정'),
        targetRecipient: a.targetRecipient
          ? String(a.targetRecipient).trim()
          : undefined,
        dueDate: String(a.dueDate || fallbackDueDate),
        priority: (a.priority === '긴급' || a.priority === '높음'
          ? a.priority
          : '보통') as '긴급' | '높음' | '보통',
        status,
        alarmEnabled: a.alarmEnabled !== false,
        recipientEmail: a.recipientEmail ? String(a.recipientEmail) : undefined,
        sourceTimestamp: a.sourceTimestamp ? String(a.sourceTimestamp).trim() : undefined,
      };
    })
  );

  const discussions: DiscussionItem[] = rawDiscussions.map((d, idx) => {
    const rawSentiment = String(d.sentiment || '');
    const sentiment = VALID_SENTIMENTS.includes(
      rawSentiment as DiscussionSentiment
    )
      ? (rawSentiment as DiscussionSentiment)
      : undefined;
    return {
      id: `disc-${now.getTime()}-${idx}`,
      order: Number(d.order || idx + 1),
      text: String(d.text || ''),
      subLines: Array.isArray(d.subLines)
        ? (d.subLines as string[])
        : undefined,
      status: (d.status === 'OPEN' || d.status === 'CLOSE'
        ? d.status
        : 'NONE') as DiscussionStatus,
      sentiment,
      isCritical: Boolean(d.isCritical),
      ownerCompany: d.ownerCompany ? String(d.ownerCompany) : undefined,
      dueDate: d.dueDate ? String(d.dueDate) : undefined,
      sourceTimestamp: d.sourceTimestamp ? String(d.sourceTimestamp).trim() : undefined,
    };
  });

  const parsedCategory = VALID_GROUPWARE_CATEGORIES.includes(
    analysis.category as GroupwareCategory
  )
    ? (analysis.category as GroupwareCategory)
    : prev.category || '공정·업무협의';

  const syncedAttendees = syncAttendeesFromSpeakers(
    prev.attendees,
    speakers,
    prev.organizationName
  );
  const finalAttendees =
    syncedAttendees.length > 0 ? syncedAttendees : prev.attendees;

  const inferredAuthor =
    prev.author.trim() ||
    speakers.find(
      (s) => s.assignedName.trim() && !/^화자\s*\d*/.test(s.assignedName.trim())
    )?.assignedName.trim() ||
    finalAttendees[0]?.name?.trim() ||
    '회의 작성자';

  const resolvedTopic =
    String(analysis.topic || '').trim() ||
    prev.topic.trim() ||
    `회의록 (${formatAutoDocDate(now)})`;

  const resolvedProjectName = String(
    analysis.projectName || prev.projectName || ''
  ).trim();

  const resolvedHostCompany = String(
    analysis.hostCompany || prev.hostCompany || prev.organizationName || ''
  ).trim();
  const resolvedHostPerson = String(
    analysis.hostPerson || prev.hostPerson || inferredAuthor || ''
  ).trim();

  const rawAiTopicKeywords = Array.isArray(analysis.topicKeywords)
    ? (analysis.topicKeywords as unknown[])
        .map((k) => normalizeKeywordLabel(String(k || '')))
        .filter((k) => k.length >= 2)
    : [];

  const provisionalMemo: MeetingMemo = {
    ...prev,
    createdDate: prev.createdDate || formatAutoDocDate(now),
    meetingDateTime: prev.meetingDateTime || formatAutoMeetingDateTime(now),
    author: inferredAuthor,
    hostCompany: resolvedHostCompany || undefined,
    hostPerson: resolvedHostPerson || undefined,
    topic: resolvedTopic,
    projectName: resolvedProjectName,
    category: parsedCategory,
    targetEmailDefault: String(
      analysis.targetEmailDefault || prev.targetEmailDefault || ''
    ).trim(),
    rawInputText: params.transcriptText,
    speakers,
    acousticAnalysis: resolvedAcoustic,
    transcript,
    attendees: finalAttendees,
    executiveSummary: String(analysis.executiveSummary || ''),
    reportConclusion: String(analysis.reportConclusion || ''),
    keyTakeaways: rawTakeaways,
    takeawayTimestamps: rawTakeawayTimestamps,
    actionItems,
    discussions,
    topicKeywords: rawAiTopicKeywords.length > 0 ? rawAiTopicKeywords : undefined,
    suppressedTopicKeywords: undefined,
  };

  const resolvedKeywords = extractTopicKeywords(provisionalMemo, { maxTags: 8 }).map(
    (k) => k.keyword
  );

  const resolvedAsrVerification =
    params.asrVerification ??
    (analysis.asrVerification as DualAsrVerificationSummary | undefined) ??
    prev.asrVerification;
  const resolvedTripleAnalysis =
    params.tripleAnalysisSummary ??
    (analysis.tripleAnalysisSummary as TripleAnalysisSummary | undefined) ??
    prev.tripleAnalysisSummary;

  return {
    ...provisionalMemo,
    topicKeywords: resolvedKeywords.length > 0 ? resolvedKeywords : undefined,
    ...(resolvedAsrVerification ? { asrVerification: resolvedAsrVerification } : {}),
    ...(resolvedTripleAnalysis
      ? { tripleAnalysisSummary: resolvedTripleAnalysis }
      : {}),
  };
}

export interface PendingTodoPayload {
  company: string;
  projectName: string;
  task: string;
  assignee: string;
  dueDate: string;
  priority: '긴급' | '높음' | '보통';
  completed: boolean;
  linkedMeetingId?: string;
  linkedScheduleId?: string;
}

export function extractPendingTodoPayloads(
  memo: MeetingMemo,
  existingTodos: CompanyTodoItem[],
  fallbackIsoDate: string
): PendingTodoPayload[] {
  const existingKeys = new Set(
    existingTodos.map(
      (t) =>
        `${t.company.trim().toLowerCase()}|${t.task.trim().toLowerCase()}|${t.dueDate.trim()}`
    )
  );
  const projectName = (memo.projectName || '').trim() || 'Sedms';
  const payloads: PendingTodoPayload[] = [];

  for (const item of memo.actionItems) {
    const company = (item.company || '미지정').trim();
    const task = (item.task || '').trim();
    const dueDate = (item.dueDate || fallbackIsoDate).trim();
    if (!task) continue;
    const key = `${company.toLowerCase()}|${task.toLowerCase()}|${dueDate}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    payloads.push({
      company,
      projectName,
      task,
      assignee: (item.assignee || '담당자').trim(),
      dueDate,
      priority: item.priority || '높음',
      completed: item.status === '완료',
      linkedMeetingId: memo.id,
      linkedScheduleId: memo.linkedScheduleId,
    });
  }

  return payloads;
}

export function extractNewDirectoryContacts(
  memo: MeetingMemo,
  existingDirectory: DirectoryContact[]
): Array<{
  name: string;
  title: string;
  company: string;
  email: string;
  isInternal: boolean;
}> {
  const results: Array<{
    name: string;
    title: string;
    company: string;
    email: string;
    isInternal: boolean;
  }> = [];
  const runningDirectory = [...existingDirectory];

  for (const att of memo.attendees) {
    const name = att.name.trim();
    const company = att.company.trim();
    const email = (att.email || '').trim();
    if (!name || /^화자\s*\d*/.test(name)) continue;
    if (!company || company === '미지정') continue;
    if (!email) continue;

    const dup = findDuplicateDirectoryContact(
      { name, company, email },
      runningDirectory
    );
    if (dup.isDuplicate) continue;

    const entry = {
      name,
      title: (att.title || '').trim(),
      company,
      email,
      isInternal: Boolean(att.isInternal),
    };
    results.push(entry);
    runningDirectory.push({
      id: `tmp-${runningDirectory.length}`,
      ...entry,
      createdAt: new Date().toISOString(),
    });
  }

  return results;
}

export function buildQuickShareEmailDraft(
  memo: MeetingMemo,
  directory: DirectoryContact[] = [],
  referenceDate: Date = new Date()
): FollowUpEmailDraft {
  const { toList, ccList } = collectAllAttendeeEmails(memo);
  const toSet = new Set<string>(toList);
  const ccSet = new Set<string>(ccList);

  for (const att of memo.attendees) {
    if (att.email?.trim()) continue;
    const attName = att.name.trim().toLowerCase();
    const attComp = att.company.trim().toLowerCase();
    if (!attName) continue;
    const matchedDir =
      directory.find(
        (c) =>
          c.email?.trim() &&
          c.name.trim().toLowerCase() === attName &&
          (!attComp || c.company.trim().toLowerCase() === attComp)
      ) ||
      directory.find(
        (c) => c.email?.trim() && c.name.trim().toLowerCase() === attName
      );
    if (!matchedDir?.email?.trim()) continue;
    const email = matchedDir.email.trim();
    if (matchedDir.isInternal || att.isInternal) {
      if (!toSet.has(email)) ccSet.add(email);
    } else {
      toSet.add(email);
      ccSet.delete(email);
    }
  }

  if (toSet.size === 0 && ccSet.size > 0) {
    for (const email of ccSet) toSet.add(email);
    ccSet.clear();
  }

  const sortedActions = sortActionItemsByDate(memo.actionItems);
  const actionLines =
    sortedActions.length > 0
      ? sortedActions.map((item, idx) => {
          const status = normalizeActionStatus(item.status);
          const alarm = computeScheduleAlarmInfo(
            item.dueDate,
            status,
            item.alarmEnabled !== false,
            referenceDate
          );
          const dueLabel = item.dueDate?.trim() || '기한 미정';
          const companyLabel = (item.company || '미지정').trim();
          const assigneeLabel = (item.assignee || '담당자').trim();
          return `${idx + 1}. [${dueLabel} | ${alarm.dDayLabel} | ${
            item.priority || '높음'
          }] ${companyLabel} · ${assigneeLabel} — ${item.task} (상태: ${status})`;
        })
      : ['- 등록된 실행 과제가 없습니다.'];

  const takeawaysLines =
    memo.keyTakeaways.length > 0
      ? `\n\n[주요 결정 및 핵심 포인트]\n${memo.keyTakeaways
          .map((pt, i) => `${i + 1}. ${pt}`)
          .join('\n')}`
      : '';

  const topicTitle = memo.topic.trim() || memo.docNumber || '회의 요약';
  const projectLabel = memo.projectName?.trim();
  const subject = `[SGW 빠른 공유] ${topicTitle}${
    projectLabel ? ` (${projectLabel})` : ''
  } — 핵심 요약 및 실행 과제`;

  const senderName = memo.author.trim() || '작성자';
  const senderDept = memo.department.trim() || 'SGW 스마트 그룹웨어';
  const summaryText =
    memo.executiveSummary.trim() || '핵심 요약 내용이 아직 입력되지 않았습니다.';

  const body = `수신 제위,

회의의 핵심 요약(Executive Summary) 및 실행 과제(Action Items)를 빠르게 공유드립니다.

[회의 개요]
- 안건: ${memo.topic.trim() || '-'}${projectLabel ? `\n- 프로젝트: ${projectLabel}` : ''}
- 일시 / 장소: ${memo.meetingDateTime || '-'} / ${memo.location.trim() || '-'}
- 문서번호: ${memo.docNumber || '-'}

[회의 핵심 요약 (Executive Summary)]
${summaryText}${takeawaysLines}

[실행 과제 (Action Items · 총 ${sortedActions.length}건)]
${actionLines.join('\n')}

확인 후 수정 또는 회신 사항이 있으시면 본 메일로 회신 부탁드립니다.
감사합니다.

${senderName} (${senderDept}) 드림`;

  return {
    to: Array.from(toSet).join(', '),
    cc: Array.from(ccSet).join(', '),
    subject,
    body,
    dispatchType: '초기송부',
  };
}




