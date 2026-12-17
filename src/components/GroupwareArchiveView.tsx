import React, { useMemo, useState } from 'react';
import {
  Building2,
  CreditCard,
  Download,
  FileText,
  Loader2,
  Mail,
  Plus,
  Printer,
  Search,
  Smartphone,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type {
  DirectoryContact,
  EmailDispatchRecord,
  MeetingMemo,
} from '../types/meeting';
import { groupAttendeesByCompany } from '../utils/momLogic';
import { downloadOneClickOutput } from '../utils/momPdfExport';
import { saveCardsToSmartphoneContacts } from '../utils/vCardLogic';

interface GroupwareArchiveViewProps {
  meetings: MeetingMemo[];
  directory: DirectoryContact[];
  emailLogs: EmailDispatchRecord[];
  activeMeetingId: string;
  onSelectMeeting: (meeting: MeetingMemo, targetTab?: 'studio' | 'speakers' | 'mom') => void;
  onDeleteMeeting: (meetingId: string) => Promise<void>;
  onAddDirectoryContact: (contact: {
    name: string;
    title: string;
    company: string;
    email: string;
    isInternal: boolean;
  }) => Promise<void>;
  onDeleteDirectoryContact: (id: string) => Promise<void>;
  onStartNewMeeting: () => void;
  onOpenBusinessCardModal?: () => void;
  onAddContactToCurrentMemo?: (contact: DirectoryContact) => void;
}

export const GroupwareArchiveView: React.FC<GroupwareArchiveViewProps> = ({
  meetings,
  directory,
  emailLogs,
  activeMeetingId,
  onSelectMeeting,
  onDeleteMeeting,
  onAddDirectoryContact,
  onDeleteDirectoryContact,
  onStartNewMeeting,
  onOpenBusinessCardModal,
  onAddContactToCurrentMemo,
}) => {
  const [subTab, setSubTab] = useState<'memos' | 'directory' | 'emails'>('memos');
  const [searchQuery, setSearchQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'OPEN_ONLY' | 'SGW 등록완료' | '이메일 송부완료'
  >('ALL');

  const [dirCompany, setDirCompany] = useState('');
  const [dirName, setDirName] = useState('');
  const [dirTitle, setDirTitle] = useState('');
  const [dirEmail, setDirEmail] = useState('');
  const [dirIsInternal, setDirIsInternal] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const [vcardNotice, setVcardNotice] = useState<string | null>(null);
  const [busyExportKey, setBusyExportKey] = useState<string | null>(null);
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const handleQuickArchiveOutput = async (
    meeting: MeetingMemo,
    format: 'pdf' | 'print'
  ) => {
    const key = `${meeting.id}-${format}`;
    setBusyExportKey(key);
    setArchiveError(null);
    setArchiveNotice(null);
    try {
      const res = await downloadOneClickOutput(meeting, 'combined', format);
      setArchiveNotice(res.message);
      window.setTimeout(() => setArchiveNotice(null), 4000);
    } catch (err) {
      setArchiveError(
        err instanceof Error
          ? err.message
          : '회의록 출력 중 오류가 발생했습니다.'
      );
    } finally {
      setBusyExportKey(null);
    }
  };

  const knownDirectoryCompanies = useMemo(
    () =>
      Array.from(
        new Set(directory.map((c) => c.company.trim()).filter(Boolean))
      ),
    [directory]
  );

  const knownProjects = useMemo(
    () =>
      Array.from(
        new Set(
          meetings
            .map((m) => (m.projectName || '').trim())
            .filter(Boolean)
        )
      ),
    [meetings]
  );

  const filteredMeetings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return meetings.filter((m) => {
      if (projectFilter !== 'ALL' && (m.projectName || '').trim() !== projectFilter) {
        return false;
      }
      const openCount = m.discussions.filter((d) => d.status === 'OPEN').length;
      if (statusFilter === 'OPEN_ONLY' && openCount === 0) return false;
      if (
        (statusFilter === 'SGW 등록완료' ||
          statusFilter === '이메일 송부완료') &&
        m.groupwareStatus !== statusFilter
      ) {
        return false;
      }

      if (!q) return true;
      const companies = m.attendees.map((a) => a.company).join(' ');
      const names = m.attendees.map((a) => a.name).join(' ');
      return (
        m.topic.toLowerCase().includes(q) ||
        m.docNumber.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        (m.projectName || '').toLowerCase().includes(q) ||
        companies.toLowerCase().includes(q) ||
        names.toLowerCase().includes(q)
      );
    });
  }, [meetings, searchQuery, statusFilter, projectFilter]);

  const handleDirectorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirName.trim() || !dirCompany.trim()) {
      setDirError('소속 회사명과 이름을 입력해 주세요.');
      return;
    }
    setDirError(null);
    await onAddDirectoryContact({
      company: dirCompany.trim(),
      name: dirName.trim(),
      title: dirTitle.trim(),
      email: dirEmail.trim(),
      isInternal: dirIsInternal,
    });
    setDirCompany('');
    setDirName('');
    setDirTitle('');
    setDirEmail('');
    setDirIsInternal(false);
  };

  const handleExportVCardContacts = async (contacts: DirectoryContact[]) => {
    setDirError(null);
    setVcardNotice(null);
    try {
      const result = await saveCardsToSmartphoneContacts(
        contacts.map((c) => ({
          name: c.name,
          company: c.company,
          title: c.title,
          department: c.department,
          phone: c.phone,
          email: c.email,
        }))
      );
      setVcardNotice(
        result.method === 'web-share'
          ? `스마트폰 연락처 공유창을 열었습니다 (${result.savedCount}명).`
          : `핸드폰 연락처 파일(${result.filename}, ${result.savedCount}명)을 내려받았습니다.`
      );
      window.setTimeout(() => setVcardNotice(null), 4000);
    } catch (err) {
      setDirError(
        err instanceof Error
          ? err.message
          : '스마트폰 연락처(.vcf) 내보내기 중 오류가 발생했습니다.'
      );
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation tabs */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setSubTab('memos')}
            className={`h-8 rounded-lg px-2 text-[11px] font-medium transition-colors truncate ${
              subTab === 'memos'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            SGW 등록함 ({meetings.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('directory')}
            className={`h-8 rounded-lg px-2 text-[11px] font-medium transition-colors truncate ${
              subTab === 'directory'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            bmail 주소록 ({directory.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('emails')}
            className={`h-8 rounded-lg px-2 text-[11px] font-medium transition-colors truncate ${
              subTab === 'emails'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            메일 이력 ({emailLogs.length})
          </button>
        </div>

        <button
          type="button"
          onClick={onStartNewMeeting}
          className="w-full inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          새 회의록 작성
        </button>
      </div>

      {/* Tab 1: SGW Registered Memos */}
      {subTab === 'memos' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3.5">
          <div className="space-y-2.5">
            <div className="relative w-full">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="등록된 회의록 검색"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="안건, 문서번호, 회사명, 참석자 검색..."
                className="w-full h-9 rounded-xl border border-slate-300 pl-9 pr-3 text-xs focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {knownProjects.length > 0 && (
                <select
                  aria-label="프로젝트 필터"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                  className="h-8 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 focus:border-blue-700 focus:outline-none"
                >
                  <option value="ALL">전체 프로젝트</option>
                  {knownProjects.map((proj) => (
                    <option key={proj} value={proj}>
                      {proj}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 w-full">
                {(
                  [
                    { id: 'ALL', label: '전체' },
                    { id: 'OPEN_ONLY', label: 'OPEN 포함' },
                    { id: 'SGW 등록완료', label: '등록완료' },
                    { id: '이메일 송부완료', label: '송부완료' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`flex-1 h-7 rounded-lg px-2 text-[11px] font-medium whitespace-nowrap ${
                      statusFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {archiveNotice && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
            >
              {archiveNotice}
            </div>
          )}

          {archiveError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            >
              {archiveError}
            </div>
          )}

          {filteredMeetings.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-lg p-10 text-center space-y-2">
              <FileText className="h-8 w-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">
                조건에 맞는 등록된 회의록이 없습니다.
              </p>
              <p className="text-xs text-slate-500">
                검색어를 지우거나 새 회의록을 작성해 SGW 그룹웨어에 등록해 보세요.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table
                data-testid="sgw-archive-table"
                className="w-full text-xs text-left border-collapse"
              >
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">문서번호</th>
                    <th className="px-3.5 py-2.5 font-semibold">회의 안건 (Topic)</th>
                    <th className="px-3.5 py-2.5 font-semibold">참석 회사</th>
                    <th className="px-3.5 py-2.5 font-semibold">작성자 · 일자</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">OPEN</th>
                    <th className="px-3.5 py-2.5 font-semibold">상태</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">작업</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMeetings.map((m) => {
                    const groups = groupAttendeesByCompany(m.attendees);
                    const openCount = m.discussions.filter(
                      (d) => d.status === 'OPEN'
                    ).length;
                    const isCurrent = m.id === activeMeetingId;

                    return (
                      <tr
                        key={m.id}
                        className={
                          isCurrent ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                          {m.docNumber}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() => onSelectMeeting(m, 'studio')}
                            className="font-semibold text-slate-900 hover:text-blue-700 text-left"
                          >
                            {m.topic}
                          </button>
                          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                            {m.projectName && (
                              <span className="font-semibold text-blue-700">
                                [{m.projectName}]
                              </span>
                            )}
                            <span>
                              {m.category} · {m.location || '-'}
                            </span>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700">
                          {groups.map((g) => g.company).join(' · ') || '-'}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 tabular-nums whitespace-nowrap">
                          {m.author} · {m.createdDate}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold text-amber-700">
                          {openCount}건
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              m.groupwareStatus === '이메일 송부완료'
                                ? 'text-emerald-700'
                                : m.groupwareStatus === 'SGW 등록완료'
                                  ? 'text-blue-700'
                                  : 'text-slate-600'
                            }`}
                          >
                            {m.groupwareStatus}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuickArchiveOutput(m, 'pdf')
                              }
                              disabled={busyExportKey !== null}
                              title="통합(MOM+요약) 원클릭 PDF 저장"
                              aria-label={`${m.topic} 통합 PDF 저장`}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                            >
                              {busyExportKey === `${m.id}-pdf` ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              PDF
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuickArchiveOutput(m, 'print')
                              }
                              disabled={busyExportKey !== null}
                              title="통합(MOM+요약) A4 인쇄"
                              aria-label={`${m.topic} A4 인쇄`}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <Printer className="h-3 w-3" />
                              인쇄
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectMeeting(m, 'mom')}
                              className="text-xs font-medium text-blue-700 hover:underline px-1"
                            >
                              양식
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteMeeting(m.id)}
                              aria-label={`${m.topic} 삭제`}
                              className="rounded p-1 text-slate-400 hover:text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 2: SGW Company & Attendee Directory + Smartphone vCard Export */}
      {subTab === 'directory' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3.5">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <Building2 className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900">
                SGW · bmail 참석자 주소록
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {onOpenBusinessCardModal && (
                <button
                  type="button"
                  onClick={onOpenBusinessCardModal}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                >
                  <CreditCard className="h-4 w-4 text-blue-700" />
                  명함 사진 OCR · 폰·bmail 바로 등록
                </button>
              )}
              {directory.length > 0 && (
                <button
                  type="button"
                  data-testid="export-all-directory-vcf-btn"
                  onClick={() => handleExportVCardContacts(directory)}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Smartphone className="h-4 w-4 text-blue-700" />
                  전체 폰 연락처(.vcf) 내보내기 ({directory.length}명)
                </button>
              )}
            </div>
          </div>

          {dirError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {dirError}
            </div>
          )}

          {vcardNotice && (
            <div
              role="status"
              data-testid="directory-vcard-notice"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
            >
              {vcardNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {knownDirectoryCompanies.length > 0 && (
              <>
                <span className="text-[11px] font-medium text-slate-500 mr-1">
                  회사:
                </span>
                {knownDirectoryCompanies.map((comp) => (
                  <button
                    key={comp}
                    type="button"
                    onClick={() => setDirCompany(comp)}
                    className={`h-7 rounded-lg border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      dirCompany === comp
                        ? 'border-blue-700 bg-blue-700 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {comp}
                  </button>
                ))}
              </>
            )}
            <span className="text-[11px] font-medium text-slate-500 mr-1">
              직급:
            </span>
            {['대표', '임원', '부장', '팀장', '매니저', '담당'].map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => setDirTitle(role)}
                className={`h-7 rounded-lg border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  dirTitle === role
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {role}
              </button>
            ))}
            <label className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={dirIsInternal}
                onChange={(e) => setDirIsInternal(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-700"
              />
              사내 임직원
            </label>
          </div>

          <form
            onSubmit={handleDirectorySubmit}
            className="grid grid-cols-2 gap-2"
          >
            <input
              aria-label="주소록 회사명"
              value={dirCompany}
              onChange={(e) => setDirCompany(e.target.value)}
              placeholder="소속 회사명"
              className="h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
            />
            <input
              aria-label="주소록 이름"
              value={dirName}
              onChange={(e) => setDirName(e.target.value)}
              placeholder="이름"
              className="h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
            />
            <input
              aria-label="주소록 직급"
              value={dirTitle}
              onChange={(e) => setDirTitle(e.target.value)}
              placeholder="직급"
              className="h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
            />
            <input
              aria-label="주소록 이메일"
              value={dirEmail}
              onChange={(e) => setDirEmail(e.target.value)}
              placeholder="이메일 주소"
              className="h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
            />
            <button
              type="submit"
              className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              bmail 주소록 등록
            </button>
          </form>

          {/* Mobile-Native Contact Cards */}
          {directory.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
              등록된 연락처가 없습니다. 명함 사진 OCR 또는 위 폼으로 등록하세요.
            </div>
          ) : (
            <div className="space-y-2.5">
              {directory.map((c) => (
                <div
                  key={c.id}
                  data-testid={`directory-card-${c.id}`}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-950">
                          {c.name} {c.title}
                        </span>
                        <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                          {c.isInternal ? '사내' : '협력사'}
                        </span>
                      </div>
                      <div className="text-[11px] font-semibold text-blue-700 mt-0.5">
                        {c.company}
                        {c.department ? ` · ${c.department}` : ''}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 mt-0.5 break-all">
                        {c.email || '이메일 미등록'}
                        {c.phone ? ` · ${c.phone}` : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteDirectoryContact(c.id)}
                      aria-label={`${c.name} 주소록 삭제`}
                      className="rounded-lg p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/80">
                    <button
                      type="button"
                      data-testid={`directory-save-vcf-${c.id}`}
                      onClick={() => handleExportVCardContacts([c])}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-50"
                    >
                      <Smartphone className="h-3 w-3" />
                      폰 저장 (.vcf)
                    </button>
                    {onAddContactToCurrentMemo && (
                      <button
                        type="button"
                        onClick={() => onAddContactToCurrentMemo(c)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                      >
                        <UserPlus className="h-3 w-3 text-blue-700" />
                        MOM 참석자 추가
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Email Dispatch History */}
      {subTab === 'emails' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3.5">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              상대방 이메일 송부 이력
            </h2>
          </div>

          {emailLogs.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-lg p-8 text-center text-xs text-slate-500">
              아직 송부된 회의록 이메일이 없습니다.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {emailLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-3.5 flex flex-col gap-1.5 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="font-semibold text-slate-900">
                      {log.subject}
                    </div>
                    <div className="text-slate-600 break-all">
                      수신: {log.to.join(', ')}
                      {log.cc.length > 0 ? ` · 참조: ${log.cc.join(', ')}` : ''}
                    </div>
                    <p className="text-slate-500 truncate">{log.bodyPreview}</p>
                  </div>
                  <div className="flex items-center justify-between text-[11px] tabular-nums pt-1">
                    <span className="font-semibold text-emerald-700">
                      {log.dispatchType ? `${log.dispatchType} · ` : ''}
                      {log.status}
                    </span>
                    <span className="text-slate-400">
                      {new Date(log.sentAt).toLocaleString('ko-KR')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
