import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ChevronDown,
  ChevronUp,
  ListOrdered,
  Star,
} from 'lucide-react';
import type { MomAgendaTocItem } from '../utils/momTocLogic';

interface MomAgendaTocBarProps {
  items: MomAgendaTocItem[];
  activeAgendaId: string | null;
  activeFilterLabel?: string;
  onSelectAgenda: (item: MomAgendaTocItem) => void;
}

const DEFAULT_COLLAPSED_COUNT = 4;

export const MomAgendaTocBar: React.FC<MomAgendaTocBarProps> = ({
  items,
  activeAgendaId,
  activeFilterLabel,
  onSelectAgenda,
}) => {
  const [expanded, setExpanded] = useState(false);

  const stats = useMemo(() => {
    let openCount = 0;
    let criticalCount = 0;
    for (const item of items) {
      if (item.status === 'OPEN') openCount += 1;
      if (item.isCritical) criticalCount += 1;
    }
    return { openCount, criticalCount };
  }, [items]);

  const hasHiddenItems = items.length > DEFAULT_COLLAPSED_COUNT;
  const displayedItems =
    hasHiddenItems && !expanded
      ? items.slice(0, DEFAULT_COLLAPSED_COUNT)
      : items;

  return (
    <nav
      data-testid="mom-agenda-toc-bar"
      aria-label="주요 안건 목차 내비게이션"
      className="no-print rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-800 shrink-0">
            <ListOrdered className="h-4 w-4" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-slate-950 truncate">
              주요 안건 목차
            </h3>
            <p className="text-[11px] text-slate-500 tabular-nums truncate">
              총 {items.length}건 · OPEN {stats.openCount}건
              {stats.criticalCount > 0 && (
                <span className="text-red-600 font-semibold">
                  {' '}
                  · 중요 {stats.criticalCount}건
                </span>
              )}
              {activeFilterLabel && (
                <span className="text-blue-700 font-medium">
                  {' '}
                  · 필터: {activeFilterLabel} (클릭 시 전체 표시 후 이동)
                </span>
              )}
            </p>
          </div>
        </div>

        {hasHiddenItems && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            data-testid="mom-toc-toggle-expand"
            aria-expanded={expanded}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            {expanded ? (
              <>
                접기
                <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                전체 {items.length}건 보기
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          등록된 주요 안건이 아직 없습니다. 안건을 추가하면 클릭 가능한 목차가 자동으로 구성됩니다.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-1.5">
          {displayedItems.map((item) => {
            const isActive = activeAgendaId === item.id;
            return (
              <button
                key={item.anchorId}
                type="button"
                data-testid={`mom-toc-item-${item.id}`}
                aria-current={isActive ? 'true' : undefined}
                title={item.fullText}
                onClick={() => onSelectAgenda(item)}
                className={`group flex min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                  isActive
                    ? 'border-blue-600 bg-blue-50 text-blue-950 ring-1 ring-blue-600/20'
                    : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-white hover:border-slate-300'
                }`}
              >
                <span
                  className={`shrink-0 text-xs font-bold tabular-nums ${
                    isActive
                      ? 'text-blue-700'
                      : item.isCritical
                        ? 'text-red-600'
                        : 'text-slate-500'
                  }`}
                >
                  {item.order}.
                </span>
                <span className="flex-1 min-w-0 truncate text-xs font-semibold">
                  {item.title}
                </span>
                <span className="flex items-center gap-1 shrink-0 text-[11px] font-bold">
                  {item.isCritical && (
                    <Star
                      className="h-3 w-3 fill-red-600 text-red-600"
                      aria-label="중요 안건"
                    />
                  )}
                  {item.status === 'OPEN' && (
                    <span className="text-amber-700">OPEN</span>
                  )}
                  {item.status === 'CLOSE' && (
                    <span className="text-emerald-700">CLOSE</span>
                  )}
                </span>
                <ArrowDownRight
                  className={`h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:translate-y-0.5 ${
                    isActive ? 'text-blue-700' : 'text-slate-400'
                  }`}
                />
              </button>
            );
          })}
        </div>
      )}
    </nav>
  );
};
