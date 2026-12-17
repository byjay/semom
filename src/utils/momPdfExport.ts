import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import type { MeetingMemo } from '../types/meeting';
import {
  computeSafePdfPageSlices,
  generateMarkdownReport,
  generateMomHtmlDocument,
} from './momLogic';
import {
  type ExportDocumentKind,
  type ExportOutputFormat,
  buildExportFilename,
  generateActionItemsCsv,
  generateCombinedPackageHtmlDocument,
  generateHtmlForKind,
  generateSummaryReportHtmlDocument,
  wrapHtmlForWordDocument,
} from './reportExportLogic';

export interface PdfExportResult {
  filename: string;
  pageCount: number;
  blob: Blob;
}

export interface OneClickOutputResult {
  kind: ExportDocumentKind;
  format: ExportOutputFormat;
  filename?: string;
  pageCount?: number;
  message: string;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * Prints an arbitrary pure-HTML document cleanly through an offscreen hidden iframe
 * so mobile shell constraints (`max-w-[430px]`, `overflow-x-clip`) never clip A4 output
 * and `window.open` popups are never needed.
 */
export async function printHtmlViaHiddenIframe(html: string): Promise<void> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '794px';
  iframe.style.height = '1123px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.zIndex = '-1';
  document.body.appendChild(iframe);

  const cleanup = () => {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timeoutId = window.setTimeout(
        () => reject(new Error('인쇄 문서 준비 시간이 초과되었습니다.')),
        10000
      );
      iframe.onload = () => {
        window.clearTimeout(timeoutId);
        resolve();
      };
      iframe.srcdoc = html;
    });

    const iframeDoc = iframe.contentDocument;
    if (iframeDoc?.fonts?.ready) {
      await iframeDoc.fonts.ready;
    }
    await new Promise<void>((resolve) =>
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => resolve())
      )
    );

    const win = iframe.contentWindow;
    if (!win) {
      throw new Error('인쇄 창을 초기화할 수 없습니다.');
    }

    win.focus();
    win.print();

    // Defer cleanup until after print dialog finishes or failsafe timeout expires
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      win.addEventListener('afterprint', done, { once: true });
      window.setTimeout(done, 2500);
    });
  } finally {
    cleanup();
  }
}

interface CapturedSheetPages {
  slices: Array<{ canvas: HTMLCanvasElement; renderedHeightMm: number }>;
  printableWidthMm: number;
  marginXMm: number;
  marginTopMm: number;
  pageWidthMm: number;
  pageHeightMm: number;
}

async function captureSheetElementToA4Slices(
  sheetEl: HTMLElement
): Promise<CapturedSheetPages> {
  const sheetRect = sheetEl.getBoundingClientRect();
  const rowBottomsCss: number[] = [];
  sheetEl.querySelectorAll('tr, .mom-block').forEach((node) => {
    const rect = node.getBoundingClientRect();
    const bottom = rect.bottom - sheetRect.top;
    if (bottom > 0) {
      rowBottomsCss.push(bottom);
    }
  });

  const captureScale = 2;
  const fullCanvas = await html2canvas(sheetEl, {
    scale: captureScale,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
    windowWidth: 794,
  });

  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginXMm = 10;
  const marginTopMm = 10;
  const marginBottomMm = 14;
  const printableWidthMm = pageWidthMm - marginXMm * 2;
  const printableHeightMm = pageHeightMm - marginTopMm - marginBottomMm;

  const pxPerMm = fullCanvas.width / printableWidthMm;
  const maxPageHeightCanvasPx = Math.floor(printableHeightMm * pxPerMm);
  const scaledRowBottoms = rowBottomsCss.map((y) => y * captureScale);

  const rawSlices = computeSafePdfPageSlices(
    fullCanvas.height,
    maxPageHeightCanvasPx,
    scaledRowBottoms
  );

  const slices = rawSlices.map((slice) => {
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = fullCanvas.width;
    pageCanvas.height = slice.height;
    const ctx = pageCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      ctx.drawImage(
        fullCanvas,
        0,
        slice.startY,
        fullCanvas.width,
        slice.height,
        0,
        0,
        fullCanvas.width,
        slice.height
      );
    }
    return {
      canvas: pageCanvas,
      renderedHeightMm: slice.height / pxPerMm,
    };
  });

  return {
    slices,
    printableWidthMm,
    marginXMm,
    marginTopMm,
    pageWidthMm,
    pageHeightMm,
  };
}

