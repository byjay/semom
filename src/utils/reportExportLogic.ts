import type { MeetingMemo } from '../types/meeting';
import type { PendingTodoTextReportResult } from './calendarLogic';
import {
  analyzeDiscussionDashboard,
  classifyDiscussionSentiment,
  computeScheduleAlarmInfo,
  escapeHtml,
  generateMomHtmlDocument,
  groupAttendeesByCompany,
  normalizeActionStatus,
  sanitizePdfFilename,
  sortActionItemsByDate,
} from './momLogic';

export type ExportDocumentKind = 'combined' | 'mom' | 'summary';
export type ExportOutputFormat = 'pdf' | 'print' | 'doc' | 'html' | 'md' | 'csv';

const KIND_FILE_SUFFIX: Record<ExportDocumentKind, string> = {
  combined: '통합_MOM_요약보고서',
  mom: '공식_MOM',
  summary: '경영진_요약보고서',
};

export function buildExportFilename(
  memo: Pick<MeetingMemo, 'docNumber' | 'topic'>,
  kind: ExportDocumentKind,
  ext: 'pdf' | 'doc' | 'html' | 'md' | 'csv'
): string {
  const basePdf = sanitizePdfFilename(memo.docNumber, memo.topic);
  const stem = basePdf.replace(/\.pdf$/i, '') || 'MINUTES_OF_MEETING';
  if (ext === 'csv') {
    return `${stem}_실행과제.${ext}`;
  }
  if (kind === 'mom' && ext === 'pdf') {
    return `${stem}.pdf`;
  }
  return `${stem}_${KIND_FILE_SUFFIX[kind]}.${ext}`;
}

function resolveBranding(memo: MeetingMemo): {
  brandName: string;
  brandSubtitle: string;
  hostLabel: string;
} {
  const rawOrg = (memo.organizationName || '').trim();
  const brandName = !rawOrg || rawOrg === 'SGW Groupware' ? 'SEASTAR' : rawOrg;
  const rawSubtitle = (memo.organizationSubtitle || '').trim();
  const brandSubtitle =
    !rawSubtitle || rawSubtitle === 'Smart Groupware · Minutes of Meeting'
      ? 'World Shipbuilding & Offshore Design Provider'
      : rawSubtitle;
  const hostLabel =
    [
      (memo.hostCompany || '').trim() || brandName,
      (memo.hostPerson || '').trim() || (memo.author || '').trim(),
    ]
      .filter(Boolean)
      .join(' · ') || '-';
  return { brandName, brandSubtitle, hostLabel };
}

