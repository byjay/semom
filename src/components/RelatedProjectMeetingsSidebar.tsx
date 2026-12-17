import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FolderKanban,
  Star,
  ThumbsUp,
} from 'lucide-react';
import type { DiscussionSentiment, MeetingMemo } from '../types/meeting';
import {
  findRelatedProjectMeetings,
  type RelatedProjectDiscussionEntry,
} from '../utils/momLogic';

type QuickListFilter = 'ALL' | 'ATTENTION' | 'CRITICAL';

interface RelatedProjectMeetingsSidebarProps {
  activeMemo: MeetingMemo;
  meetings: MeetingMemo[];
  onSelectMeeting?: (meeting: MeetingMemo) => void;
  onAssignProjectName?: (projectName: string) => void;
  onOpenProjectInput?: () => void;
}

const SENTIMENT_META: Record<
  DiscussionSentiment,
  { textClass: string; icon: React.FC<{ className?: string }> }
> = {
  긍정: { textClass: 'text-emerald-700', icon: ThumbsUp },
  부정: { textClass: 'text-red-600', icon: AlertTriangle },
  '진행 중': { textClass: 'text-blue-700', icon: Clock },
  완료: { textClass: 'text-teal-700', icon: CheckCircle2 },
};

function filterEntry(
  entry: RelatedProjectDiscussionEntry,
  filter: QuickListFilter
): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'CRITICAL') return entry.isCritical;
  return (
    entry.sentiment === '부정' ||
    entry.status === 'OPEN' ||
    (entry.sentiment === '진행 중' && entry.isCritical)
  );
}

export const RelatedProjectMeetingsSidebar: React.FC<
  RelatedProjectMeetingsSidebarProps
