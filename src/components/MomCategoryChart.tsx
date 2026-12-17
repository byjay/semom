import React, { useMemo, useState } from 'react';
import { PieChart } from 'lucide-react';
import type { MeetingMemo } from '../types/meeting';
import { computeCategoryDistribution } from '../utils/momLogic';

interface MomCategoryChartProps {
  meetings: MeetingMemo[];
  activeMeetingId: string;
  onSelectMeetingById: (meetingId: string) => void;
}

export const MomCategoryChart: React.FC<MomCategoryChartProps> = ({
  meetings,
  activeMeetingId,
  onSelectMeetingById,
}) => {
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);
  const distribution = useMemo(
    () => computeCategoryDistribution(meetings),
    [meetings]
  );

  const radius = 52;
  const circumference = 2 * Math.PI * radius;

  // Compute cumulative stroke offsets for crisp SVG pie/donut segments
  const segments = useMemo(() => {
    let offsetAcc = 0;
    return distribution.slices.map((slice) => {
      const length = (slice.count / Math.max(1, distribution.total)) * circumference;
      const seg = {
        ...slice,
        dashArray: `${length} ${circumference - length}`,
        dashOffset: -offsetAcc,
      };
      offsetAcc += length;
      return seg;
    });
  }, [distribution, circumference]);

  const activeSlice =
    segments.find((s) => s.category === hoveredCategory) || null;

  return (
    <section
      data-testid="mom-category-chart"
      aria-label="최근 등록된 회의 주제별 카테고리 분포"
      className="no-print w-full rounded-xl border border-slate-200 bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
        <div className="flex items-center gap-2">
          <PieChart className="h-4 w-4 text-blue-700 shrink-0" />
          <h2 className="text-sm font-semibold text-slate-900">
            최근 등록 회의 주제별 카테고리 분포
          </h2>
        </div>
        <span className="text-xs text-slate-500 tabular-nums">
          총 등록 회의 {distribution.total}건 · 항목 클릭 시 해당 양식으로 전환
        </span>
      </div>

      {distribution.total === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-500">
          아직 SGW 그룹웨어에 등록된 회의록이 없습니다. 회의록을 등록하면 카테고리 분포가 표시됩니다.
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4">
          {/* SVG Donut / Pie Chart */}
          <div className="relative h-[144px] w-[144px] shrink-0">
            <svg
              viewBox="0 0 140 140"
              className="h-full w-full -rotate-90"
              role="img"
              aria-label={`총 ${distribution.total}건의 회의 카테고리 분포 원형 차트`}
            >
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="transparent"
                stroke="#F1F5F9"
                strokeWidth="22"
              />
              {segments.map((seg) => {
                const isDimmed =
                  hoveredCategory !== null && hoveredCategory !== seg.category;
                return (
                  <circle
                    key={seg.category}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="transparent"
                    stroke={seg.color}
                    strokeWidth={hoveredCategory === seg.category ? 25 : 22}
                    strokeDasharray={seg.dashArray}
                    strokeDashoffset={seg.dashOffset}
                    className="cursor-pointer transition-opacity duration-150"
                    style={{ opacity: isDimmed ? 0.35 : 1 }}
                    onMouseEnter={() => setHoveredCategory(seg.category)}
                    onMouseLeave={() => setHoveredCategory(null)}
                    onClick={() => onSelectMeetingById(seg.latestMeetingId)}
                  >
                    <title>
                      {seg.category}: {seg.count}건 ({seg.percentage}%)
                    </title>
                  </circle>
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] font-medium text-slate-500">
                {activeSlice ? activeSlice.category : '등록 회의'}
              </span>
              <span className="text-lg font-extrabold text-slate-900 tabular-nums leading-tight mt-0.5">
                {activeSlice ? `${activeSlice.percentage}%` : `${distribution.total}건`}
              </span>
            </div>
          </div>

          {/* Category Breakdown Table */}
          <div className="flex-1 w-full divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {segments.map((seg) => {
              const isSelectedMemo = seg.latestMeetingId === activeMeetingId;
              return (
                <button
                  key={seg.category}
                  type="button"
                  onMouseEnter={() => setHoveredCategory(seg.category)}
                  onMouseLeave={() => setHoveredCategory(null)}
                  onClick={() => onSelectMeetingById(seg.latestMeetingId)}
                  className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left text-xs transition-colors hover:bg-slate-50 ${
                    isSelectedMemo ? 'bg-slate-50/80' : 'bg-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: seg.color }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {seg.category}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        최근: {seg.latestTopic}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 tabular-nums font-mono">
                    <span className="font-semibold text-slate-900">
                      {seg.count}건
                    </span>
                    <span className="w-12 text-right text-slate-500">
                      {seg.percentage.toFixed(1)}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
