import React, { useEffect, useMemo, useState } from 'react';
import {
  AlarmClock,
  Bell,
  BellOff,
  CalendarClock,
  CheckCircle2,
  Mail,
  Plus,
} from 'lucide-react';
import type {
  ActionItemStatus,
  KeyActionItem,
  MeetingMemo,
} from '../types/meeting';
import {
  computeScheduleAlarmInfo,
  normalizeActionStatus,
  sortActionItemsByDate,
  summarizeActionScheduleStats,
} from '../utils/momLogic';

interface ActionScheduleBoardProps {
  memo: MeetingMemo;
  onUpdateMemo: (updater: (prev: MeetingMemo) => MeetingMemo) => void;
  onTriggerFollowUpEmail: (
    item: KeyActionItem,
    kind: '재반송·확인요청' | '리마인드'
  ) => void;
  onJumpToTimestamp?: (timestamp: string) => void;
}

const STATUS_OPTIONS: ActionItemStatus[] = ['진행', '완료', '리마인드'];

export const ActionScheduleBoard: React.FC<ActionScheduleBoardProps> = ({
  memo,
  onUpdateMemo,
  onTriggerFollowUpEmail,
  onJumpToTimestamp,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTask, setNewTask] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newAssignee, setNewAssignee] = useState('');
  const [newDueDate, setNewDueDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [newPriority, setNewPriority] = useState<'긴급' | '높음' | '보통'>('높음');
  const [newEmail, setNewEmail] = useState(memo.targetEmailDefault || '');

  useEffect(() => {
    setNewEmail(memo.targetEmailDefault || '');
  }, [memo.id, memo.targetEmailDefault]);

  const sortedItems = useMemo(
    () => sortActionItemsByDate(memo.actionItems),
    [memo.actionItems]
  );

  const stats = useMemo(
    () => summarizeActionScheduleStats(memo.actionItems),
    [memo.actionItems]
  );

  const handleSortByDate = () => {
    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: sortActionItemsByDate(prev.actionItems),
    }));
  };

  const handleStatusChange = (itemId: string, nextStatus: ActionItemStatus) => {
    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((item) =>
        item.id === itemId
          ? {
              ...item,
              status: nextStatus,
              alarmEnabled: nextStatus === '완료' ? false : item.alarmEnabled !== false,
            }
          : item
      ),
    }));
  };

  const handleToggleAlarm = (itemId: string) => {
    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((item) =>
        item.id === itemId
          ? { ...item, alarmEnabled: item.alarmEnabled === false }
          : item
      ),
    }));
  };

  const handleDueDateChange = (itemId: string, dueDate: string) => {
    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((item) =>
        item.id === itemId ? { ...item, dueDate } : item
      ),
    }));
  };

  const handleAddActionItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTask.trim()) return;
    const item: KeyActionItem = {
      id: `act-${Date.now()}`,
      task: newTask.trim(),
      company: newCompany.trim() || '미지정',
      assignee: newAssignee.trim() || '담당자',
      dueDate: newDueDate || new Date().toISOString().slice(0, 10),
      priority: newPriority,
      status: '진행',
      alarmEnabled: true,
      recipientEmail: newEmail.trim() || memo.targetEmailDefault || undefined,
    };

    onUpdateMemo((prev) => ({
      ...prev,
      actionItems: sortActionItemsByDate([...prev.actionItems, item]),
    }));
    setNewTask('');
    setNewAssignee('');
    setShowAddForm(false);
  };

  return (
    <section
      data-testid="action-schedule-board"
      className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4"
    >
      {/* Header + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700 shrink-0">
            <AlarmClock className="h-4 w-4" strokeWidth={1.9} />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              날짜별 할일 정리 도표 · 스케줄 알람 · 확인요청
            </h2>
            <p className="text-xs text-slate-500 tabular-nums">
              전체 {stats.total}건 · 진행 {stats.inProgress} · 리마인드 {stats.remind} · 완료 {stats.completed} · 알람 {stats.alarmActiveCount}건
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSortByDate}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            <CalendarClock className="h-3.5 w-3.5 text-blue-700" />
            날짜순 정리
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            할일 추가
          </button>
        </div>
      </div>

      {/* Google-Form Style Compact Add Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddActionItem}
          className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5"
        >
          <div className="grid grid-cols-2 gap-2">
            <input
              aria-label="새 할일 내용"
              value={newTask}
              onChange={(e) => setNewTask(e.target.value)}
              placeholder="할일 내용 입력"
              className="col-span-2 h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
              required
            />
            <input
              aria-label="마감 기한 날짜"
              type="date"
              value={newDueDate}
              onChange={(e) => setNewDueDate(e.target.value)}
              className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs focus:border-blue-700 focus:outline-none"
            />
            <select
              aria-label="우선순위"
              value={newPriority}
              onChange={(e) =>
                setNewPriority(e.target.value as '긴급' | '높음' | '보통')
              }
              className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs focus:border-blue-700 focus:outline-none"
            >
              <option value="긴급">긴급</option>
              <option value="높음">높음</option>
              <option value="보통">보통</option>
            </select>
            <input
              aria-label="담당 회사"
              value={newCompany}
              onChange={(e) => setNewCompany(e.target.value)}
              placeholder="담당 회사명"
              className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
            />
            <input
              aria-label="담당자 이름"
              value={newAssignee}
              onChange={(e) => setNewAssignee(e.target.value)}
              placeholder="담당자 성명·직급"
              className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
            />
            <input
              aria-label="수신 확인 이메일"
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="확인요청 이메일"
              className="col-span-2 h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-blue-700 focus:outline-none"
            />
            <button
              type="submit"
              className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              일정 도표에 등록
            </button>
          </div>
        </form>
      )}

      {sortedItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
          등록된 일정별 할일이 없습니다. 상단 &lsquo;분석&rsquo; 버튼을 눌러 회의 내용을 분석하거나 &lsquo;할일 추가&rsquo;를 눌러 등록하세요.
        </div>
      ) : (
        /* Unified Mobile App-Style Cards (matches mobile clone on all viewports) */
        <div className="space-y-3">
            {sortedItems.map((item) => {
              const status = normalizeActionStatus(item.status);
              const alarmOn = item.alarmEnabled !== false;
              const alarm = computeScheduleAlarmInfo(
                item.dueDate,
                status,
                alarmOn
              );
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    alarm.needsAlarm
                      ? 'border-amber-300 bg-amber-50/30'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <input
                        type="date"
                        aria-label={`${item.task} 마감일`}
                        value={item.dueDate}
                        onChange={(e) =>
                          handleDueDateChange(item.id, e.target.value)
                        }
                        className="h-7 rounded-lg border border-slate-200 bg-white px-1.5 text-[11px] font-mono tabular-nums text-slate-800 focus:border-blue-700 focus:outline-none"
                      />
                      <span className="font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                        {alarm.dDayLabel}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleAlarm(item.id)}
                      aria-label={`${item.task} 알람 토글`}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-700 shrink-0"
                    >
                      {alarmOn ? (
                        <>
                          <Bell className="h-3 w-3 text-amber-600" />
                          알람 켜짐
                        </>
                      ) : (
                        <>
                          <BellOff className="h-3 w-3 text-slate-400" />
                          알람 꺼짐
                        </>
                      )}
                    </button>
                  </div>

                  <div
                    className={`text-xs leading-relaxed ${
                      status === '완료'
                        ? 'line-through text-slate-400'
                        : 'font-semibold text-slate-900'
                    }`}
                  >
                    {item.task}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {item.company} · {item.assignee} · {item.priority}
                    </span>
                    {item.sourceTimestamp && onJumpToTimestamp && (
                      <button
                        type="button"
                        onClick={() => onJumpToTimestamp(item.sourceTimestamp!)}
                        aria-label={`${item.task} 발화 시점 ${item.sourceTimestamp} 이동`}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700 hover:bg-blue-100 tabular-nums"
                      >
                        ▶ {item.sourceTimestamp}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                    {STATUS_OPTIONS.map((opt) => {
                      const active = status === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleStatusChange(item.id, opt)}
                          className={`flex-1 h-8 rounded-lg text-xs font-semibold transition-colors ${
                            active
                              ? opt === '완료'
                                ? 'bg-emerald-600 text-white'
                                : opt === '리마인드'
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-blue-700 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        handleStatusChange(item.id, '리마인드');
                        onTriggerFollowUpEmail(item, '리마인드');
                      }}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-800"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      리마인드 발송
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onTriggerFollowUpEmail(item, '재반송·확인요청')
                      }
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-800"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      메일 재반송·확인
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
      )}
    </section>
  );
};