> = ({
  activeMemo,
  meetings,
  onSelectMeeting,
  onAssignProjectName,
  onOpenProjectInput,
}) => {
  const [quickFilter, setQuickFilter] = useState<QuickListFilter>('ALL');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const projectName = (activeMemo.projectName || '').trim();

  const relatedMeetings = useMemo(
    () => findRelatedProjectMeetings(activeMemo, meetings),
    [activeMemo, meetings]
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

  const aggregateStats = useMemo(() => {
    let totalDiscussions = 0;
    let positive = 0;
    let negative = 0;
    let inProgress = 0;
    let completed = 0;
    let open = 0;
    let critical = 0;

    for (const rel of relatedMeetings) {
      totalDiscussions += rel.discussionSummary.total;
      positive += rel.discussionSummary.positiveCount;
      negative += rel.discussionSummary.negativeCount;
      inProgress += rel.discussionSummary.inProgressCount;
      completed += rel.discussionSummary.completedCount;
      open += rel.discussionSummary.openCount;
      critical += rel.discussionSummary.criticalCount;
    }

    return {
      totalDiscussions,
      positive,
      negative,
      inProgress,
      completed,
      open,
      critical,
    };
  }, [relatedMeetings]);

  const toggleExpanded = (meetingId: string, defaultExpanded: boolean) => {
    setExpandedIds((prev) => ({
      ...prev,
      [meetingId]: !(prev[meetingId] ?? defaultExpanded),
    }));
  };

  return (
    <aside
      data-testid="related-project-meetings-sidebar"
      aria-label="연관 회의 요약"
      className="rounded-xl border border-slate-200 bg-white p-4 space-y-4"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700 shrink-0">
            <FolderKanban className="h-4 w-4" strokeWidth={1.9} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-950 truncate">
              연관 회의 요약
            </h2>
            <p className="text-[11px] text-slate-500 truncate tabular-nums">
              {projectName
                ? `${projectName} · 이전 회의 ${relatedMeetings.length}건`
                : '연계 프로젝트 미지정'}
            </p>
          </div>
        </div>
        {projectName && relatedMeetings.length > 0 && (
          <span className="font-mono text-[11px] font-semibold text-blue-700 tabular-nums whitespace-nowrap shrink-0">
            안건 {aggregateStats.totalDiscussions}건
          </span>
        )}
      </div>

      {/* Body States */}
      {!projectName ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <p className="text-xs leading-relaxed text-slate-600">
            연계 프로젝트를 지정하면 동일 프로젝트의 이전 회의 안건(긍정·부정·진행 중·완료)을 퀵 리스트로 비교할 수 있습니다.
          </p>
          {knownProjects.length > 0 && onAssignProjectName && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">
                등록된 프로젝트 바로 연결
              </div>
              <div className="flex flex-wrap gap-1.5">
                {knownProjects.map((proj) => (
                  <button
                    key={proj}
                    type="button"
                    onClick={() => onAssignProjectName(proj)}
                    className="h-7 rounded-lg border border-blue-200 bg-white px-2.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                  >
                    {proj}
                  </button>
                ))}
              </div>
            </div>
          )}
          {onOpenProjectInput && (
            <button
              type="button"
              onClick={onOpenProjectInput}
              className="w-full h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors"
            >
              연계 프로젝트 직접 입력
            </button>
          )}
        </div>
      ) : relatedMeetings.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 space-y-1.5 text-center">
          <p className="text-xs font-semibold text-slate-800">
            ‘{projectName}’ 이전 회의가 없습니다.
          </p>
          <p className="text-[11px] leading-relaxed text-slate-500">
            현재 회의를 SGW 그룹웨어에 등록하면 이후 회의 작성 시 안건 진행 이력이 여기에 누적됩니다.
          </p>
        </div>
      ) : (
        <>
          {/* Aggregate Quick Summary Bar */}
          <div className="grid grid-cols-4 gap-1.5 border-y border-slate-100 py-2.5 text-center text-[11px] tabular-nums">
            <div>
              <div className="font-bold text-emerald-700">
                {aggregateStats.positive}
              </div>
              <div className="text-slate-500">긍정</div>
            </div>
            <div>
              <div className="font-bold text-red-600">
                {aggregateStats.negative}
              </div>
              <div className="text-slate-500">부정</div>
            </div>
            <div>
              <div className="font-bold text-blue-700">
                {aggregateStats.inProgress}
              </div>
              <div className="text-slate-500">진행 중</div>
            </div>
            <div>
              <div className="font-bold text-teal-700">
                {aggregateStats.completed}
              </div>
              <div className="text-slate-500">완료</div>
            </div>
          </div>

          {/* Interactive Filter Bar */}
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              data-testid="related-filter-all"
              onClick={() => setQuickFilter('ALL')}
              className={`flex-1 h-7 rounded-lg px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                quickFilter === 'ALL'
                  ? 'bg-white text-slate-950 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              전체 ({aggregateStats.totalDiscussions})
            </button>
            <button
              type="button"
              data-testid="related-filter-attention"
              onClick={() => setQuickFilter('ATTENTION')}
              className={`flex-1 h-7 rounded-lg px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                quickFilter === 'ATTENTION'
                  ? 'bg-white text-amber-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              미결·부정 ({aggregateStats.open + aggregateStats.negative})
            </button>
            <button
              type="button"
              data-testid="related-filter-critical"
              onClick={() => setQuickFilter('CRITICAL')}
              className={`flex-1 h-7 rounded-lg px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                quickFilter === 'CRITICAL'
                  ? 'bg-white text-red-700 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              중요 ({aggregateStats.critical})
            </button>
          </div>

          {/* Related Meetings Quick List */}
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
            {relatedMeetings.map((rel, idx) => {
              const filteredItems = rel.discussions.filter((entry) =>
                filterEntry(entry, quickFilter)
              );
              const defaultExpanded = idx < 2;
              const isExpanded = expandedIds[rel.meeting.id] ?? defaultExpanded;

              return (
                <div key={rel.meeting.id} className="bg-white">
                  <div className="p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                      <span className="truncate">
                        {rel.dateLabel} · {rel.docNumber}
                      </span>
                      {onSelectMeeting && (
                        <button
                          type="button"
                          onClick={() => onSelectMeeting(rel.meeting)}
                          className="inline-flex items-center gap-0.5 font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0"
                        >
                          불러오기
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        toggleExpanded(rel.meeting.id, defaultExpanded)
                      }
                      aria-expanded={isExpanded}
                      className="w-full flex items-start justify-between gap-2 text-left group"
                    >
                      <span className="text-xs font-bold text-slate-900 group-hover:text-blue-700 line-clamp-2">
                        {rel.topic}
                      </span>
                      <span className="text-slate-400 shrink-0 mt-0.5">
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-slate-500">
                      <span>안건 {rel.discussionSummary.total}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700 font-medium">
                        긍정 {rel.discussionSummary.positiveCount}
                      </span>
                      <span className="text-red-600 font-medium">
                        부정 {rel.discussionSummary.negativeCount}
                      </span>
                      <span className="text-blue-700 font-medium">
                        진행 {rel.discussionSummary.inProgressCount}
                      </span>
                      <span className="text-teal-700 font-medium">
                        완료 {rel.discussionSummary.completedCount}
                      </span>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-100 bg-slate-50/50 divide-y divide-slate-100">
                      {filteredItems.length === 0 ? (
                        <div className="px-3 py-2.5 text-[11px] text-slate-400">
                          선택한 필터에 해당하는 안건이 없습니다.
                        </div>
                      ) : (
                        filteredItems.map((entry) => {
                          const meta = SENTIMENT_META[entry.sentiment];
                          const SentIcon = meta.icon;
                          return (
                            <div
                              key={entry.id}
                              className="px-3 py-2 space-y-1 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2 tabular-nums">
                                <span
                                  className={`inline-flex items-center gap-1 font-semibold ${meta.textClass}`}
                                >
                                  <SentIcon className="h-3 w-3 shrink-0" />
                                  <span>
                                    #{entry.order} {entry.sentiment}
                                  </span>
                                  {entry.isCritical && (
                                    <Star className="h-3 w-3 fill-red-600 text-red-600 shrink-0" />
                                  )}
                                </span>
                                <span
                                  className={`font-mono font-semibold ${
                                    entry.status === 'OPEN'
                                      ? 'text-amber-700'
                                      : entry.status === 'CLOSE'
                                        ? 'text-emerald-700'
                                        : 'text-slate-400'
                                  }`}
                                >
                                  {entry.status === 'NONE'
                                    ? '참고'
                                    : entry.status}
                                </span>
                              </div>
                              <p
                                className={`leading-snug line-clamp-2 ${
                                  entry.isCritical
                                    ? 'font-medium text-red-700'
                                    : 'text-slate-700'
                                }`}
                              >
                                {entry.text}
                              </p>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </aside>
  );
};
