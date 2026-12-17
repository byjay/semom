import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Keyboard,
  Loader2,
  Mail,
  Plus,
  Printer,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  ActionItemStatus,
  DiscussionItem,
  DiscussionStatus,
  KeyActionItem,
  MeetingMemo,
} from '../types/meeting';
import {
  type DiscussionFilterMode,
  cycleActionStatus,
  filterDiscussionsForView,
  generateMarkdownReport,
  generateMomHtmlDocument,
  groupAttendeesByCompany,
  normalizeActionStatus,
} from '../utils/momLogic';
import {
  downloadMomAsPdf,
  printHtmlViaHiddenIframe,
  triggerBlobDownload,
} from '../utils/momPdfExport';
import { doesTextMatchKeyword } from '../utils/topicKeywordLogic';
import {
  extractMomAgendaTocItems,
  type MomAgendaTocItem,
} from '../utils/momTocLogic';
import { DiscussionStatusDashboard } from './DiscussionStatusDashboard';
import { MomAgendaTocBar } from './MomAgendaTocBar';
import { OneClickOutputBar } from './OneClickOutputBar';
import { AppIconPdfDownload, SeastarWaveMark } from './SgwIcons';

interface MomDocumentSheetProps {
  memo: MeetingMemo;
  editable?: boolean;
  activeTopicKeyword?: string | null;
  showAgendaToc?: boolean;
  defaultExportKind?: 'combined' | 'mom' | 'summary';
  onUpdateMemo?: (updater: (prev: MeetingMemo) => MeetingMemo) => void;
  onSendToAttendees?: () => void;
  onSyncToSchedule?: () => Promise<void>;
}