function buildSummarySheetInnerHtml(memo: MeetingMemo): string {
  const { brandName, brandSubtitle, hostLabel } = resolveBranding(memo);
  const groups = groupAttendeesByCompany(memo.attendees);
  const dashboard = analyzeDiscussionDashboard(memo.discussions);
  const sortedActions = sortActionItemsByDate(memo.actionItems);

  const attendeesHtml =
    groups.length > 0
      ? groups
          .map(
            (g) => `
          <tr>
            <td style="border:1px solid #cbd5e1;padding:6px 10px;font-weight:700;background:#f8fafc;width:150px;color:#0f172a;">${escapeHtml(
              g.company
            )}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 10px;color:#1e293b;">${escapeHtml(
              g.membersLine || '-'
            )}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="2" style="border:1px solid #cbd5e1;padding:8px 10px;color:#64748b;text-align:center;">등록된 참석자가 없습니다.</td></tr>`;

  const takeawaysHtml =
    memo.keyTakeaways.length > 0
      ? memo.keyTakeaways
          .map((point, idx) => {
            const ts = memo.takeawayTimestamps?.[idx]?.trim();
            return `
          <li style="margin-bottom:6px;line-height:1.55;color:#0f172a;">
            ${
              ts
                ? `<span style="display:inline-block;padding:1px 6px;margin-right:6px;border:1px solid #93c5fd;border-radius:4px;background:#eff6ff;color:#1d4ed8;font-family:monospace;font-size:11px;font-weight:700;">${escapeHtml(
                    ts
                  )}</span>`
                : ''
            }
            <span>${escapeHtml(point)}</span>
          </li>`;
          })
          .join('')
      : `<div style="color:#64748b;font-size:12px;">등록된 핵심 정리 포인트가 없습니다.</div>`;

  const discussionRowsHtml =
    memo.discussions.length > 0
      ? memo.discussions
          .map((d) => {
            const sent = classifyDiscussionSentiment(d);
            const sentColor =
              sent === '긍정'
                ? '#15803d'
                : sent === '부정'
                  ? '#dc2626'
                  : sent === '완료'
                    ? '#0f766e'
                    : '#1d4ed8';
            const statusColor =
              d.status === 'OPEN'
                ? '#b45309'
                : d.status === 'CLOSE'
                  ? '#15803d'
                  : '#64748b';
            const subHtml =
              d.subLines && d.subLines.length > 0
                ? `<div style="margin-top:4px;padding-left:12px;color:#475569;font-weight:400;font-size:11.5px;">${d.subLines
                    .map((line) => `<div>· ${escapeHtml(line)}</div>`)
                    .join('')}</div>`
                : '';
            const metaLine = [
              d.ownerCompany ? `담당: ${d.ownerCompany}` : '',
              d.dueDate ? `기한: ${d.dueDate}` : '',
              d.sourceTimestamp ? `시점: ${d.sourceTimestamp}` : '',
            ]
              .filter(Boolean)
              .join(' · ');

            return `
          <tr>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;font-weight:700;color:${
              d.isCritical ? '#dc2626' : '#334155'
            };vertical-align:top;">${d.order}${d.isCritical ? ' ★' : ''}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;font-weight:700;color:${sentColor};vertical-align:top;">${escapeHtml(
              sent
            )}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 10px;vertical-align:top;color:${
              d.isCritical ? '#b91c1c' : '#0f172a'
            };font-weight:${d.isCritical ? '700' : '400'};line-height:1.5;">
              <div>${escapeHtml(d.text)}</div>
              ${subHtml}
              ${
                metaLine
                  ? `<div style="margin-top:3px;font-size:11px;color:#64748b;font-weight:400;">${escapeHtml(
                      metaLine
                    )}</div>`
                  : ''
              }
            </td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;font-weight:700;color:${statusColor};vertical-align:top;">${escapeHtml(
              d.status === 'NONE' ? '참고' : d.status
            )}</td>
          </tr>`;
          })
          .join('')
      : `<tr><td colspan="4" style="border:1px solid #cbd5e1;padding:12px;text-align:center;color:#64748b;">등록된 논의 안건이 없습니다.</td></tr>`;

  const actionRowsHtml =
    sortedActions.length > 0
      ? sortedActions
          .map((item) => {
            const st = normalizeActionStatus(item.status);
            const alarm = computeScheduleAlarmInfo(
              item.dueDate,
              st,
              item.alarmEnabled !== false
            );
            const stColor =
              st === '완료'
                ? '#15803d'
                : st === '리마인드' || item.priority === '긴급'
                  ? '#dc2626'
                  : '#b45309';

            return `
          <tr>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;font-weight:700;color:#1d4ed8;white-space:nowrap;">${escapeHtml(
              item.dueDate || '-'
            )}<div style="font-size:10.5px;color:#475569;font-weight:600;">${escapeHtml(
              alarm.dDayLabel
            )}</div></td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;font-weight:600;background:#f8fafc;">${escapeHtml(
              item.company || '미지정'
            )}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">${escapeHtml(
              item.assignee || '미지정'
            )}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;color:#334155;">${escapeHtml(
              item.targetRecipient || hostLabel
            )}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 10px;line-height:1.45;color:#0f172a;">${escapeHtml(
              item.task || '-'
            )}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;font-weight:700;color:${stColor};white-space:nowrap;">${escapeHtml(
              st
            )}</td>
          </tr>`;
          })
          .join('')
      : `<tr><td colspan="6" style="border:1px solid #cbd5e1;padding:12px;text-align:center;color:#64748b;">등록된 실행 과제가 없습니다.</td></tr>`;

  return `
<div class="sheet" id="summary-export-sheet">
  <div class="mom-block" style="border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px;">
    <div>
      <div style="font-size:11px;font-weight:800;letter-spacing:0.06em;color:#1d4ed8;text-transform:uppercase;">${escapeHtml(
        brandName
      )} · ${escapeHtml(brandSubtitle)}</div>
      <h1 style="margin:4px 0 2px;font-size:22px;font-weight:900;color:#0f172a;letter-spacing:-0.01em;">경영진 회의 요약 보고서 (Executive Summary Report)</h1>
      <div style="font-size:12px;color:#475569;">프로젝트: <strong style="color:#0f172a;">${escapeHtml(
        memo.projectName || '미지정'
      )}</strong> · 분류: ${escapeHtml(memo.category || '공정·업무협의')}</div>
    </div>
    <div style="text-align:right;font-size:11.5px;color:#334155;line-height:1.5;">
      <div><strong>문서번호:</strong> ${escapeHtml(memo.docNumber || '-')}</div>
      <div><strong>작성일자:</strong> ${escapeHtml(memo.createdDate || '-')}</div>
      <div><strong>작성자:</strong> ${escapeHtml(memo.author || '-')} (${escapeHtml(
        memo.department || '-'
      )})</div>
    </div>
  </div>

  <table class="mom-block" style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:14px;table-layout:fixed;">
    <colgroup>
      <col style="width:110px;" />
      <col />
      <col style="width:100px;" />
      <col style="width:190px;" />
    </colgroup>
    <tr>
      <th style="border:1px solid #cbd5e1;padding:6px 10px;background:#f1f5f9;text-align:center;">회의 안건</th>
      <td colspan="3" style="border:1px solid #cbd5e1;padding:6px 10px;font-weight:700;color:#0f172a;">${escapeHtml(
        memo.topic || '-'
      )}</td>
    </tr>
    <tr>
      <th style="border:1px solid #cbd5e1;padding:6px 10px;background:#f1f5f9;text-align:center;">회의 일시</th>
      <td style="border:1px solid #cbd5e1;padding:6px 10px;font-weight:600;color:#dc2626;">${escapeHtml(
        memo.meetingDateTime || '-'
      )}</td>
      <th style="border:1px solid #cbd5e1;padding:6px 10px;background:#f1f5f9;text-align:center;">회의 장소</th>
      <td style="border:1px solid #cbd5e1;padding:6px 10px;text-align:center;">${escapeHtml(
        memo.location || '-'
      )}</td>
    </tr>
    <tr>
      <th style="border:1px solid #cbd5e1;padding:6px 10px;background:#f1f5f9;text-align:center;">주최 / 주관</th>
      <td colspan="3" style="border:1px solid #cbd5e1;padding:6px 10px;font-weight:600;">${escapeHtml(
        hostLabel
      )}</td>
    </tr>
  </table>

  <div class="mom-block" style="margin-bottom:14px;">
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:6px;padding-left:8px;border-left:4px solid #1d4ed8;">1. 종합 핵심 요약 (Executive Summary)</div>
    <div style="border:1px solid #cbd5e1;border-radius:6px;background:#f8fafc;padding:12px 14px;font-size:12.5px;line-height:1.65;color:#0f172a;white-space:pre-wrap;">${escapeHtml(
      memo.executiveSummary || '등록된 핵심 요약 내용이 없습니다.'
    )}</div>
  </div>

  <div class="mom-block" style="margin-bottom:14px;">
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:6px;padding-left:8px;border-left:4px solid #0f766e;">2. 안건 현황 분석 지표 (총 ${
      dashboard.total
    }건)</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed;">
      <tr>
        <td style="border:1px solid #cbd5e1;padding:8px 10px;text-align:center;background:#ecfdf5;">
          <div style="font-size:11px;color:#065f46;font-weight:700;">긍정 / 합의</div>
          <div style="font-size:15px;font-weight:900;color:#15803d;margin-top:2px;">${
            dashboard.positiveCount
          }건 (${dashboard.positiveRate}%)</div>
        </td>
        <td style="border:1px solid #cbd5e1;padding:8px 10px;text-align:center;background:#eff6ff;">
          <div style="font-size:11px;color:#1e40af;font-weight:700;">진행 중 · OPEN</div>
          <div style="font-size:15px;font-weight:900;color:#1d4ed8;margin-top:2px;">${
            dashboard.inProgressCount
          }건 (${dashboard.inProgressRate}%)</div>
        </td>
        <td style="border:1px solid #cbd5e1;padding:8px 10px;text-align:center;background:#fef2f2;">
          <div style="font-size:11px;color:#991b1b;font-weight:700;">리스크 · 부정</div>
          <div style="font-size:15px;font-weight:900;color:#dc2626;margin-top:2px;">${
            dashboard.negativeCount
          }건 (${dashboard.negativeRate}%)</div>
        </td>
        <td style="border:1px solid #cbd5e1;padding:8px 10px;text-align:center;background:#f0fdfa;">
          <div style="font-size:11px;color:#115e59;font-weight:700;">완료 · CLOSE</div>
          <div style="font-size:15px;font-weight:900;color:#0f766e;margin-top:2px;">${
            dashboard.completedCount
          }건 (${dashboard.completedRate}%)</div>
        </td>
      </tr>
    </table>
  </div>

  <div class="mom-block" style="margin-bottom:14px;">
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:6px;padding-left:8px;border-left:4px solid #334155;">3. 핵심 정리 포인트 (${
      memo.keyTakeaways.length
    }건)</div>
    <div style="border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;padding:10px 14px;font-size:12px;">
      ${
        memo.keyTakeaways.length > 0
          ? `<ol style="margin:0;padding-left:18px;">${takeawaysHtml}</ol>`
          : takeawaysHtml
      }
    </div>
  </div>

  <div class="mom-block" style="margin-bottom:14px;">
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:6px;padding-left:8px;border-left:4px solid #1e293b;">4. 참석자 현황 (회사별)</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <tbody>${attendeesHtml}</tbody>
    </table>
  </div>

  <div style="margin-bottom:14px;">
    <div class="mom-block" style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:6px;padding-left:8px;border-left:4px solid #1d4ed8;">5. 상세 논의 안건 분석 (${
      memo.discussions.length
    }건)</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed;">
      <colgroup>
        <col style="width:52px;" />
        <col style="width:74px;" />
        <col />
        <col style="width:68px;" />
      </colgroup>
      <thead>
        <tr style="background:#1e293b;color:#ffffff;">
          <th style="border:1px solid #1e293b;padding:6px 8px;text-align:center;">No.</th>
          <th style="border:1px solid #1e293b;padding:6px 8px;text-align:center;">구분</th>
          <th style="border:1px solid #1e293b;padding:6px 10px;text-align:left;">논의 상세 내용</th>
          <th style="border:1px solid #1e293b;padding:6px 8px;text-align:center;">상태</th>
        </tr>
      </thead>
      <tbody>${discussionRowsHtml}</tbody>
    </table>
  </div>

  <div style="margin-bottom:14px;">
    <div class="mom-block" style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:6px;padding-left:8px;border-left:4px solid #b45309;">6. 회사별 · 담당자별 실행 과제 (${
      sortedActions.length
    }건)</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed;">
      <colgroup>
        <col style="width:92px;" />
        <col style="width:88px;" />
        <col style="width:72px;" />
        <col style="width:108px;" />
        <col />
        <col style="width:58px;" />
      </colgroup>
      <thead>
        <tr style="background:#334155;color:#ffffff;">
          <th style="border:1px solid #334155;padding:6px 8px;text-align:center;">기한(언제까지)</th>
          <th style="border:1px solid #334155;padding:6px 8px;text-align:center;">담당 회사</th>
          <th style="border:1px solid #334155;padding:6px 8px;text-align:center;">담당자</th>
          <th style="border:1px solid #334155;padding:6px 8px;text-align:center;">대상(누구에게)</th>
          <th style="border:1px solid #334155;padding:6px 8px;text-align:left;">실행 내용(무엇을)</th>
          <th style="border:1px solid #334155;padding:6px 6px;text-align:center;">상태</th>
        </tr>
      </thead>
      <tbody>${actionRowsHtml}</tbody>
    </table>
  </div>

  ${
    memo.reportConclusion?.trim()
      ? `
  <div class="mom-block" style="margin-bottom:8px;">
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:6px;padding-left:8px;border-left:4px solid #1d4ed8;">7. 보고서 종합 결론 및 권고사항</div>
    <div style="border:1px solid #93c5fd;border-radius:6px;background:#eff6ff;padding:12px 14px;font-size:12.5px;line-height:1.65;color:#1e3a8a;white-space:pre-wrap;">${escapeHtml(
      memo.reportConclusion
    )}</div>
  </div>`
      : ''
  }
</div>`;
}

export function generateSummaryReportHtmlDocument(memo: MeetingMemo): string {
  const inner = buildSummarySheetInnerHtml(memo);
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(memo.topic || memo.docNumber || '회의 요약 보고서')} - 요약 보고서</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #fff; }
  .sheet { width: 746px; max-width: 100%; margin: 0 auto; background: #fff; }
  td, th { word-break: break-word; overflow-wrap: anywhere; }
  @page { size: A4 portrait; margin: 10mm; }
  @media print { body { padding: 0; margin: 0; } }
</style>
</head>
<body>
${inner}
</body>
</html>`;
}

export function generateCombinedPackageHtmlDocument(memo: MeetingMemo): string {
  const momDoc = generateMomHtmlDocument(memo);
  const bodyMatch = /<body>([\s\S]*)<\/body>/i.exec(momDoc);
  const momSheetHtml = bodyMatch ? bodyMatch[1].trim() : momDoc;
  const summarySheetHtml = buildSummarySheetInnerHtml(memo);

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(memo.topic || memo.docNumber || '통합 회의록 패키지')} - 통합 MOM & 요약 보고서</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #fff; }
  .sheet { width: 746px; max-width: 100%; margin: 0 auto; background: #fff; display: flex; flex-direction: column; }
  #mom-export-sheet { min-height: 1060px; }
  .sheet-divider { margin: 28px auto; width: 746px; max-width: 100%; border-top: 2px dashed #94a3b8; page-break-before: always; break-before: page; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  td, th { word-break: break-word; overflow-wrap: anywhere; }
  @page { size: A4 portrait; margin: 10mm; }
  @media print {
    body { padding: 0; margin: 0; }
    #mom-export-sheet { min-height: 277mm; }
    .sheet-divider { border-top: none; margin: 0; height: 0; }
  }
</style>
</head>
<body>
${momSheetHtml}
<div class="sheet-divider" aria-hidden="true"></div>
${summarySheetHtml}
</body>
</html>`;
}

export function generateHtmlForKind(
  memo: MeetingMemo,
  kind: ExportDocumentKind
): string {
  if (kind === 'mom') return generateMomHtmlDocument(memo);
  if (kind === 'summary') return generateSummaryReportHtmlDocument(memo);
  return generateCombinedPackageHtmlDocument(memo);
}

/**
 * Wraps clean HTML in Microsoft Word / Hancom Office compatible headers & UTF-8 BOM
 * so `.doc` files open directly with intact borders, tables, and Korean encoding.
 */
export function wrapHtmlForWordDocument(html: string): string {
  const withoutDoctype = html.replace(/<!doctype[^>]*>/i, '').trim();
  const withWordHtmlNs = withoutDoctype.replace(
    /<html([^>]*)>/i,
    `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"$1>`
  );
  const wordHeadInject = `<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/></w:WordDocument></xml><![endif]-->`;
  const withHead = withWordHtmlNs.includes('</head>')
    ? withWordHtmlNs.replace('</head>', `${wordHeadInject}\n</head>`)
    : `${wordHeadInject}\n${withWordHtmlNs}`;
  return `\uFEFF${withHead}`;
}

function escapeCsvCell(raw: string): string {
  const s = String(raw ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function generateActionItemsCsv(memo: MeetingMemo): string {
  const sorted = sortActionItemsByDate(memo.actionItems);
  const hostFallback =
    [memo.hostCompany, memo.hostPerson].filter(Boolean).join(' · ') ||
    memo.author ||
    '-';
  const headers = [
    '문서번호',
    '프로젝트',
    '회의안건',
    '담당회사',
    '담당자',
    '대상(누구에게)',
    '기한(언제까지)',
    'D-Day',
    '우선순위',
    '상태',
    '실행내용(무엇을)',
  ];
  const rows = sorted.map((item) => {
    const status = normalizeActionStatus(item.status);
    const alarm = computeScheduleAlarmInfo(
      item.dueDate,
      status,
      item.alarmEnabled !== false
    );
    return [
      memo.docNumber || '',
      memo.projectName || '',
      memo.topic || '',
      item.company || '미지정',
      item.assignee || '미지정',
      item.targetRecipient || hostFallback,
      item.dueDate || '',
      alarm.dDayLabel,
      item.priority || '보통',
      status,
      item.task || '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}

export function buildTodoSummaryHtmlDocument(
  report: PendingTodoTextReportResult
): string {
  const rowsHtml =
    report.groups.length > 0
      ? report.groups
          .flatMap((sec) =>
            sec.assignees.flatMap((ass) =>
              ass.items.map((entry) => {
                const { todo, alarmInfo, normalizedDueDate } = entry;
                const urgencyColor =
                  alarmInfo.urgency === '기한초과' ||
                  alarmInfo.urgency === '오늘마감'
                    ? '#dc2626'
                    : alarmInfo.urgency === '임박'
                      ? '#b45309'
                      : '#334155';
                return `
              <tr>
                <td style="border:1px solid #cbd5e1;padding:6px 8px;font-weight:700;background:#f8fafc;">${escapeHtml(
                  sec.company
                )}</td>
                <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">${escapeHtml(
                  ass.assignee
                )}</td>
                <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;color:#1d4ed8;font-weight:600;">${escapeHtml(
                  todo.projectName || '-'
                )}</td>
                <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;font-weight:700;color:${urgencyColor};white-space:nowrap;">${escapeHtml(
                  normalizedDueDate || todo.dueDate
                )} (${escapeHtml(alarmInfo.dDayLabel)})</td>
                <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">${escapeHtml(
                  todo.priority
                )}</td>
                <td style="border:1px solid #cbd5e1;padding:6px 10px;">${escapeHtml(
                  todo.task
                )}</td>
              </tr>`;
              })
            )
          )
          .join('')
      : `<tr><td colspan="6" style="border:1px solid #cbd5e1;padding:16px;text-align:center;color:#64748b;">미완료된 To-Do 항목이 없습니다.</td></tr>`;

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>SGW 미완료 To-Do 요약 리포트 (${escapeHtml(report.generatedDateIso)})</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #fff; }
  .sheet { width: 746px; max-width: 100%; margin: 0 auto; background: #fff; }
  td, th { word-break: break-word; overflow-wrap: anywhere; }
  @page { size: A4 portrait; margin: 10mm; }
  @media print { body { padding: 0; margin: 0; } }
</style>
</head>
<body>
<div class="sheet" id="todo-summary-export-sheet">
  <div class="mom-block" style="border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px;">
    <div style="font-size:11px;font-weight:800;color:#1d4ed8;">SEASTAR SGW · TODO STATUS REPORT</div>
    <h1 style="margin:4px 0;font-size:20px;font-weight:900;color:#0f172a;">미완료 To-Do 회사 · 담당자별 요약 리포트</h1>
    <div style="font-size:12px;color:#475569;">
      범위: <strong>${escapeHtml(report.scopeLabel)}</strong> · 기준일: ${escapeHtml(
        report.generatedDateIso
      )} · 총 미완료 ${report.totalPendingCount}건 · 기한초과 <strong style="color:#dc2626;">${
        report.overdueCount
      }건</strong> · 당일·임박 <strong style="color:#b45309;">${report.imminentCount}건</strong>
    </div>
  </div>

  <table style="width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed;">
    <colgroup>
      <col style="width:92px;" />
      <col style="width:74px;" />
      <col style="width:78px;" />
      <col style="width:118px;" />
      <col style="width:54px;" />
      <col />
    </colgroup>
    <thead>
      <tr style="background:#1e293b;color:#ffffff;">
        <th style="border:1px solid #1e293b;padding:6px 8px;text-align:center;">회사</th>
        <th style="border:1px solid #1e293b;padding:6px 8px;text-align:center;">담당자</th>
        <th style="border:1px solid #1e293b;padding:6px 8px;text-align:center;">프로젝트</th>
        <th style="border:1px solid #1e293b;padding:6px 8px;text-align:center;">마감기한</th>
        <th style="border:1px solid #1e293b;padding:6px 6px;text-align:center;">우선</th>
        <th style="border:1px solid #1e293b;padding:6px 10px;text-align:left;">실행 과제 내용</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</div>
</body>
</html>`;
}
