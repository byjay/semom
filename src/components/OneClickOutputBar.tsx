import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  Mail,
  Printer,
} from 'lucide-react';
import type { MeetingMemo } from '../types/meeting';
import { generateMarkdownReport } from '../utils/momLogic';
import { downloadOneClickOutput } from '../utils/momPdfExport';
import type {
  ExportDocumentKind,
  ExportOutputFormat,
} from '../utils/reportExportLogic';
import { AppIconPdfDownload } from './SgwIcons';

interface OneClickOutputBarProps {
  memo: MeetingMemo;
  defaultKind?: ExportDocumentKind;
  onOpenEmailModal?: () => void;
  onGoToMomTab?: () => void;
}

const KIND_OPTIONS: Array<{ id: ExportDocumentKind; label: string }> = [
  { id: 'combined', label: '통합 (MOM+요약)' },
  { id: 'mom', label: '공식 MOM' },
  { id: 'summary', label: '요약 보고서' },
];

export const OneClickOutputBar: React.FC<OneClickOutputBarProps> = ({
  memo,
  defaultKind = 'combined',
  onOpenEmailModal,
  onGoToMomTab,
}) => {
  const [selectedKind, setSelectedKind] =
    useState<ExportDocumentKind>(defaultKind);
  const [busyFormat, setBusyFormat] = useState<ExportOutputFormat | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const flashNotice = (msg: string, ms = 4500) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, ms);
  };

  const runOutput = async (format: ExportOutputFormat) => {
    setErrorMsg(null);
    setNotice(null);
    setBusyFormat(format);
    try {
      const result = await downloadOneClickOutput(memo, selectedKind, format);
      flashNotice(result.message, 4500);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : '문서 출력 중 오류가 발생했습니다.'
      );
    } finally {
      setBusyFormat(null);
    }
  };

  const handleCopyMarkdown = async () => {
    setErrorMsg(null);
    try {
      await navigator.clipboard.writeText(generateMarkdownReport(memo));
      setCopiedMd(true);
      flashNotice('통합 회의록·요약 Markdown 보고서를 클립보드에 복사했습니다.', 2800);
      window.setTimeout(() => setCopiedMd(false), 2800);
    } catch {
      setErrorMsg('클립보드 복사에 실패했습니다. Markdown (.md) 저장을 이용해 주세요.');
    }
  };

  return (
    <section
      data-testid="one-click-output-bar"
      aria-label="원클릭 통합 출력"
      className="no-print rounded-xl border border-blue-200 bg-white p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700 shrink-0">
            <Printer className="h-4 w-4" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-slate-950 truncate">
              원클릭 통합 출력 (MOM · 요약보고서)
            </h3>
            <p className="text-[11px] text-slate-500 tabular-nums truncate">
              {memo.docNumber || 'SEASTAR-MOM'} · PDF·인쇄·Word·HTML·MD·CSV 즉시 출력
            </p>
          </div>
        </div>

        {onGoToMomTab && (
          <button
            type="button"
            onClick={onGoToMomTab}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3 w-3 text-blue-700" />
            MOM 양식 열기
          </button>
        )}
      </div>

      {/* Output Document Target Selector */}
      <div
        role="group"
        aria-label="출력 대상 문서 선택"
        className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1"
      >
        {KIND_OPTIONS.map((opt) => {
          const active = selectedKind === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              data-testid={`oneclick-kind-${opt.id}`}
              aria-pressed={active}
              onClick={() => setSelectedKind(opt.id)}
              className={`h-8 rounded-lg px-2 text-[11px] font-semibold transition-colors truncate ${
                active
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Primary One-Click Actions: PDF + Print */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="oneclick-pdf-btn"
          disabled={busyFormat !== null}
          onClick={() => void runOutput('pdf')}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
        >
          {busyFormat === 'pdf' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              PDF 생성 중...
            </>
          ) : (
            <>
              <AppIconPdfDownload className="h-4 w-4 shrink-0" />
              원클릭 PDF 저장
            </>
          )}
        </button>

        <button
          type="button"
          data-testid="oneclick-print-btn"
          disabled={busyFormat !== null}
          onClick={() => void runOutput('print')}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
        >
          {busyFormat === 'print' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              인쇄 준비 중...
            </>
          ) : (
            <>
              <Printer className="h-3.5 w-3.5 shrink-0" />
              A4 바로 인쇄
            </>
          )}
        </button>
      </div>

      {/* Secondary Format Outputs */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          data-testid="oneclick-word-btn"
          disabled={busyFormat !== null}
          onClick={() => void runOutput('doc')}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
        >
          <Download className="h-3 w-3 text-blue-700 shrink-0" />
          Word (.doc)
        </button>

        <button
          type="button"
          data-testid="oneclick-html-btn"
          disabled={busyFormat !== null}
          onClick={() => void runOutput('html')}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
        >
          <Globe className="h-3 w-3 text-slate-600 shrink-0" />
          HTML 저장
        </button>

        <button
          type="button"
          data-testid="oneclick-md-btn"
          disabled={busyFormat !== null}
          onClick={() => void runOutput('md')}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
        >
          <FileText className="h-3 w-3 text-slate-600 shrink-0" />
          Markdown
        </button>

        <button
          type="button"
          data-testid="oneclick-csv-btn"
          disabled={busyFormat !== null}
          onClick={() => void runOutput('csv')}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
        >
          <FileSpreadsheet className="h-3 w-3 text-emerald-700 shrink-0" />
          과제 CSV
        </button>

        <button
          type="button"
          data-testid="oneclick-copy-btn"
          onClick={() => void handleCopyMarkdown()}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
        >
          {copiedMd ? (
            <>
              <Check className="h-3 w-3 text-emerald-600 shrink-0" />
              복사 완료
            </>
          ) : (
            <>
              <Copy className="h-3 w-3 text-slate-600 shrink-0" />
              보고서 복사
            </>
          )}
        </button>

        {onOpenEmailModal ? (
          <button
            type="button"
            data-testid="oneclick-email-btn"
            onClick={onOpenEmailModal}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
          >
            <Mail className="h-3 w-3 shrink-0" />
            메일 송부
          </button>
        ) : (
          <div />
        )}
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-800"
        >
          {notice}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700"
        >
          {errorMsg}
        </div>
      )}
    </section>
  );
};
