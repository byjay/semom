import React, { useState } from 'react';
import {
  Building2,
  Check,
  Keyboard,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  Attendee,
  DirectoryContact,
  MeetingMemo,
  SpeakerCluster,
} from '../types/meeting';
import {
  applySpeakerMappingsToTranscript,
  autoMatchSpeakersWithDirectory,
  syncAttendeesFromSpeakers,
} from '../utils/momLogic';

const TITLE_QUICK_CHOICES = ['대표', '임원', '부장', '팀장', '매니저', '담당'];

interface SpeakerAttendeeEditorProps {
  memo: MeetingMemo;
  directory: DirectoryContact[];
  onUpdateMemo: (updater: (prev: MeetingMemo) => MeetingMemo) => void;
  onSaveToDirectory: (contact: {
    name: string;
    title: string;
    company: string;
    email: string;
    isInternal: boolean;
  }) => Promise<void>;
}

export const SpeakerAttendeeEditor: React.FC<SpeakerAttendeeEditorProps> = ({
  memo,
  directory,
  onUpdateMemo,
  onSaveToDirectory,
}) => {
  const [showCustomSpeakerInputs, setShowCustomSpeakerInputs] = useState(false);
  const [showManualAddForm, setShowManualAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newIsInternal, setNewIsInternal] = useState(false);
  const [savedSpeakerId, setSavedSpeakerId] = useState<string | null>(null);
  const [matchedNotice, setMatchedNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const dynamicCompanies = Array.from(
    new Set(
      [
        memo.organizationName || '',
        ...directory.map((d) => d.company),
        ...memo.attendees.map((a) => a.company),
      ]
        .map((c) => c.trim())
        .filter(Boolean)
    )
  );

  const assignDirectoryContactToSpeaker = (
    speakerId: string,
    contact: DirectoryContact
  ) => {
    onUpdateMemo((prev) => {
      const nextSpeakers = prev.speakers.map((s) =>
        s.speakerId === speakerId
          ? {
              ...s,
              assignedName: contact.name,
              assignedTitle: contact.title,
              assignedCompany: contact.company,
              email: contact.email,
            }
          : s
      );
      return {
        ...prev,
        speakers: nextSpeakers,
        transcript: applySpeakerMappingsToTranscript(
          prev.transcript,
          nextSpeakers
        ),
        attendees: syncAttendeesFromSpeakers(
          prev.attendees,
          nextSpeakers,
          prev.organizationName
        ),
      };
    });
  };

  const updateSpeakerField = (
    speakerId: string,
    field: keyof SpeakerCluster,
    value: string
  ) => {
    onUpdateMemo((prev) => {
      const nextSpeakers = prev.speakers.map((s) =>
        s.speakerId === speakerId ? { ...s, [field]: value } : s
      );
      return {
        ...prev,
        speakers: nextSpeakers,
        transcript: applySpeakerMappingsToTranscript(
          prev.transcript,
          nextSpeakers
        ),
      };
    });
  };

  const applySpeakersToAttendees = () => {
    onUpdateMemo((prev) => ({
      ...prev,
      transcript: applySpeakerMappingsToTranscript(
        prev.transcript,
        prev.speakers
      ),
      attendees: syncAttendeesFromSpeakers(
        prev.attendees,
        prev.speakers,
        prev.organizationName
      ),
    }));
  };

  const handleAutoMatchDirectory = () => {
    if (memo.speakers.length === 0 || directory.length === 0) return;
    const matched = autoMatchSpeakersWithDirectory(memo.speakers, directory);
    onUpdateMemo((prev) => ({
      ...prev,
      speakers: matched,
      transcript: applySpeakerMappingsToTranscript(prev.transcript, matched),
      attendees: syncAttendeesFromSpeakers(
        prev.attendees,
        matched,
        prev.organizationName
      ),
    }));
    setMatchedNotice('bmail 주소록과 감지된 화자를 자동 매칭했습니다.');
    window.setTimeout(() => setMatchedNotice(null), 2600);
  };

  const handleRegisterSpeakerContact = async (spk: SpeakerCluster) => {
    if (!spk.assignedName.trim() || !spk.assignedCompany.trim()) {
      setFormError('주소록 등록을 위해 화자의 이름과 소속 회사를 선택해 주세요.');
      return;
    }
    setFormError(null);
    const memoOrg = (memo.organizationName || '').trim().toLowerCase();
    const isInternal = Boolean(
      memoOrg && spk.assignedCompany.trim().toLowerCase() === memoOrg
    );
    await onSaveToDirectory({
      name: spk.assignedName.trim(),
      title: spk.assignedTitle.trim(),
      company: spk.assignedCompany.trim(),
      email: (spk.email || '').trim(),
      isInternal,
    });
    applySpeakersToAttendees();
    setSavedSpeakerId(spk.speakerId);
    window.setTimeout(() => setSavedSpeakerId(null), 2200);
  };

  const handleAddAttendee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newCompany.trim()) {
      setFormError('참석자 이름과 소속 회사명은 필수 입력 항목입니다.');
      return;
    }
    setFormError(null);

    const added: Attendee = {
      id: `att-${Date.now()}`,
      name: newName.trim(),
      title: newTitle.trim(),
      company: newCompany.trim(),
      email: newEmail.trim(),
      isInternal: newIsInternal,
    };

    onUpdateMemo((prev) => ({
      ...prev,
      attendees: [...prev.attendees, added],
      targetEmailDefault:
        !prev.targetEmailDefault && !added.isInternal && added.email
          ? added.email
          : prev.targetEmailDefault,
    }));

    setNewName('');
    setNewEmail('');
    setNewTitle('');
    setNewCompany('');
    setNewIsInternal(false);
    setShowManualAddForm(false);
  };

  const handleToggleDirectoryAttendee = (contact: DirectoryContact) => {
    const exists = memo.attendees.some(
      (a) => a.name === contact.name && a.company === contact.company
    );
    if (exists) {
      onUpdateMemo((prev) => ({
        ...prev,
        attendees: prev.attendees.filter(
          (a) => !(a.name === contact.name && a.company === contact.company)
        ),
      }));
      return;
    }
    onUpdateMemo((prev) => ({
      ...prev,
      attendees: [
        ...prev.attendees,
        {
          id: `att-${contact.id}-${Date.now()}`,
          name: contact.name,
          title: contact.title,
          company: contact.company,
          email: contact.email,
          isInternal: contact.isInternal,
        },
      ],
    }));
  };

  const cycleAttendeeCompany = (attendee: Attendee) => {
    if (dynamicCompanies.length >= 2) {
      const idx = dynamicCompanies.indexOf(attendee.company);
      const nextCompany =
        dynamicCompanies[(idx + 1) % dynamicCompanies.length];
      const memoOrg = (memo.organizationName || '').trim().toLowerCase();
      onUpdateMemo((prev) => ({
        ...prev,
        attendees: prev.attendees.map((a) =>
          a.id === attendee.id
            ? {
                ...a,
                company: nextCompany,
                isInternal: Boolean(
                  memoOrg && nextCompany.toLowerCase() === memoOrg
                ),
              }
            : a
        ),
      }));
      return;
    }

    onUpdateMemo((prev) => ({
      ...prev,
      attendees: prev.attendees.map((a) =>
        a.id === attendee.id ? { ...a, isInternal: !a.isInternal } : a
      ),
    }));
  };

  const removeAttendee = (attendeeId: string) => {
    onUpdateMemo((prev) => ({
      ...prev,
      attendees: prev.attendees.filter((a) => a.id !== attendeeId),
    }));
  };

  return (
    <div className="space-y-6">
      {formError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700"
        >
          {formError}
        </div>
      )}

      {/* Section 1: 1-Tap Voice Speaker Assignment */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700 shrink-0">
              <UserCheck className="h-5 w-5" strokeWidth={1.9} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                음성 화자 분리 · 원터치 소속 매핑
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {memo.acousticAnalysis && memo.acousticAnalysis.estimatedSpeakerCount > 0
                  ? `음성 주파수 분석 감지 화자 ${memo.acousticAnalysis.estimatedSpeakerCount}명 (${memo.acousticAnalysis.overallPitchMinHz}~${memo.acousticAnalysis.overallPitchMaxHz}Hz) · 주소록 인물에 탭 한 번으로 연결하세요`
                  : '감지된 목소리를 주소록 인물에 탭 한 번으로 연결하거나 직접 수정해 등록하세요'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {memo.speakers.length > 0 && directory.length > 0 && (
              <button
                type="button"
                onClick={handleAutoMatchDirectory}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                <UserCheck className="h-3.5 w-3.5" />
                {matchedNotice ? '자동 매칭 완료' : 'bmail 주소록 자동 매칭'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCustomSpeakerInputs((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium whitespace-nowrap ${
                showCustomSpeakerInputs
                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Keyboard className="h-3.5 w-3.5" />
              직접 키인 편집
            </button>
            <button
              type="button"
              onClick={applySpeakersToAttendees}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              참석자 명단 반영
            </button>
          </div>
        </div>

        {matchedNotice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {matchedNotice}
          </div>
        )}

        <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
          {memo.speakers.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              분리된 화자가 없습니다. 음성·텍스트 AI 변환 탭에서 분석을 먼저 실행해 주세요.
            </div>
          ) : (
            memo.speakers.map((spk) => (
              <div key={spk.speakerId} className="p-4 space-y-3 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        {spk.detectedLabel}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-semibold text-blue-700">
                        {spk.assignedCompany} · {spk.assignedName}{' '}
                        {spk.assignedTitle}
                      </span>
                      <span className="text-slate-400 tabular-nums">
                        (발화 {spk.utteranceCount}회)
                      </span>
                    </div>
                    {typeof spk.medianPitchHz === 'number' && spk.medianPitchHz > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-600 tabular-nums">
                        <span className="font-semibold text-blue-800">
                          F0 {spk.medianPitchHz}Hz
                          {spk.pitchRangeLabel ? ` (${spk.pitchRangeLabel})` : ''}
                        </span>
                        {spk.vocalRegister && <span>· {spk.vocalRegister}</span>}
                        {typeof spk.spectralCentroidHz === 'number' && (
                          <span>· 스펙트럼 중심 {spk.spectralCentroidHz}Hz</span>
                        )}
                        {typeof spk.speakingSharePercent === 'number' && (
                          <span>· 비중 {spk.speakingSharePercent}%</span>
                        )}
                      </div>
                    )}
                    <p className="text-xs text-slate-500 mt-1 truncate max-w-2xl">
                      “{spk.sampleQuote}”
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRegisterSpeakerContact(spk)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    {savedSpeakerId === spk.speakerId ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        주소록 저장됨
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-3.5 w-3.5 text-blue-700" />
                        SGW 주소록 등록
                      </>
                    )}
                  </button>
                </div>

                {/* 1-Tap Directory Assignment Row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500 mr-1">
                    원터치 화자 지정:
                  </span>
                  {directory.map((contact) => {
                    const isMatched =
                      spk.assignedName === contact.name &&
                      spk.assignedCompany === contact.company;
                    return (
                      <button
                        key={contact.id}
                        type="button"
                        onClick={() =>
                          assignDirectoryContactToSpeaker(spk.speakerId, contact)
                        }
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                          isMatched
                            ? 'bg-blue-700 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {isMatched && <Check className="h-3 w-3" />}
                        {contact.company} · {contact.name} {contact.title}
                      </button>
                    );
                  })}
                </div>

                {/* Optional Direct Key-In Fields */}
                {showCustomSpeakerInputs && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <input
                      aria-label={`${spk.speakerId} 이름`}
                      value={spk.assignedName}
                      onChange={(e) =>
                        updateSpeakerField(
                          spk.speakerId,
                          'assignedName',
                          e.target.value
                        )
                      }
                      placeholder="이름"
                      className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-blue-700 focus:outline-none"
                    />
                    <input
                      aria-label={`${spk.speakerId} 직급`}
                      value={spk.assignedTitle}
                      onChange={(e) =>
                        updateSpeakerField(
                          spk.speakerId,
                          'assignedTitle',
                          e.target.value
                        )
                      }
                      placeholder="직급"
                      className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-blue-700 focus:outline-none"
                    />
                    <input
                      aria-label={`${spk.speakerId} 소속 회사`}
                      value={spk.assignedCompany}
                      onChange={(e) =>
                        updateSpeakerField(
                          spk.speakerId,
                          'assignedCompany',
                          e.target.value
                        )
                      }
                      placeholder="소속 회사"
                      className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold focus:border-blue-700 focus:outline-none"
                    />
                    <input
                      aria-label={`${spk.speakerId} 이메일`}
                      value={spk.email || ''}
                      onChange={(e) =>
                        updateSpeakerField(spk.speakerId, 'email', e.target.value)
                      }
                      placeholder="이메일"
                      className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-blue-700 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Section 2: Tap-Based Attendee & Company Registry + Transcript */}
      <div className="grid grid-cols-1 gap-4 items-start">
        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700 shrink-0">
                <Building2 className="h-4 w-4" strokeWidth={1.9} />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  참석자 · 소속회사 구분
                </h2>
                <p className="text-[11px] text-slate-500">
                  주소록 탭 선택으로 참석자를 추가·해제하고 회사명을 클릭해 전환하세요
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowManualAddForm((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              직접 입력 추가
            </button>
          </div>

          {/* 1-Tap Directory Toggle Grid */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div className="text-[11px] font-semibold text-slate-600">
              SGW 주소록 원터치 참석 체크 (클릭 시 참석자 추가/제외)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {directory.map((contact) => {
                const included = memo.attendees.some(
                  (a) => a.name === contact.name && a.company === contact.company
                );
                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => handleToggleDirectoryAttendee(contact)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      included
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {included ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Plus className="h-3.5 w-3.5 text-slate-400" />
                    )}
                    {contact.company} · {contact.name} {contact.title}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="w-[22%] px-3 py-2.5 font-semibold">소속 회사</th>
                  <th className="w-[16%] px-3 py-2.5 font-semibold">이름</th>
                  <th className="w-[14%] px-3 py-2.5 font-semibold">직급</th>
                  <th className="min-w-[175px] px-3 py-2.5 font-semibold">이메일</th>
                  <th className="w-10 px-2 py-2.5 text-right font-semibold">제외</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {memo.attendees.map((att) => (
                  <tr key={att.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => cycleAttendeeCompany(att)}
                        title="클릭 시 회사 구분 전환"
                        className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-900 hover:bg-slate-200 whitespace-nowrap"
                      >
                        {att.company}
                      </button>
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {att.name}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {att.title || '-'}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                      {att.email || '-'}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => removeAttendee(att.id)}
                        aria-label={`${att.name} 참석자 삭제`}
                        className="rounded-lg p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {showManualAddForm && (
            <form
              onSubmit={handleAddAttendee}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {dynamicCompanies.length > 0 && (
                  <>
                    <span className="text-[11px] font-medium text-slate-500 mr-1">
                      기존 회사 선택:
                    </span>
                    {dynamicCompanies.map((comp) => (
                      <button
                        key={comp}
                        type="button"
                        onClick={() => setNewCompany(comp)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                          newCompany === comp
                            ? 'bg-blue-700 text-white'
                            : 'bg-white border border-slate-200 text-slate-700'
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
                {TITLE_QUICK_CHOICES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setNewTitle(t)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium ${
                      newTitle === t
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-200 text-slate-700'
                    }`}
                  >
                    {t}
                  </button>
                ))}
                <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newIsInternal}
                    onChange={(e) => setNewIsInternal(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                  />
                  사내 임직원
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  aria-label="새 참석자 소속 회사"
                  value={newCompany}
                  onChange={(e) => setNewCompany(e.target.value)}
                  placeholder="소속 회사명"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-blue-700 focus:outline-none"
                />
                <input
                  aria-label="새 참석자 이름"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="이름 입력"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-blue-700 focus:outline-none"
                />
                <input
                  aria-label="새 참석자 직급"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="직급 (선택)"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-blue-700 focus:outline-none"
                />
                <input
                  aria-label="새 참석자 이메일"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="이메일 (선택)"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-blue-700 focus:outline-none"
                />
                <button
                  type="submit"
                  className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  명단 추가
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700 shrink-0">
                <Users className="h-4 w-4" strokeWidth={1.9} />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                화자 구분 녹취 타임라인
              </h2>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {memo.transcript.length}개 발화
            </span>
          </div>

          <div className="space-y-3 max-h-[430px] overflow-y-auto pr-1">
            {memo.transcript.map((turn) => (
              <div
                key={turn.id}
                className="border-b border-slate-100 pb-3 last:border-b-0 last:pb-0"
              >
                <div className="flex items-center justify-between gap-2 text-xs mb-1">
                  <div className="font-semibold text-slate-900">
                    {turn.speakerName}
                    {turn.speakerTitle ? ` ${turn.speakerTitle}` : ''}
                    <span className="mx-1.5 text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-medium text-blue-700">
                      {turn.company}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {turn.timestamp}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-700">
                  {turn.text}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
