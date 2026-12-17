import React, { useMemo } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Star,
  ThumbsUp,
} from 'lucide-react';
import type { DiscussionItem } from '../types/meeting';
import {
  analyzeDiscussionDashboard,
  type DiscussionFilterMode,
} from '../utils/momLogic';

interface DiscussionStatusDashboardProps {
  discussions: DiscussionItem[];
  activeFilter: DiscussionFilterMode;
  onSelectFilter: (filter: DiscussionFilterMode) => void;
  topic?: string;
  projectName?: string;
}

export const DiscussionStatusDashboard: React.FC<
  DiscussionStatusDashboardProps
> = ({
  discussions,
  activeFilter,
  onSelectFilter,
  topic,
  projectName,
}) => {
  const summary = useMemo(
    () => analyzeDiscussionDashboard(discussions),
    [discussions]
  );

  const cards: Array<{
    id: DiscussionFilterMode;
    label: string;
    subtitle: string;
    count: number;
    rate: number;
    icon: React.FC<{ className?: string }>;
    accentText: string;
    accentBar: string;
    activeBorder: string;
    bgTint: string;
  }> = [
    {
      id: '긍정',
      label: '긍정',
      subtitle: '합의·승인·우호',
      count: summary.positiveCount,
      rate: summary.positiveRate,
      icon: ThumbsUp,
      accentText: 'text-emerald-700',
      accentBar: 'bg-emerald-600',
      activeBorder: 'border-emerald-600 ring-1 ring-emerald-600/20',
      bgTint: 'bg-emerald-50/50',
    },
    {
      id: '부정',
      label: '부정',
      subtitle: '리스크·지연·중요주의',
      count: summary.negativeCount,
      rate: summary.negativeRate,
      icon: AlertTriangle,
      accentText: 'text-red-600',
      accentBar: 'bg-red-600',
      activeBorder: 'border-red-600 ring-1 ring-red-600/20',
      bgTint: 'bg-red-50/50',
    },
    {
      id: '진행 중',
      label: '진행 중',
      subtitle: '검토·협의(OPEN)',
      count: summary.inProgressCount,
      rate: summary.inProgressRate,
      icon: Clock,
      accentText: 'text-blue-700',
      accentBar: 'bg-blue-700',
      activeBorder: 'border-blue-700 ring-1 ring-blue-700/20',
      bgTint: 'bg-blue-50/50',
    },
    {
      id: '완료',
      label: '완료',
      subtitle: '처리완료(CLOSE)',
      count: summary.completedCount,
      rate: summary.completedRate,
      icon: CheckCircle2,
      accentText: 'text-teal-700',
      accentBar: 'bg-teal-600',
      activeBorder: 'border-teal-600 ring-1 ring-teal-600/20',
      bgTint: 'bg-teal-50/50',
    },
  ];

  const toggleCardFilter = (mode: DiscussionFilterMode) => {
    onSelectFilter(activeFilter === mode ? 'ALL' : mode);
  };

  return (
    <section
      data-testid="discussion-status-dashboard"
      aria-label="현재 회의 안건 상태 대시보드"
      className="no-print rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shrink-0">
            <BarChart3 className="h-4 w-4" strokeWidth={1.9} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-slate-950">
                안건(Discussion) 상태 대시보드
              </h3>
              {projectName && (
                <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                  {projectName}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 truncate tabular-nums">
              {topic ? `${topic} · ` : ''}전체 안건 {summary.total}건 · 중요 안건{' '}
              {summary.criticalCount}건 · OPEN {summary.openCount} / CLOSE{' '}
              {summary.closeCount}
            </p>
          </div>
        </div>

        {/* Quick Filter Buttons: 전체 / 중요 안건만 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSelectFilter('ALL')}
            data-testid="filter-discussions-all"
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeFilter === 'ALL'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            전체 ({summary.total})
          </button>
          <button
            type="button"
            onClick={() => toggleCardFilter('CRITICAL')}
            data-testid="filter-discussions-critical"
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeFilter === 'CRITICAL'
                ? 'border-red-600 bg-red-600 text-white'
                : 'border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100'
            }`}
          >
            <Star
              className={`h-3.5 w-3.5 ${
                activeFilter === 'CRITICAL' ? 'fill-white' : 'fill-red-600'
              }`}
            />
            중요 안건만 ({summary.criticalCount})
          </button>
        </div>
      </div>

      {/* 4 Status Cards: 긍정 / 부정 / 진행 중 / 완료 (Mobile 2x2) */}
      <div className="grid grid-cols-2 gap-2.5">
        {cards.map((card) => {
          const Icon = card.icon;
          const isSelected = activeFilter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              data-testid={`dashboard-card-${card.id}`}
              onClick={() => toggleCardFilter(card.id)}
              aria-pressed={isSelected}
              className={`text-left rounded-xl border p-3.5 transition-all space-y-2 ${
                isSelected
                  ? `${card.activeBorder} ${card.bgTint}`
                  : 'border-slate-200 bg-slate-50/60 hover:bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-bold ${card.accentText}`}>
                  {card.label}
                </span>
                <Icon className={`h-4 w-4 shrink-0 ${card.accentText}`} />
              </div>

              <div className="flex items-baseline justify-between gap-2 tabular-nums">
                <span className="text-xl font-extrabold text-slate-950">
                  {card.count}
                  <span className="text-xs font-semibold text-slate-500 ml-0.5">
                    건
                  </span>
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-500">
                  {card.rate.toFixed(0)}%
                </span>
              </div>

              <div className="h-1.5 w-full rounded-sm bg-slate-200 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${card.accentBar}`}
                  style={{ width: `${Math.min(100, card.rate)}%` }}
                />
              </div>

              <div className="text-[11px] text-slate-500 truncate">
                {card.subtitle}
              </div>
            </button>
          );
        })}
      </div>

      {/* Combined Distribution Ratio Bar */}
      {summary.total > 0 && (
        <div className="space-y-1.5">
          <div className="h-2 w-full rounded-sm bg-slate-100 overflow-hidden flex">
            {summary.positiveCount > 0 && (
              <div
                className="bg-emerald-600 h-full"
                style={{ width: `${summary.positiveRate}%` }}
                title={`긍정 ${summary.positiveCount}건`}
              />
            )}
            {summary.negativeCount > 0 && (
              <div
                className="bg-red-600 h-full"
                style={{ width: `${summary.negativeRate}%` }}
                title={`부정 ${summary.negativeCount}건`}
              />
            )}
            {summary.inProgressCount > 0 && (
              <div
                className="bg-blue-700 h-full"
                style={{ width: `${summary.inProgressRate}%` }}
                title={`진행 중 ${summary.inProgressCount}건`}
              />
            )}
            {summary.completedCount > 0 && (
              <div
                className="bg-teal-600 h-full"
                style={{ width: `${summary.completedRate}%` }}
                title={`완료 ${summary.completedCount}건`}
              />
            )}
          </div>
          {activeFilter !== 'ALL' && (
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span>
                현재 필터 적용됨:{' '}
                <strong className="text-slate-900">
                  {activeFilter === 'CRITICAL' ? '중요 안건만' : activeFilter}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => onSelectFilter('ALL')}
                className="font-semibold text-blue-700 hover:underline"
              >
                필터 해제
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