export const MomDocumentSheet: React.FC<MomDocumentSheetProps> = ({
  memo,
  editable = true,
  activeTopicKeyword = null,
  showAgendaToc = true,
  defaultExportKind = 'mom',
  onUpdateMemo,
  onSendToAttendees,
  onSyncToSchedule,
}) => {
  const [inlineEditMode, setInlineEditMode] = useState(false);
  const [discussionFilter, setDiscussionFilter] =
    useState<DiscussionFilterMode>('ALL');
  const [copiedReport, setCopiedReport] = useState(false);
  const [isSyncingSchedule, setIsSyncingSchedule] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [activeTocAgendaId, setActiveTocAgendaId] = useState<string | null>(null);
  const tocScrollTimerRef = useRef<number | null>(null);

  const companyGroups = groupAttendeesByCompany(memo.attendees);
  const colCount = Math.max(1, companyGroups.length);
  const canTypeInline = editable && inlineEditMode && Boolean(onUpdateMemo);
  const visibleDiscussions = useMemo(
    () => filterDiscussionsForView(memo.discussions, discussionFilter),
    [memo.discussions, discussionFilter]
  );
  const tocItems = useMemo(
    () => extractMomAgendaTocItems(memo.discussions),
    [memo.discussions]
  );
  const anchorByItemKey = useMemo(() => {
    const map = new Map<string, string>();
    tocItems.forEach((toc, idx) => {
      map.set(`${toc.id}::${toc.order}::${idx}`, toc.anchorId);
      if (!map.has(toc.id)) {
        map.set(toc.id, toc.anchorId);
      }
    });
    return map;
  }, [tocItems]);

  useEffect(() => {
    setActiveTocAgendaId(null);
  }, [memo.id]);

  useEffect(() => {
    return () => {
      if (tocScrollTimerRef.current !== null) {
        window.clearTimeout(tocScrollTimerRef.current);
      }
    };
  }, []);

  const scrollToAgendaAnchor = (anchorId: string) => {
    const target = document.getElementById(anchorId);
    if (!target) return;
    target.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
      inline: 'nearest',
    });
  };

  const handleJumpToAgendaItem = (tocItem: MomAgendaTocItem) => {
    setActiveTocAgendaId(tocItem.id);
    if (tocScrollTimerRef.current !== null) {
      window.clearTimeout(tocScrollTimerRef.current);
      tocScrollTimerRef.current = null;
    }

    const isCurrentlyVisible = visibleDiscussions.some(
      (d) => d.id === tocItem.id
    );
    if (!isCurrentlyVisible && discussionFilter !== 'ALL') {
      setDiscussionFilter('ALL');
      tocScrollTimerRef.current = window.setTimeout(() => {
        scrollToAgendaAnchor(tocItem.anchorId);
        tocScrollTimerRef.current = null;
      }, 60);
      return;
    }

    scrollToAgendaAnchor(tocItem.anchorId);
  };

  const rawOrg = (memo.organizationName || '').trim();
  const brandName =
    !rawOrg || rawOrg === 'SGW Groupware' ? 'SEASTAR' : rawOrg;
  const rawSubtitle = (memo.organizationSubtitle || '').trim();
  const brandSubtitle =
    !rawSubtitle || rawSubtitle === 'Smart Groupware · Minutes of Meeting'
      ? 'World Shipbuilding & Offshore Design Provider'
      : rawSubtitle;

  const handlePrint = async () => {
    setPdfError(null);
    setPdfNotice(null);
    try {
      await printHtmlViaHiddenIframe(generateMomHtmlDocument(memo));
      setPdfNotice('공식 SEASTAR MOM A4 인쇄 창을 호출했습니다.');
      window.setTimeout(() => setPdfNotice(null), 4000);
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'A4 인쇄 문서를 준비하는 중 오류가 발생했습니다.'
      );
    }
  };

  const handleDownloadHtml = () => {
    const html = generateMomHtmlDocument(memo);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(
      blob,
      `${memo.docNumber || 'MINUTES_OF_MEETING'}.html`
    );
  };

  const handleDownloadPdf = async () => {
    setPdfError(null);
    setPdfNotice(null);
    setIsExportingPdf(true);
    try {
      const result = await downloadMomAsPdf(memo);
      setPdfNotice(
        `${result.filename} (${result.pageCount}페이지) PDF 파일이 저장되었습니다.`
      );
      window.setTimeout(() => setPdfNotice(null), 4500);
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'PDF 파일 생성 중 오류가 발생했습니다.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleCopyMarkdownReport = async () => {
    try {
      const md = generateMarkdownReport(memo);
      await navigator.clipboard.writeText(md);
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 2200);
    } catch {
      // Clipboard unsupported
    }
  };

  const handleSyncScheduleClick = async () => {
    if (!onSyncToSchedule) return;
    setIsSyncingSchedule(true);
    try {
      await onSyncToSchedule();
    } finally {
      setIsSyncingSchedule(false);
    }
  };

  const cycleStatus = (itemId: string) => {
    if (!onUpdateMemo) return;
    const nextMap: Record<DiscussionStatus, DiscussionStatus> = {
      OPEN: 'CLOSE',
      CLOSE: 'NONE',
      NONE: 'OPEN',
    };
    onUpdateMemo((prev) => ({
      ...prev,
      discussions: prev.discussions.map((d) =>
        d.id === itemId ? { ...d, status: nextMap[d.status] } : d
      ),
    }));
  };

  const toggleCritical = (itemId: string) => {
    if (!onUpdateMemo) return;
    onUpdateMemo((prev) => ({
      ...prev,
      discussions: prev.discussions.map((d) =>
        d.id === itemId ? { ...d, isCritical: !d.isCritical } : d
      ),
    }));
  };

  const updateDiscussionText = (itemId: string, text: string) => {
    if (!onUpdateMemo) return;
    onUpdateMemo((prev) => ({
      ...prev,
      discussions: prev.discussions.map((d) =>
        d.id === itemId ? { ...d, text } : d
      ),
    }));
  };

  const addBlankDiscussionRow = () => {
    if (!onUpdateMemo) return;
    setInlineEditMode(true);
    onUpdateMemo((prev) => {
      const nextOrder = prev.discussions.length + 1;
      const newItem: DiscussionItem = {
        id: `d-${Date.now()}`,
        order: nextOrder,
        text: '',
        status: 'OPEN',
        isCritical: false,
      };
      return {
        ...prev,
        discussions: [...prev.discussions, newItem],
      };
    });
  };

  const removeDiscussionRow = (itemId: string) => {
    if (!onUpdateMemo) return;
    onUpdateMemo((prev) => ({
      ...prev,
      discussions: prev.discussions
        .filter((d) => d.id !== itemId)
        .map((d, idx) => ({ ...d, order: idx + 1 })),
    }));
  };

  const sortedActionItems = useMemo(
    () =>
      [...memo.actionItems].sort((a, b) => {
        const cmpCompany = (a.company || '미지정').localeCompare(
          b.company || '미지정',
          'ko'
        );
        if (cmpCompany !== 0) return cmpCompany;
        return (a.dueDate || '9999-12-31').localeCompare(
          b.dueDate || '9999-12-31'
        );
      }),
    [memo.actionItems]
  );

  const hostCompanyDisplay =
    (memo.hostCompany || '').trim() || (memo.organizationName || '').trim();
  const hostPersonDisplay =
    (memo.hostPerson || '').trim() || (memo.author || '').trim();
  const hostDisplayLabel =
    [hostCompanyDisplay, hostPersonDisplay].filter(Boolean).join(' · ') || '-';

  const addBlankActionItemRow = () => {
    if (!onUpdateMemo) return;
    setInlineEditMode(true);
    const todayIso = new Date().toISOString().slice(0, 10);
    onUpdateMemo((prev) => {
      const nextItem: KeyActionItem = {
        id: `act-${Date.now()}`,
        company: prev.hostCompany || prev.organizationName || '',
        assignee: '',
        targetRecipient: '',
        dueDate: todayIso,
        task: '',
        priority: '높음',
        status: '진행',
        alarmEnabled: true,
      };
      return {
        ...prev,
        actionItems: [...prev.actionItems, nextItem],
      };
    });
  };

  const updateActionItemField = <K extends keyof KeyActionItem>(
    itemId: string,
    field: K,
    value: KeyActionItem[K]
  ) => {
    if (!onUpdateMemo) return;
    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((item) =>
        item.id === itemId ? { ...item, [field]: value } : item
      ),
    }));
  };

  const cycleActionItemStatusRow = (itemId: string) => {
    if (!onUpdateMemo) return;
    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((item) =>
        item.id === itemId
          ? {
              ...item,
              status: cycleActionStatus(item.status) as ActionItemStatus,
            }
          : item
      ),
    }));
  };

  const removeActionItemRow = (itemId: string) => {
    if (!onUpdateMemo) return;
    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: prev.actionItems.filter((item) => item.id !== itemId),
    }));
  };

  return (
    <div className="space-y-4">
      {/* Current Tab Discussion Status Dashboard (긍정/부정/진행 중/완료) */}
      <div className="mx-auto max-w-[860px]">
        <DiscussionStatusDashboard
          discussions={memo.discussions}
          activeFilter={discussionFilter}
          onSelectFilter={setDiscussionFilter}
          topic={memo.topic}
          projectName={memo.projectName}
        />
      </div>

      {/* App-Style MOM Action Toolbar */}
      <div className="no-print mx-auto max-w-[860px] rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-700 shrink-0">
              <FileText className="h-4 w-4" strokeWidth={1.9} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                공식 회의록 첨부양식 (MINUTES of MEETING)
              </h2>
              <p className="text-[11px] text-slate-500 tabular-nums">
                {memo.docNumber} · ★ 클릭으로 중요 안건 지정 · OPEN/CLOSE 탭으로 상태 전환
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editable && onUpdateMemo && (
              <>
                <button
                  type="button"
                  onClick={addBlankDiscussionRow}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5 text-blue-700" strokeWidth={2} />
                  안건 행 추가
                </button>
                <button
                  type="button"
                  onClick={addBlankActionItemRow}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5 text-emerald-700" strokeWidth={2} />
                  실행 과제 행 추가
                </button>
                <button
                  type="button"
                  onClick={() => setInlineEditMode((v) => !v)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    inlineEditMode
                      ? 'border-blue-300 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" strokeWidth={1.9} />
                  {inlineEditMode ? '키인 편집 완료' : '직접 수정'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleCopyMarkdownReport}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {copiedReport ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  보고서 복사됨
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                  보고서 복사
                </>
              )}
            </button>
            {onSyncToSchedule && (
              <button
                type="button"
                onClick={handleSyncScheduleClick}
                disabled={isSyncingSchedule}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <CalendarPlus className="h-3.5 w-3.5 text-blue-700" />
                {isSyncingSchedule ? '등록 중...' : '프로젝트 일정 등록'}
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
              HTML 저장
            </button>
            <button
              type="button"
              onClick={() => void handlePrint()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" strokeWidth={1.9} />
              인쇄
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isExportingPdf}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isExportingPdf ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  PDF 생성 중...
                </>
              ) : (
                <>
                  <AppIconPdfDownload className="h-4 w-4" />
                  PDF 다운로드
                </>
              )}
            </button>
            {onSendToAttendees && (
              <button
                type="button"
                onClick={onSendToAttendees}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Mail className="h-3.5 w-3.5" strokeWidth={1.9} />
                참석자 바로 이메일 송부
              </button>
            )}
          </div>
        </div>

        {pdfNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{pdfNotice}</span>
          </div>
        )}

        {pdfError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700"
          >
            {pdfError}
          </div>
        )}
      </div>

      {/* Unified One-Click Output Hub (Combined MOM+Summary / MOM / Summary) */}
      <div className="mx-auto max-w-[860px]">
        <OneClickOutputBar
          memo={memo}
          defaultKind={defaultExportKind}
          onOpenEmailModal={onSendToAttendees}
        />
      </div>

      {/* Clickable Key Agenda Table of Contents Navigation Bar */}
      {showAgendaToc && (
        <div className="mx-auto max-w-[860px]">
          <MomAgendaTocBar
            items={tocItems}
            activeAgendaId={activeTocAgendaId}
            activeFilterLabel={
              discussionFilter !== 'ALL' ? discussionFilter : undefined
            }
            onSelectAgenda={handleJumpToAgendaItem}
          />
        </div>
      )}

      {/* Printable A4 Sheet (Restored SEASTAR Official MOM Form — Strict A4 Proportions Even When Empty) */}
      <div className="no-print flex items-center justify-between text-[11px] text-slate-500 px-1">
        <span>A4 공식 SEASTAR MOM 양식 (794×1123)</span>
        <span className="font-medium text-blue-700">좌우 스와이프로 전체 보기</span>
      </div>
      <div className="w-full overflow-x-auto pb-2 print:overflow-visible print:pb-0">
        <div
          data-testid="mom-document-sheet"
          className="print-only-sheet mx-auto w-[794px] min-w-[794px] min-h-[1123px] border border-slate-400 bg-white p-9 text-slate-950 flex flex-col shadow-sm"
        >
        {/* Top Header Row */}
        <div className="flex flex-row items-start justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <SeastarWaveMark className="h-11 w-12 shrink-0" />
              <div>
                {canTypeInline ? (
                  <div className="space-y-1">
                    <input
                      aria-label="발행 회사명"
                      value={memo.organizationName || ''}
                      onChange={(e) =>
                        onUpdateMemo!((prev) => ({
                          ...prev,
                          organizationName: e.target.value,
                        }))
                      }
                      placeholder="SEASTAR"
                      className="text-xl font-black tracking-tight text-[#C81E1E] bg-blue-50/40 px-1.5 py-0.5 rounded focus:outline-none"
                    />
                    <input
                      aria-label="발행 회사 부제"
                      value={memo.organizationSubtitle || ''}
                      onChange={(e) =>
                        onUpdateMemo!((prev) => ({
                          ...prev,
                          organizationSubtitle: e.target.value,
                        }))
                      }
                      placeholder="World Shipbuilding & Offshore Design Provider"
                      className="block w-full text-[10px] text-[#1E3A5F] bg-blue-50/40 px-1.5 py-0.5 rounded focus:outline-none"
                    />
                  </div>
                ) : (
                  <>
                    <div
                      data-testid="mom-brand-name"
                      className="text-[26px] font-black tracking-tight text-[#C81E1E] leading-none"
                    >
                      {brandName}
                    </div>
                    <div className="text-[10.5px] italic font-medium text-[#1E3A5F] mt-0.5">
                      {brandSubtitle}
                    </div>
                  </>
                )}
              </div>
            </div>
            <h1 className="text-[30px] font-black tracking-tight text-black leading-tight">
              MINUTES of MEETING
            </h1>
          </div>

          <table className="w-[248px] shrink-0 border-collapse text-xs tabular-nums">
            <tbody>
              <tr>
                <th className="w-24 border border-slate-900 bg-white px-2.5 py-1.5 font-medium text-center">
                  부 서
                </th>
                <td className="border border-slate-900 px-2.5 py-1.5 text-center">
                  {canTypeInline ? (
                    <input
                      aria-label="문서 부서"
                      value={memo.department}
                      onChange={(e) =>
                        onUpdateMemo!((prev) => ({
                          ...prev,
                          department: e.target.value,
                        }))
                      }
                      placeholder="부서 입력"
                      className="w-full text-center bg-blue-50/40 focus:outline-none"
                    />
                  ) : (
                    memo.department || ''
                  )}
                </td>
              </tr>
              <tr>
                <th className="border border-slate-900 bg-white px-2.5 py-1.5 font-medium text-center">
                  페이지번호
                </th>
                <td className="border border-slate-900 px-2.5 py-1.5 text-center">
                  {memo.pageLabel || '1/1 페이지'}
                </td>
              </tr>
              <tr>
                <th className="border border-slate-900 bg-white px-2.5 py-1.5 font-medium text-center">
                  작 성 자
                </th>
                <td className="border border-slate-900 px-2.5 py-1.5 text-center">
                  {canTypeInline ? (
                    <input
                      aria-label="문서 작성자"
                      value={memo.author}
                      onChange={(e) =>
                        onUpdateMemo!((prev) => ({
                          ...prev,
                          author: e.target.value,
                        }))
                      }
                      placeholder="작성자 입력"
                      className="w-full text-center bg-blue-50/40 focus:outline-none"
                    />
                  ) : (
                    memo.author || '-'
                  )}
                </td>
              </tr>
              <tr>
                <th className="border border-slate-900 bg-white px-2.5 py-1.5 font-medium text-center">
                  작성일자
                </th>
                <td className="border border-slate-900 px-2.5 py-1.5 text-center font-medium">
                  {memo.createdDate}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Meeting Header Grid: Row 1 (Date/Time + Location) */}
        <table className="w-full table-fixed border-collapse text-[12.5px]">
          <colgroup>
            <col className="w-[104px]" />
            <col />
            <col className="w-[88px]" />
            <col className="w-[176px]" />
          </colgroup>
          <tbody>
            <tr>
              <th className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-semibold text-center">
                Date / Time
              </th>
              <td className="border border-slate-900 px-3 py-1.5 font-bold text-red-600 tabular-nums">
                {canTypeInline ? (
                  <input
                    aria-label="회의 일시"
                    value={memo.meetingDateTime}
                    onChange={(e) =>
                      onUpdateMemo!((prev) => ({
                        ...prev,
                        meetingDateTime: e.target.value,
                      }))
                    }
                    className="w-full bg-red-50/40 text-red-600 font-bold focus:outline-none"
                  />
                ) : (
                  memo.meetingDateTime
                )}
              </td>
              <th className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-semibold text-center">
                Location
              </th>
              <td className="border border-slate-900 px-3 py-1.5 text-center">
                {canTypeInline ? (
                  <input
                    aria-label="회의 장소"
                    value={memo.location}
                    onChange={(e) =>
                      onUpdateMemo!((prev) => ({
                        ...prev,
                        location: e.target.value,
                      }))
                    }
                    placeholder="장소 입력"
                    className="w-full text-center bg-blue-50/40 focus:outline-none"
                  />
                ) : (
                  memo.location || '-'
                )}
              </td>
            </tr>
            <tr>
              <th className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-semibold text-center">
                주최 / 주관
              </th>
              <td
                colSpan={3}
                className="border border-slate-900 px-3 py-1.5 font-semibold text-slate-900"
              >
                {canTypeInline ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      aria-label="주최 회사"
                      value={memo.hostCompany ?? hostCompanyDisplay}
                      onChange={(e) =>
                        onUpdateMemo!((prev) => ({
                          ...prev,
                          hostCompany: e.target.value,
                        }))
                      }
                      placeholder="주최 회사 입력"
                      className="w-full bg-blue-50/40 px-1.5 py-0.5 rounded font-semibold focus:outline-none"
                    />
                    <input
                      aria-label="주최자"
                      value={memo.hostPerson ?? hostPersonDisplay}
                      onChange={(e) =>
                        onUpdateMemo!((prev) => ({
                          ...prev,
                          hostPerson: e.target.value,
                        }))
                      }
                      placeholder="주최/주관 담당자 입력"
                      className="w-full bg-blue-50/40 px-1.5 py-0.5 rounded font-semibold focus:outline-none"
                    />
                  </div>
                ) : (
                  hostDisplayLabel
                )}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Meeting Header Grid: Rows 2-4 (Attendees grouped equally by company + Topic) */}
        <table className="w-full table-fixed border-collapse text-[12.5px] -mt-[1px] mb-3.5">
          <colgroup>
            <col className="w-[104px]" />
            {Array.from({ length: colCount }).map((_, idx) => (
              <col key={idx} />
            ))}
          </colgroup>
          <tbody>
            <tr>
              <th
                className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-semibold text-center"
                rowSpan={2}
              >
                Attendees
              </th>
              {companyGroups.length > 0 ? (
                companyGroups.map((group) => (
                  <th
                    key={group.company}
                    className="border border-slate-900 bg-slate-50 px-3 py-1.5 font-semibold text-center text-slate-900"
                  >
                    {group.company}
                  </th>
                ))
              ) : (
                <th className="border border-slate-900 bg-slate-50 px-3 py-1.5 font-semibold text-center">
                  참석 회사
                </th>
              )}
            </tr>

            <tr>
              {companyGroups.length > 0 ? (
                companyGroups.map((group) => (
                  <td
                    key={`${group.company}-members`}
                    className="border border-slate-900 px-3 py-1.5 text-slate-800"
                  >
                    {group.membersLine}
                  </td>
                ))
              ) : (
                <td className="border border-slate-900 px-3 py-1.5 text-slate-400">
                  화자·소속회사 매핑 또는 명함 OCR로 참석자를 등록해 주세요.
                </td>
              )}
            </tr>

            <tr>
              <th className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-semibold text-center">
                Topic
              </th>
              <td
                className="border border-slate-900 px-3 py-1.5 font-semibold text-slate-950"
                colSpan={colCount}
              >
                {canTypeInline ? (
                  <input
                    aria-label="회의 안건"
                    value={memo.topic}
                    onChange={(e) =>
                      onUpdateMemo!((prev) => ({
                        ...prev,
                        topic: e.target.value,
                      }))
                    }
                    placeholder="회의 안건 입력"
                    className="w-full bg-blue-50/40 font-semibold focus:outline-none"
                  />
                ) : (
                  memo.topic || '-'
                )}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Discussion Table (Expands to preserve full A4 sheet geometry even when empty) */}
        <div className="flex-1 flex flex-col">
          <table className="w-full flex-1 h-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#333333] text-white">
                <th className="border border-slate-900 px-3 py-2 text-center font-semibold tracking-wide">
                  상 세 내 용 (Discussion)
                </th>
                <th className="w-16 border border-slate-900 px-2 py-2 text-center font-semibold">
                  OPEN
                </th>
                <th className="w-16 border border-slate-900 px-2 py-2 text-center font-semibold">
                  CLOSE
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleDiscussions.length === 0 ? (
                <tr className="h-full">
                  <td className="border border-slate-900 px-4 py-10 text-center align-middle text-slate-400">
                    {memo.discussions.length === 0
                      ? '등록된 상세 논의사항이 없습니다. 음성·텍스트 분석을 실행하거나 상단 ‘안건 행 추가’를 눌러 작성하세요.'
                      : '선택한 필터 조건에 해당하는 안건이 없습니다. 대시보드에서 필터를 해제해 주세요.'}
                  </td>
                  <td className="border border-slate-900 px-2 py-2" />
                  <td className="border border-slate-900 px-2 py-2" />
                </tr>
              ) : (
                <>
                  {visibleDiscussions.map((item, idx) => {
                    const isKeywordMatch =
                      Boolean(activeTopicKeyword) &&
                      doesTextMatchKeyword(
                        [item.text, ...(item.subLines || []), item.ownerCompany || ''].join(' '),
                        activeTopicKeyword
                      );
                    const isTocActive = activeTocAgendaId === item.id;
                    const rowAnchorId =
                      anchorByItemKey.get(`${item.id}::${item.order}::${idx}`) ||
                      anchorByItemKey.get(item.id) ||
                      `mom-agenda-${item.id || idx + 1}`;
                    return (
                <tr
                  key={`${item.id}-${idx}`}
                  id={rowAnchorId}
                  data-topic-match={isKeywordMatch ? 'true' : 'false'}
                  data-toc-active={isTocActive ? 'true' : 'false'}
                  className={`group transition-colors ${
                    isTocActive
                      ? 'bg-blue-50/90'
                      : isKeywordMatch
                        ? 'bg-amber-50/85'
                        : ''
                  }`}
                >
                  <td
                    className={`border border-slate-900 px-3 py-2 align-top leading-relaxed ${
                      item.isCritical
                        ? 'text-red-600 font-bold'
                        : 'text-slate-900'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <span className="tabular-nums shrink-0">{item.order}.</span>
                      <div className="flex-1 min-w-0">
                        {canTypeInline ? (
                          <input
                            aria-label={`논의 안건 ${item.order}`}
                            value={item.text}
                            onChange={(e) =>
                              updateDiscussionText(item.id, e.target.value)
                            }
                            placeholder="논의 사항을 입력하세요"
                            className={`w-full bg-blue-50/40 focus:outline-none ${
                              item.isCritical
                                ? 'text-red-600 font-bold'
                                : 'text-slate-900'
                            }`}
                          />
                        ) : (
                          <span>{item.text || '-'}</span>
                        )}

                        {item.subLines && item.subLines.length > 0 && (
                          <div
                            className={`mt-1 pl-3 space-y-0.5 font-normal ${
                              item.isCritical ? 'text-red-600' : 'text-slate-700'
                            }`}
                          >
                            {item.subLines.map((sub, idx) => (
                              <div key={idx}>{sub}</div>
                            ))}
                          </div>
                        )}
                      </div>

                      {editable && onUpdateMemo && (
                        <div className="no-print flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleCritical(item.id)}
                            aria-label={`안건 ${item.order} 중요 플래그 전환`}
                            aria-pressed={item.isCritical}
                            title={item.isCritical ? '중요 해제' : '중요 지정'}
                            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold border transition-colors ${
                              item.isCritical
                                ? 'border-red-300 bg-red-50 text-red-700'
                                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                            }`}
                          >
                            <Star
                              className={`h-3 w-3 ${
                                item.isCritical
                                  ? 'fill-red-600 text-red-600'
                                  : 'text-slate-400'
                              }`}
                            />
                            중요
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDiscussionRow(item.id)}
                            aria-label={`안건 ${item.order} 삭제`}
                            className="rounded-md p-1 text-slate-400 hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </td>

                  <td className="border border-slate-900 px-2 py-2 text-center align-middle">
                    {editable && onUpdateMemo ? (
                      <button
                        type="button"
                        onClick={() => cycleStatus(item.id)}
                        aria-label={`안건 ${item.order} OPEN 상태 전환`}
                        className="w-full h-6 text-xs font-bold text-amber-700 hover:bg-amber-50 rounded"
                      >
                        {item.status === 'OPEN' ? '○' : ''}
                      </button>
                    ) : (
                      <span className="text-xs font-bold text-amber-700">
                        {item.status === 'OPEN' ? '○' : ''}
                      </span>
                    )}
                  </td>

                  <td className="border border-slate-900 px-2 py-2 text-center align-middle">
                    {editable && onUpdateMemo ? (
                      <button
                        type="button"
                        onClick={() => cycleStatus(item.id)}
                        aria-label={`안건 ${item.order} CLOSE 상태 전환`}
                        className="w-full h-6 text-xs font-bold text-emerald-700 hover:bg-emerald-50 rounded"
                      >
                        {item.status === 'CLOSE' ? '✓' : ''}
                      </button>
                    ) : (
                      <span className="text-xs font-bold text-emerald-700">
                        {item.status === 'CLOSE' ? '✓' : ''}
                      </span>
                    )}
                  </td>
                </tr>
                    );
                  })
                  }
                  <tr aria-hidden="true" className="h-full">
                    <td className="border border-slate-900 px-3 py-2">&nbsp;</td>
                    <td className="border border-slate-900 px-2 py-2">&nbsp;</td>
                    <td className="border border-slate-900 px-2 py-2">&nbsp;</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>

        {/* Company- & Assignee-Grouped Action Plan & To-Do Table (Matched SEASTAR MOM Style) */}
        <table
          data-testid="mom-action-plan-table"
          className="w-full table-fixed border-collapse text-[12px] mt-3.5"
        >
          <colgroup>
            <col className="w-[96px]" />
            <col className="w-[78px]" />
            <col className="w-[98px]" />
            <col className="w-[118px]" />
            <col />
            <col className="w-[68px]" />
          </colgroup>
          <thead>
            <tr className="bg-[#333333] text-white">
              <th
                colSpan={6}
                className="border border-slate-900 px-3 py-2 text-center font-semibold tracking-wide"
              >
                회사별 · 담당자별 실행 과제 및 To-Do (Action Plan — 누가 · 언제까지 · 누구에게 · 무엇을)
              </th>
            </tr>
            <tr className="bg-slate-200/80 text-slate-950">
              <th className="border border-slate-900 px-2 py-1.5 text-center font-semibold">
                담당 회사
              </th>
              <th className="border border-slate-900 px-2 py-1.5 text-center font-semibold">
                담당자
              </th>
              <th className="border border-slate-900 px-2 py-1.5 text-center font-semibold">
                기한(언제까지)
              </th>
              <th className="border border-slate-900 px-2 py-1.5 text-center font-semibold">
                대상(누구에게)
              </th>
              <th className="border border-slate-900 px-2 py-1.5 text-center font-semibold">
                실행 내용(무엇을)
              </th>
              <th className="border border-slate-900 px-1.5 py-1.5 text-center font-semibold">
                상태
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedActionItems.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="border border-slate-900 px-4 py-5 text-center text-slate-400"
                >
                  등록된 회사·담당자별 실행 계획이 없습니다. 상단 ‘실행 과제 행 추가’ 또는 AI 분석으로 자동 생성하세요.
                </td>
              </tr>
            ) : (
              sortedActionItems.map((item, idx) => {
                const status = normalizeActionStatus(item.status);
                const isKeywordMatch =
                  Boolean(activeTopicKeyword) &&
                  doesTextMatchKeyword(
                    `${item.company} ${item.assignee} ${item.targetRecipient || ''} ${item.task}`,
                    activeTopicKeyword
                  );
                return (
                  <tr
                    key={item.id}
                    data-topic-match={isKeywordMatch ? 'true' : 'false'}
                    className={isKeywordMatch ? 'bg-amber-50/85' : undefined}
                  >
                    <td className="border border-slate-900 bg-slate-50/70 px-2 py-1.5 text-center font-semibold text-slate-900 align-top">
                      {canTypeInline ? (
                        <input
                          aria-label={`실행과제 ${idx + 1} 담당 회사`}
                          value={item.company}
                          onChange={(e) =>
                            updateActionItemField(
                              item.id,
                              'company',
                              e.target.value
                            )
                          }
                          placeholder="회사명"
                          className="w-full text-center bg-blue-50/40 rounded px-1 py-0.5 font-semibold focus:outline-none"
                        />
                      ) : (
                        item.company || '미지정'
                      )}
                    </td>
                    <td className="border border-slate-900 px-2 py-1.5 text-center text-slate-800 align-top">
                      {canTypeInline ? (
                        <input
                          aria-label={`실행과제 ${idx + 1} 담당자`}
                          value={item.assignee}
                          onChange={(e) =>
                            updateActionItemField(
                              item.id,
                              'assignee',
                              e.target.value
                            )
                          }
                          placeholder="담당자"
                          className="w-full text-center bg-blue-50/40 rounded px-1 py-0.5 focus:outline-none"
                        />
                      ) : (
                        item.assignee || '미지정'
                      )}
                    </td>
                    <td className="border border-slate-900 px-1.5 py-1.5 text-center font-bold text-blue-700 tabular-nums align-top">
                      {canTypeInline ? (
                        <input
                          type="date"
                          aria-label={`실행과제 ${idx + 1} 기한`}
                          value={item.dueDate}
                          onChange={(e) =>
                            updateActionItemField(
                              item.id,
                              'dueDate',
                              e.target.value
                            )
                          }
                          className="w-full text-center bg-blue-50/40 rounded px-0.5 py-0.5 text-[11px] font-bold text-blue-700 focus:outline-none"
                        />
                      ) : (
                        item.dueDate || '-'
                      )}
                    </td>
                    <td className="border border-slate-900 px-2 py-1.5 text-center text-slate-700 align-top">
                      {canTypeInline ? (
                        <input
                          aria-label={`실행과제 ${idx + 1} 대상(누구에게)`}
                          value={item.targetRecipient || ''}
                          onChange={(e) =>
                            updateActionItemField(
                              item.id,
                              'targetRecipient',
                              e.target.value
                            )
                          }
                          placeholder={hostDisplayLabel !== '-' ? hostDisplayLabel : '보고·전달 대상'}
                          className="w-full text-center bg-blue-50/40 rounded px-1 py-0.5 focus:outline-none"
                        />
                      ) : (
                        item.targetRecipient || hostDisplayLabel
                      )}
                    </td>
                    <td className="border border-slate-900 px-2.5 py-1.5 text-slate-900 leading-relaxed align-top">
                      <div className="flex items-start gap-1.5">
                        <div className="flex-1 min-w-0">
                          {canTypeInline ? (
                            <input
                              aria-label={`실행과제 ${idx + 1} 내용`}
                              value={item.task}
                              onChange={(e) =>
                                updateActionItemField(
                                  item.id,
                                  'task',
                                  e.target.value
                                )
                              }
                              placeholder="구체적 실행 내용(무엇을) 입력"
                              className="w-full bg-blue-50/40 rounded px-1 py-0.5 focus:outline-none"
                            />
                          ) : (
                            <span>{item.task || '-'}</span>
                          )}
                        </div>
                        {canTypeInline && (
                          <button
                            type="button"
                            onClick={() => removeActionItemRow(item.id)}
                            aria-label={`실행과제 ${idx + 1} 삭제`}
                            className="no-print rounded p-0.5 text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="border border-slate-900 px-1.5 py-1.5 text-center align-middle">
                      {editable && onUpdateMemo ? (
                        <button
                          type="button"
                          onClick={() => cycleActionItemStatusRow(item.id)}
                          aria-label={`실행과제 ${idx + 1} 상태 전환`}
                          className={`w-full rounded px-1 py-0.5 text-[11px] font-bold hover:bg-slate-100 ${
                            status === '완료'
                              ? 'text-emerald-700'
                              : status === '리마인드'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {status}
                        </button>
                      ) : (
                        <span
                          className={`text-[11px] font-bold ${
                            status === '완료'
                              ? 'text-emerald-700'
                              : status === '리마인드'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {status}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

          <div className="mt-4 text-center text-xs font-bold text-slate-700 tabular-nums">
            {memo.pageLabel || '1 / 1'}
          </div>
        </div>
      </div>
    </div>
  );
};