export async function renderHtmlSheetsAsPdf(params: {
  html: string;
  sheetSelectors: string[];
  filename: string;
  triggerDownload?: boolean;
}): Promise<PdfExportResult> {
  const { html, sheetSelectors, filename, triggerDownload = true } = params;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '794px';
  iframe.style.height = '1800px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  try {
    await new Promise<void>((resolve, reject) => {
      const timeoutId = window.setTimeout(
        () => reject(new Error('PDF 렌더링 준비 시간이 초과되었습니다.')),
        12000
      );
      iframe.onload = () => {
        window.clearTimeout(timeoutId);
        resolve();
      };
      iframe.srcdoc = html;
    });

    const iframeDoc = iframe.contentDocument;
    if (!iframeDoc) {
      throw new Error('PDF 변환용 문서를 초기화하지 못했습니다.');
    }

    if (iframeDoc.fonts?.ready) {
      await iframeDoc.fonts.ready;
    }
    await new Promise<void>((resolve) =>
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => resolve())
      )
    );

    const capturedGroups: CapturedSheetPages[] = [];
    for (const selector of sheetSelectors) {
      const el = iframeDoc.querySelector<HTMLElement>(selector);
      if (el) {
        capturedGroups.push(await captureSheetElementToA4Slices(el));
      }
    }
    if (capturedGroups.length === 0) {
      capturedGroups.push(await captureSheetElementToA4Slices(iframeDoc.body));
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const allPages = capturedGroups.flatMap((group) =>
      group.slices.map((slice) => ({
        slice,
        group,
      }))
    );
    const totalPages = Math.max(1, allPages.length);

    allPages.forEach(({ slice, group }, idx) => {
      if (idx > 0) {
        pdf.addPage();
      }
      const imgData = slice.canvas.toDataURL('image/png');
      pdf.addImage(
        imgData,
        'PNG',
        group.marginXMm,
        group.marginTopMm,
        group.printableWidthMm,
        slice.renderedHeightMm,
        undefined,
        'FAST'
      );

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9);
      pdf.setTextColor(71, 85, 105);
      pdf.text(
        `${idx + 1} / ${totalPages}`,
        group.pageWidthMm / 2,
        group.pageHeightMm - 6,
        { align: 'center' }
      );
    });

    const blob = pdf.output('blob');
    if (triggerDownload) {
      pdf.save(filename);
    }
    return { filename, pageCount: totalPages, blob };
  } finally {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
}

export async function downloadMomAsPdf(
  memo: MeetingMemo,
  options: { triggerDownload?: boolean } = {}
): Promise<PdfExportResult> {
  return renderHtmlSheetsAsPdf({
    html: generateMomHtmlDocument(memo),
    sheetSelectors: ['#mom-export-sheet'],
    filename: buildExportFilename(memo, 'mom', 'pdf'),
    triggerDownload: options.triggerDownload ?? true,
  });
}

export async function downloadSummaryReportAsPdf(
  memo: MeetingMemo,
  options: { triggerDownload?: boolean } = {}
): Promise<PdfExportResult> {
  return renderHtmlSheetsAsPdf({
    html: generateSummaryReportHtmlDocument(memo),
    sheetSelectors: ['#summary-export-sheet'],
    filename: buildExportFilename(memo, 'summary', 'pdf'),
    triggerDownload: options.triggerDownload ?? true,
  });
}

export async function downloadCombinedPackageAsPdf(
  memo: MeetingMemo,
  options: { triggerDownload?: boolean } = {}
): Promise<PdfExportResult> {
  return renderHtmlSheetsAsPdf({
    html: generateCombinedPackageHtmlDocument(memo),
    sheetSelectors: ['#mom-export-sheet', '#summary-export-sheet'],
    filename: buildExportFilename(memo, 'combined', 'pdf'),
    triggerDownload: options.triggerDownload ?? true,
  });
}

export async function downloadOneClickOutput(
  memo: MeetingMemo,
  kind: ExportDocumentKind,
  format: ExportOutputFormat
): Promise<OneClickOutputResult> {
  if (format === 'pdf') {
    const res =
      kind === 'mom'
        ? await downloadMomAsPdf(memo)
        : kind === 'summary'
          ? await downloadSummaryReportAsPdf(memo)
          : await downloadCombinedPackageAsPdf(memo);
    return {
      kind,
      format,
      filename: res.filename,
      pageCount: res.pageCount,
      message: `${res.filename} (${res.pageCount}페이지) PDF 출력이 완료되었습니다.`,
    };
  }

  if (format === 'print') {
    const html = generateHtmlForKind(memo, kind);
    await printHtmlViaHiddenIframe(html);
    const label =
      kind === 'combined'
        ? '통합(MOM+요약보고서)'
        : kind === 'mom'
          ? '공식 SEASTAR MOM'
          : '경영진 요약 보고서';
    return {
      kind,
      format,
      message: `${label} A4 인쇄 창을 호출했습니다.`,
    };
  }

  if (format === 'doc') {
    const html = generateHtmlForKind(memo, kind);
    const docContent = wrapHtmlForWordDocument(html);
    const filename = buildExportFilename(memo, kind, 'doc');
    triggerBlobDownload(
      new Blob([docContent], { type: 'application/msword;charset=utf-8' }),
      filename
    );
    return {
      kind,
      format,
      filename,
      message: `${filename} Word 문서가 저장되었습니다.`,
    };
  }

  if (format === 'html') {
    const html = generateHtmlForKind(memo, kind);
    const filename = buildExportFilename(memo, kind, 'html');
    triggerBlobDownload(
      new Blob([html], { type: 'text/html;charset=utf-8' }),
      filename
    );
    return {
      kind,
      format,
      filename,
      message: `${filename} HTML 파일이 저장되었습니다.`,
    };
  }

  if (format === 'md') {
    const md = generateMarkdownReport(memo);
    const filename = buildExportFilename(memo, kind, 'md');
    triggerBlobDownload(
      new Blob([`\uFEFF${md}`], { type: 'text/markdown;charset=utf-8' }),
      filename
    );
    return {
      kind,
      format,
      filename,
      message: `${filename} Markdown 파일이 저장되었습니다.`,
    };
  }

  // format === 'csv'
  const csv = generateActionItemsCsv(memo);
  const filename = buildExportFilename(memo, kind, 'csv');
  triggerBlobDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    filename
  );
  return {
    kind,
    format,
    filename,
    message: `${filename} 실행과제 CSV가 저장되었습니다.`,
  };
}
