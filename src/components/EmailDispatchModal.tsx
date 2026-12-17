import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Keyboard,
  Loader2,
  Mail,
  Send,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  DirectoryContact,
  EmailDispatchType,
  MeetingMemo,
} from '../types/meeting';
import {
  type FollowUpEmailDraft,
  collectAllAttendeeEmails,
  generateMomHtmlDocument,
  groupAttendeesByCompany,
  validateEmailDispatchInput,
} from '../utils/momLogic';
import {
  downloadMomAsPdf,
  triggerBlobDownload,
} from '../utils/momPdfExport';

interface EmailDispatchModalProps {
  open: boolean;
  memo: MeetingMemo;
  directory?: DirectoryContact[];
  presetDraft?: FollowUpEmailDraft | null;
  onOpenBusinessCardModal?: () => void;
  onClose: () => void;
  onDispatchSuccess: (payload: {
    to: string;
    cc: string;
    subject: string;
    body: string;
    dispatchType: EmailDispatchType;
    actionItemId?: string;
  }) => Promise<void>;
}

interface EmailCandidate {
  email: string;
  name: string;
  company: string;
  isInternal: boolean;
}

function parseEmailList(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const EmailDispatchModal: React.FC<EmailDispatchModalProps> = ({
  open,
  memo,
  directory = [],
  presetDraft = null,
  onOpenBusinessCardModal,
  onClose,
  onDispatchSuccess,
}) => {
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [dispatchType, setDispatchType] = useState<EmailDispatchType>('초기송부');
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [sentDone, setSentDone] = useState(false);
  const [showCustomEdit, setShowCustomEdit] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfPreparedMessage, setPdfPreparedMessage] = useState<string | null>(null);

  const attendeeEmailSummary = useMemo(
    () => collectAllAttendeeEmails(memo),
    [memo]
  );

  const candidates = useMemo<EmailCandidate[]>(() => {
    const map = new Map<string, EmailCandidate>();
    for (const att of memo.attendees) {
      const email = att.email?.trim();
      if (!email) continue;
      map.set(email.toLowerCase(), {
        email,
        name: att.name,
        company: att.company,
        isInternal: Boolean(att.isInternal),
      });
    }
    for (const extraEmail of memo.extraRecipientEmails || []) {
      const email = extraEmail.trim();
      if (!email || map.has(email.toLowerCase())) continue;
      map.set(email.toLowerCase(), {
        email,
        name: 'MOM 수신인',
        company: '명함등록',
        isInternal: false,
      });
    }
    for (const contact of directory) {
      const email = contact.email?.trim();
      if (!email) continue;
      if (!map.has(email.toLowerCase())) {
        map.set(email.toLowerCase(), {
          email,
          name: contact.name,
          company: contact.company,
          isInternal: Boolean(contact.isInternal),
        });
      }
    }
    return Array.from(map.values());
  }, [memo.attendees, memo.extraRecipientEmails, directory]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSentDone(false);
    setShowCustomEdit(false);

    if (presetDraft) {
      setTo(presetDraft.to);
      setCc(presetDraft.cc);
      setSubject(presetDraft.subject);
      setBody(presetDraft.body);
      setDispatchType(presetDraft.dispatchType);
      return;
    }

    const { toList, ccList } = collectAllAttendeeEmails(memo);

    const groups = groupAttendeesByCompany(memo.attendees)
      .map((g) => `- ${g.company}: ${g.membersLine}`)
      .join('\n');

    const discussionSummary = memo.discussions
      .slice(0, 6)
      .map((d) => `${d.order}. ${d.text}${d.status !== 'NONE' ? ` [${d.status}]` : ''}`)
      .join('\n');

    setPdfPreparedMessage(null);
    setDispatchType('초기송부');
    setTo(toList.join(', '));
    setCc(ccList.join(', '));
    setSubject(`[SGW 회의록 / MOM] ${memo.topic || memo.docNumber} (${memo.createdDate})`);
    setBody(
      `수신 제위,\n\n금일 진행된 회의의 공식 회의록(MINUTES of MEETING) PDF 양식을 SGW 그룹웨어에서 송부드립니다.\n\n[회의 개요]\n- 안건: ${memo.topic || '-'}\n- 일시: ${memo.meetingDateTime}\n- 장소: ${memo.location || '-'}\n- 문서번호: ${memo.docNumber}\n\n[참석자]\n${groups || '- 참석자 미등록'}\n\n[핵심 요약]\n${memo.executiveSummary || '-'}\n\n[주요 협의사항]\n${discussionSummary || '-'}\n\n감사합니다.\n${memo.author || '작성자'} (${memo.department || '-'}) 드림`
    );
  }, [open, memo, presetDraft]);

  if (!open) return null;

  const selectedToSet = new Set(parseEmailList(to).map((s) => s.toLowerCase()));
  const selectedCcSet = new Set(parseEmailList(cc).map((s) => s.toLowerCase()));

  const toggleAddress = (
    target: 'to' | 'cc',
    email: string
  ) => {
    const current = parseEmailList(target === 'to' ? to : cc);
    const exists = current.some((e) => e.toLowerCase() === email.toLowerCase());
    const next = exists
      ? current.filter((e) => e.toLowerCase() !== email.toLowerCase())
      : [...current, email];
    if (target === 'to') {
      setTo(next.join(', '));
    } else {
      setCc(next.join(', '));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateEmailDispatchInput({ to, cc, subject, body });
    if (!check.valid) {
      setError(check.errors.join(' '));
      return;
    }

    setError(null);
    setIsSending(true);
    try {
      await onDispatchSuccess({
        to,
        cc,
        subject,
        body,
        dispatchType,
        actionItemId: presetDraft?.actionItemId,
      });
      setSentDone(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '이메일 발송 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleDownloadAttachmentHtml = () => {
    const html = generateMomHtmlDocument(memo);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(blob, `${memo.docNumber || 'MOM'}_첨부양식.html`);
  };

  const handleSelectAllAttendees = () => {
    const allValid = attendeeEmailSummary.allEmails;
    if (allValid.length > 0) {
      setTo(allValid.join(', '));
    }
  };

  const handleExportPdfAttachment = async () => {
    setError(null);
    setPdfPreparedMessage(null);
    setIsExportingPdf(true);
    try {
      const result = await downloadMomAsPdf(memo);
      setPdfPreparedMessage(
        `${result.filename} (${result.pageCount}페이지) 공식 MOM PDF가 저장되었습니다. 메일에 첨부해 발송하세요.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'PDF 생성 중 오류가 발생했습니다.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const mailtoHref = `mailto:${encodeURIComponent(to)}?cc=${encodeURIComponent(
    cc
  )}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="email-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3"
    >
      <div className="w-full max-w-[410px] max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-blue-50 border border-blue-100 text-blue-700 flex items-center justify-center shrink-0">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="email-modal-title"
                className="text-base font-semibold text-slate-900"
              >
                상대방 회의록(MOM) 바로 이메일 송부
              </h2>
              <p className="text-xs text-slate-500">
                문서번호 {memo.docNumber} · 공식 MOM 양식 첨부 준비됨
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="이메일 송부 창 닫기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-5 space-y-4 overflow-y-auto flex-1"
        >
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              {error}
            </div>
          )}

          {sentDone && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                상대방({to})에게 SGW 그룹웨어 메일 송부 기록이 완료되었습니다.
              </span>
            </div>
          )}

          {pdfPreparedMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-blue-800"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-700" />
              <span>{pdfPreparedMessage}</span>
            </div>
          )}

          {attendeeEmailSummary.missingEmailAttendees.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-[11px] text-amber-800">
              이메일 미등록 참석자:{' '}
              <span className="font-semibold">
                {attendeeEmailSummary.missingEmailAttendees
                  .map((a) => `${a.company} ${a.name}`)
                  .join(', ')}
              </span>{' '}
              (화자·소속 매핑 또는 명함 OCR에서 이메일을 등록하면 자동 수신 지정됩니다)
            </div>
          )}

          {/* 1-Tap Recipient Selector */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                수신자·참조 원터치 선택 (키인 불필요)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {onOpenBusinessCardModal && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBusinessCardModal();
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <UserPlus className="h-3.5 w-3.5 text-blue-700" />
                    명함 바로 등록
                  </button>
                )}
                {attendeeEmailSummary.allEmails.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSelectAllAttendees}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" />
                    참석자 전원 선택 ({attendeeEmailSummary.allEmails.length}명)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowCustomEdit((prev) => !prev)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    showCustomEdit
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  {showCustomEdit ? '직접 수정 닫기' : '직접 수정'}
                </button>
              </div>
            </div>

            {candidates.length > 0 && (
              <div className="space-y-2">
                <div>
                  <div className="text-[11px] font-medium text-slate-600 mb-1.5">
                    받는 사람 (TO) 선택
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {candidates.map((c) => {
                      const active = selectedToSet.has(c.email.toLowerCase());
                      return (
                        <button
                          key={`to-${c.email}`}
                          type="button"
                          onClick={() => toggleAddress('to', c.email)}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-blue-700 bg-blue-700 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {active && <Check className="h-3.5 w-3.5" />}
                          <span>
                            {c.company} {c.name}
                          </span>
                          <span
                            className={`text-[10px] font-mono ${
                              active ? 'text-blue-100' : 'text-slate-400'
                            }`}
                          >
                            {c.email}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-slate-600 mb-1.5">
                    참조 (CC) 선택
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {candidates.map((c) => {
                      const active = selectedCcSet.has(c.email.toLowerCase());
                      return (
                        <button
                          key={`cc-${c.email}`}
                          type="button"
                          onClick={() => toggleAddress('cc', c.email)}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {active && <Check className="h-3.5 w-3.5" />}
                          <span>
                            {c.company} {c.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 pt-1 text-xs">
              <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                <div className="text-[11px] font-medium text-slate-500">받는 사람</div>
                <div className="font-mono text-slate-800 truncate mt-0.5">
                  {to || '미선택'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                <div className="text-[11px] font-medium text-slate-500">참조 (CC)</div>
                <div className="font-mono text-slate-800 truncate mt-0.5">
                  {cc || '없음'}
                </div>
              </div>
            </div>
          </div>

          {showCustomEdit ? (
            <>
              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label
                    htmlFor="email-to"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    받는 사람 (상대방 이메일)
                  </label>
                  <input
                    id="email-to"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder="recipient@company.com"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="email-cc"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    참조 (CC)
                  </label>
                  <input
                    id="email-cc"
                    value={cc}
                    onChange={(e) => setCc(e.target.value)}
                    placeholder="cc@company.com"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="email-subject"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  메일 제목
                </label>
                <input
                  id="email-subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="email-body"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  본문 내용
                </label>
                <textarea
                  id="email-body"
                  rows={7}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-700 focus:outline-none"
                />
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="text-xs font-semibold text-slate-900">
                {subject}
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700 max-h-48 overflow-y-auto">
                {body}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportPdfAttachment}
                disabled={isExportingPdf}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
              >
                {isExportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                공식 MOM PDF 저장
              </button>
              <button
                type="button"
                onClick={handleDownloadAttachmentHtml}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                HTML
              </button>
              <a
                href={mailtoHref}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                메일 앱 연동
              </a>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                닫기
              </button>
              <button
                type="submit"
                disabled={isSending}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                {isSending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    발송 중...
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    상대방 이메일 즉시 송부
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

