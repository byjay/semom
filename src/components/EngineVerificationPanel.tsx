import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitCompare,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import type {
  DualAsrVerificationSummary,
  TripleAnalysisSummary,
} from '../types/meeting';

interface DualAsrVerificationCardProps {
  verification: DualAsrVerificationSummary;
  variant?: 'studio' | 'debug';
}

export const DualAsrVerificationCard: React.FC<DualAsrVerificationCardProps> = ({
  verification,
  variant = 'studio',
}) => {
  const [showDetails, setShowDetails] = useState(false);
  const isDark = variant === 'debug';

  return (
    <div
      data-testid={isDark ? 'audio-debug-dual-asr' : 'dual-asr-verification-card'}
      className={
        isDark
          ? 'rounded-lg border border-slate-800 bg-slate-900/70 p-2 space-y-1.5 text-[10px]'
          : 'rounded-lg border border-slate-200 bg-white/95 p-2.5 space-y-2 text-[11px]'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <GitCompare
            className={`h-3.5 w-3.5 shrink-0 ${
              isDark ? 'text-cyan-300' : 'text-blue-700'
            }`}
          />
          <span
            className={`font-bold truncate ${
              isDark ? 'text-cyan-300' : 'text-slate-900'
            }`}
          >
            {isDark
              ? `5. 음성인식 2중화 검증·비교 (${verification.activeEngineCount}/${verification.targetEngineCount}엔진)`
              : '음성인식 2중화 검증·비교'}
          </span>
          <span
            data-testid={
              isDark ? 'debug-dual-asr-agreement' : 'dual-asr-agreement-badge'
            }
            className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold tabular-nums shrink-0 ${
              verification.isDualVerified
                ? verification.agreementPercent >= 80
                  ? isDark
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : isDark
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                : isDark
                  ? 'bg-slate-800 text-slate-300'
                  : 'bg-slate-100 text-slate-700 border border-slate-200'
            }`}
          >
            {verification.isDualVerified
              ? `일치율 ${verification.agreementPercent}%`
              : `단일(${verification.activeEngineCount}/${verification.targetEngineCount})`}
          </span>
        </div>

        <button
          type="button"
          data-testid={
            isDark ? 'toggle-debug-dual-asr-btn' : 'toggle-dual-asr-details-btn'
          }
          onClick={() => setShowDetails((v) => !v)}
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
            isDark
              ? 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
          }`}
        >
          {showDetails ? '접기' : '엔진 비교 상세'}
          {showDetails ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          )}
        </button>
      </div>

      <p
        className={`text-[10px] leading-snug ${
          isDark ? 'text-slate-300' : 'text-slate-600'
        }`}
      >
        {verification.verdictSummary}
        {verification.segmentCount && verification.segmentCount > 1
          ? ` (${verification.segmentCount}개 구간 통합)`
          : ''}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {verification.engines.slice(0, 2).map((engine) => {
          const isWinner =
            engine.engineId === verification.selectedEngineId &&
            engine.status === 'ok';
          const statusLabel =
            engine.status === 'ok'
              ? isWinner
                ? '채택'
                : '검증완료'
              : engine.status === 'unconfigured'
                ? '미등록'
                : engine.status === 'skipped'
                  ? '스킵'
                  : '오류';
          return (
            <div
              key={engine.engineId}
              className={`rounded-md border px-2 py-1.5 flex items-center justify-between gap-2 tabular-nums ${
                isDark
                  ? isWinner
                    ? 'border-emerald-500/40 bg-emerald-950/30 text-slate-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400'
                  : isWinner
                    ? 'border-blue-300 bg-blue-50/60 text-slate-900'
                    : 'border-slate-200 bg-slate-50/70 text-slate-600'
              }`}
            >
              <div className="min-w-0">
                <div className="font-semibold truncate flex items-center gap-1">
                  {isWinner && (
                    <CheckCircle2
                      className={`h-3 w-3 shrink-0 ${
                        isDark ? 'text-emerald-300' : 'text-blue-700'
                      }`}
                    />
                  )}
                  <span className="truncate">{engine.engineLabel}</span>
                </div>
                <div
                  className={`text-[9px] truncate ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  {engine.status === 'ok'
                    ? `${engine.charCount}자 · 품질 ${engine.qualityScore}점 · ${engine.durationMs}ms${
                        engine.filteredHallucinationCount > 0
                          ? ` · 환각제거 ${engine.filteredHallucinationCount}`
                          : ''
                      }`
                    : engine.error || statusLabel}
                </div>
              </div>
              <span
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                  engine.status === 'ok'
                    ? isWinner
                      ? isDark
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-blue-700 text-white'
                      : isDark
                        ? 'bg-slate-800 text-slate-300'
                        : 'bg-white border border-slate-200 text-slate-700'
                    : isDark
                      ? 'bg-slate-900 text-slate-500'
                      : 'bg-slate-200/70 text-slate-500'
                }`}
              >
                {statusLabel}
              </span>
            </div>
          );
        })}
      </div>

      {showDetails && (
        <div
          data-testid={
            isDark ? 'debug-dual-asr-details' : 'dual-asr-details-drawer'
          }
          className={`pt-1.5 border-t space-y-2 ${
            isDark ? 'border-slate-800' : 'border-slate-200'
          }`}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {verification.engines.slice(0, 2).map((engine) => (
              <div
                key={`${engine.engineId}-preview`}
                className={`rounded-md border p-2 space-y-1 min-w-0 ${
                  isDark
                    ? 'border-slate-800 bg-slate-950/80'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-semibold">
                  <span className={`truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                    {engine.engineLabel} ({engine.modelName})
                  </span>
                  <span className={`shrink-0 whitespace-nowrap tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {engine.charCount}자
                  </span>
                </div>
                <p
                  className={`text-[10px] leading-relaxed whitespace-pre-wrap max-h-24 overflow-y-auto ${
                    isDark ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  {engine.transcriptText
                    ? engine.transcriptText.slice(0, 420)
                    : engine.error || '전사 결과 없음'}
                </p>
              </div>
            ))}
          </div>

          {verification.diffPairs.length > 0 && (
            <div className="space-y-1">
              <div
                className={`text-[10px] font-semibold ${
                  isDark ? 'text-amber-300' : 'text-amber-800'
                }`}
              >
                엔진 간 주요 차이 구간 ({verification.diffPairs.length}건)
              </div>
              <div className="space-y-1">
                {verification.diffPairs.map((pair) => (
                  <div
                    key={pair.lineIndex}
                    className={`rounded border px-2 py-1 text-[10px] space-y-0.5 ${
                      isDark
                        ? 'border-amber-500/30 bg-amber-950/20 text-slate-300'
                        : 'border-amber-200 bg-amber-50/60 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[9px]">
                      <span>구간 라인 #{pair.lineIndex}</span>
                      <span>문장 일치율 {pair.similarityPercent}%</span>
                    </div>
                    <div>
                      <strong className={isDark ? 'text-emerald-300' : 'text-blue-800'}>
                        채택안:
                      </strong>{' '}
                      {pair.primaryLine || '(없음)'}
                    </div>
                    <div>
                      <strong className={isDark ? 'text-slate-400' : 'text-slate-600'}>
                        비교안:
                      </strong>{' '}
                      {pair.secondaryLine || '(없음)'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface TripleAnalysisConsensusCardProps {
  summary: TripleAnalysisSummary;
  variant?: 'studio' | 'debug';
}

export const TripleAnalysisConsensusCard: React.FC<
  TripleAnalysisConsensusCardProps
> = ({ summary, variant = 'studio' }) => {
  const [showComparison, setShowComparison] = useState(false);
  const isDark = variant === 'debug';

  return (
    <div
      data-testid={
        isDark ? 'audio-debug-triple-analysis' : 'triple-analysis-consensus-card'
      }
      className={
        isDark
          ? 'rounded-lg border border-slate-800 bg-slate-900/70 p-2 space-y-1.5 text-[10px]'
          : 'rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3 space-y-2.5 text-xs'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Layers
            className={`h-3.5 w-3.5 shrink-0 ${
              isDark ? 'text-indigo-300' : 'text-indigo-700'
            }`}
          />
          <span
            className={`font-bold ${
              isDark ? 'text-indigo-300' : 'text-slate-900'
            }`}
          >
            {isDark
              ? `6. 분석 엔진 3중화 합의 요약 (${summary.activeEngineCount}/${summary.targetEngineCount}엔진)`
              : '분석 엔진 3중화 합의 요약'}
          </span>
          <span
            data-testid={
              isDark ? 'debug-triple-consensus-badge' : 'triple-consensus-badge'
            }
            className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold tabular-nums ${
              summary.isTripleVerified
                ? isDark
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-emerald-100 text-emerald-900'
                : summary.activeEngineCount >= 2
                  ? isDark
                    ? 'bg-indigo-500/20 text-indigo-300'
                    : 'bg-indigo-100 text-indigo-900'
                  : isDark
                    ? 'bg-slate-800 text-slate-300'
                    : 'bg-slate-200 text-slate-800'
            }`}
          >
            {summary.activeEngineCount > 0
              ? `합의율 ${summary.consensusScorePercent}% · ${summary.activeEngineCount}/${summary.targetEngineCount}엔진`
              : '로컬 구조화'}
          </span>
          {summary.corroboratedTakeawayCount > 0 && (
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                isDark
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'bg-white border border-indigo-200 text-indigo-800'
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              교차검증 핵심 {summary.corroboratedTakeawayCount}건
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid={
            isDark
              ? 'toggle-debug-triple-analysis-btn'
              : 'toggle-triple-comparison-btn'
          }
          onClick={() => setShowComparison((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition-colors ${
            isDark
              ? 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              : 'border border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-50'
          }`}
        >
          {showComparison ? '요약 비교 닫기' : '3개 엔진 요약 비교'}
          {showComparison ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          )}
        </button>
      </div>

      <p
        className={`text-[11px] leading-snug ${
          isDark ? 'text-slate-300 text-[10px]' : 'text-slate-600'
        }`}
      >
        {summary.mergedSummaryMethod} · 기준 엔진:{' '}
        <strong className={isDark ? 'text-white' : 'text-slate-900'}>
          {summary.selectedPrimaryEngineLabel}
        </strong>
      </p>

      <div className="grid grid-cols-1 gap-1.5">
        {summary.engines.map((engine) => {
          const isPrimary =
            engine.engineId === summary.selectedPrimaryEngineId &&
            (engine.status === 'ok' || engine.status === 'fallback');
          const statusText =
            engine.status === 'ok'
              ? `일치 ${engine.agreementPercent}%`
              : engine.status === 'fallback'
                ? '백업 활성'
                : engine.status === 'unconfigured'
                  ? '미등록'
                  : '오류';
          return (
            <div
              key={engine.engineId}
              data-testid={`triple-engine-chip-${engine.engineId}`}
              className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2 tabular-nums ${
                isDark
                  ? isPrimary
                    ? 'border-indigo-500/50 bg-indigo-950/30 text-slate-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400'
                  : isPrimary
                    ? 'border-indigo-400 bg-white text-slate-900 shadow-xs'
                    : engine.status === 'ok'
                      ? 'border-slate-200 bg-white/85 text-slate-800'
                      : 'border-slate-200/80 bg-slate-100/70 text-slate-500'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[11px] font-bold truncate flex items-center gap-1.5">
                  <span className="truncate">{engine.engineLabel}</span>
                  {isPrimary && (
                    <span
                      className={`px-1 py-0.2 rounded text-[9px] font-semibold shrink-0 whitespace-nowrap ${
                        isDark
                          ? 'bg-indigo-500/25 text-indigo-200'
                          : 'bg-indigo-50 text-indigo-700'
                      }`}
                    >
                      기준
                    </span>
                  )}
                </div>
                <div
                  className={`text-[10px] truncate ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  {engine.status === 'ok' || engine.status === 'fallback'
                    ? `핵심 ${Array.isArray(engine.keyTakeaways) ? engine.keyTakeaways.length : 0} · 과업 ${engine.actionItemCount ?? 0} · 안건 ${engine.discussionCount ?? 0} (${engine.durationMs ?? 0}ms)`
                    : engine.error || engine.modelName}
                </div>
              </div>
              <span
                className={`shrink-0 whitespace-nowrap font-mono text-[10px] font-bold ${
                  engine.status === 'ok'
                    ? isDark
                      ? 'text-emerald-300'
                      : 'text-emerald-700'
                    : engine.status === 'fallback'
                      ? 'text-blue-700'
                      : 'text-slate-400'
                }`}
              >
                {statusText}
              </span>
            </div>
          );
        })}
      </div>

      {showComparison && (
        <div
          data-testid={
            isDark
              ? 'debug-triple-comparison-drawer'
              : 'triple-comparison-drawer'
          }
          className={`pt-2 border-t grid grid-cols-1 gap-2 ${
            isDark ? 'border-slate-800' : 'border-indigo-200/70'
          }`}
        >
          {summary.engines.map((engine) => (
            <div
              key={`${engine.engineId}-detail`}
              className={`rounded-lg border p-2.5 space-y-1.5 ${
                isDark
                  ? 'border-slate-800 bg-slate-950/80'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-1 border-b border-slate-200/60 pb-1">
                <span
                  className={`text-[11px] font-bold truncate ${
                    isDark ? 'text-slate-100' : 'text-slate-900'
                  }`}
                >
                  {engine.engineLabel}
                </span>
                <span
                  className={`font-mono text-[10px] ${
                    isDark ? 'text-indigo-300' : 'text-indigo-700'
                  }`}
                >
                  {engine.status === 'ok'
                    ? `${engine.agreementPercent}%`
                    : engine.status}
                </span>
              </div>

              {engine.executiveSummary ? (
                <>
                  <p
                    className={`text-[10px] leading-relaxed ${
                      isDark ? 'text-slate-300' : 'text-slate-700'
                    }`}
                  >
                    {engine.executiveSummary}
                  </p>
                  {Array.isArray(engine.keyTakeaways) &&
                    engine.keyTakeaways.length > 0 && (
                      <ul
                        className={`space-y-0.5 text-[10px] list-disc pl-3.5 ${
                          isDark ? 'text-slate-400' : 'text-slate-600'
                        }`}
                      >
                        {engine.keyTakeaways.slice(0, 4).map((kt, i) => (
                          <li key={i} className="leading-snug">
                            {kt}
                          </li>
                        ))}
                      </ul>
                    )}
                </>
              ) : (
                <p
                  className={`text-[10px] ${
                    isDark ? 'text-slate-500' : 'text-slate-500'
                  }`}
                >
                  {engine.error || '해당 엔진 응답이 없습니다.'}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
