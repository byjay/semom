import React from 'react';
import { Activity, Clock, RefreshCw, Waves } from 'lucide-react';
import type {
  SpeakerCluster,
  VoiceAcousticAnalysis,
} from '../types/meeting';
import { formatSecondsMmSs } from '../utils/voiceAcousticDiarizer';

interface AcousticSpeakerPanelProps {
  acoustic: VoiceAcousticAnalysis;
  speakers?: SpeakerCluster[];
  canRecalibrate?: boolean;
  isRecalibrating?: boolean;
  expectedSpeakerCount: number | null;
  onChangeExpectedSpeakerCount?: (count: number | null) => void;
  onReapplyToAi?: () => void;
  onSeekSeconds?: (sec: number) => void;
}

const SPEAKER_COLOR_SWATCHES = [
  { dot: 'bg-blue-600', bar: 'bg-blue-600', text: 'text-blue-700', border: 'border-blue-200', bg: 'bg-blue-50/70' },
  { dot: 'bg-emerald-600', bar: 'bg-emerald-600', text: 'text-emerald-700', border: 'border-emerald-200', bg: 'bg-emerald-50/70' },
  { dot: 'bg-amber-600', bar: 'bg-amber-500', text: 'text-amber-700', border: 'border-amber-200', bg: 'bg-amber-50/70' },
  { dot: 'bg-violet-600', bar: 'bg-violet-600', text: 'text-violet-700', border: 'border-violet-200', bg: 'bg-violet-50/70' },
  { dot: 'bg-rose-600', bar: 'bg-rose-600', text: 'text-rose-700', border: 'border-rose-200', bg: 'bg-rose-50/70' },
  { dot: 'bg-cyan-600', bar: 'bg-cyan-600', text: 'text-cyan-700', border: 'border-cyan-200', bg: 'bg-cyan-50/70' },
];

function getSpeakerSwatch(speakerId?: string) {
  const numMatch = /(\d+)/.exec(speakerId || '');
  const idx = numMatch ? Math.max(0, Number(numMatch[1]) - 1) : 0;
  return SPEAKER_COLOR_SWATCHES[idx % SPEAKER_COLOR_SWATCHES.length];
}

export const AcousticSpeakerPanel: React.FC<AcousticSpeakerPanelProps> = ({
  acoustic,
  speakers = [],
  canRecalibrate = false,
  isRecalibrating = false,
  expectedSpeakerCount,
  onChangeExpectedSpeakerCount,
  onReapplyToAi,
  onSeekSeconds,
}) => {
  if (!acoustic || acoustic.clusters.length === 0) {
    return null;
  }

  const maxBinSec = Math.max(
    0.1,
    ...acoustic.pitchHistogram.map((b) => b.voicedSeconds)
  );
  const confidencePct = Math.round(acoustic.confidenceScore * 100);
  const confidenceLabel =
    acoustic.confidence === 'high'
      ? '높음'
      : acoustic.confidence === 'medium'
        ? '보통'
        : '참고용';

  return (
    <section
      data-testid="acoustic-speaker-panel"
      className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-700 shrink-0">
            <Waves className="h-4 w-4" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
              <span>음성 주파수(F0) · 화자 수 정밀 판별</span>
              <span
                data-testid="acoustic-speaker-count-badge"
                className="inline-flex items-center rounded-md bg-blue-700 px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums"
              >
                감지 화자 {acoustic.estimatedSpeakerCount}명
              </span>
              <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                신뢰도 {confidencePct}% ({confidenceLabel})
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums truncate">
              기본주파수 {acoustic.overallPitchMinHz}~{acoustic.overallPitchMaxHz}Hz · 유성음{' '}
              {acoustic.voicedDurationSeconds}초 / 총 {acoustic.totalDurationSeconds}초
            </p>
          </div>
        </div>

        {onChangeExpectedSpeakerCount && (
          <div className="flex flex-wrap items-center gap-1.5">
            <label
              htmlFor="acoustic-target-speakers"
              className="text-[11px] font-medium text-slate-600"
            >
              화자 수 보정:
            </label>
            <select
              id="acoustic-target-speakers"
              data-testid="acoustic-speaker-count-select"
              value={expectedSpeakerCount ?? 'auto'}
              disabled={isRecalibrating}
              onChange={(e) => {
                const v = e.target.value;
                onChangeExpectedSpeakerCount(v === 'auto' ? null : Number(v));
              }}
              className="h-7 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-800"
            >
              <option value="auto">자동 (주파수 판별)</option>
              <option value="1">1명</option>
              <option value="2">2명</option>
              <option value="3">3명</option>
              <option value="4">4명</option>
              <option value="5">5명</option>
              <option value="6">6명</option>
            </select>
            {canRecalibrate && onReapplyToAi && (
              <button
                type="button"
                data-testid="acoustic-reapply-btn"
                onClick={onReapplyToAi}
                disabled={isRecalibrating}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRecalibrating ? 'animate-spin' : ''}`}
                />
                회의록 재반영
              </button>
            )}
          </div>
        )}
      </div>

      {/* Pitch Frequency Histogram */}
      {acoustic.pitchHistogram.length > 0 && (
        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold text-slate-600">
            <span className="inline-flex items-center gap-1">
              <Activity className="h-3 w-3 text-blue-700" />
              기본주파수(F0 Hz) 분포 스펙트럼 (화자별 음역 피크)
            </span>
            <span className="text-slate-400 tabular-nums">75Hz ~ 350Hz</span>
          </div>
          <div
            data-testid="acoustic-pitch-histogram"
            className="flex items-end gap-1 h-14 pt-1"
          >
            {acoustic.pitchHistogram.map((bin) => {
              const heightPct = Math.max(
                14,
                Math.round((bin.voicedSeconds / maxBinSec) * 100)
              );
              const swatch = getSpeakerSwatch(bin.dominantSpeakerId);
              return (
                <div
                  key={bin.hzRangeLabel}
                  title={`${bin.hzRangeLabel}: ${bin.voicedSeconds}초 (${
                    bin.dominantSpeakerId || '-'
                  })`}
                  className="flex-1 min-w-0 flex flex-col items-center justify-end gap-0.5 h-full"
                >
                  <div
                    className={`w-full max-w-[26px] rounded-t transition-all ${swatch.bar}`}
                    style={{ height: `${heightPct}%` }}
                  />
                  <span className="text-[9px] text-slate-500 tabular-nums truncate w-full text-center">
                    {bin.centerHz}Hz
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Per-Cluster Voiceprint Cards */}
      <div className="space-y-2">
        {acoustic.clusters.map((cluster) => {
          const swatch = getSpeakerSwatch(cluster.speakerId);
          const matched = speakers.find(
            (s) => s.speakerId.toUpperCase() === cluster.speakerId.toUpperCase()
          );
          const displayName =
            matched &&
            matched.assignedName &&
            !/^화자\s*\d*/.test(matched.assignedName)
              ? `${matched.assignedName}${
                  matched.assignedCompany && matched.assignedCompany !== '미지정'
                    ? ` · ${matched.assignedCompany}`
                    : ''
                }`
              : cluster.speakerId.replace('SPK-', '화자 ');

          return (
            <div
              key={cluster.speakerId}
              data-testid={`acoustic-cluster-${cluster.speakerId}`}
              className={`rounded-lg border p-2.5 space-y-1.5 ${swatch.border} ${swatch.bg}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className={`h-2 w-2 rounded-full shrink-0 ${swatch.dot}`} />
                  <span className="font-bold text-slate-900">{displayName}</span>
                  <span className={`text-[11px] font-semibold ${swatch.text}`}>
                    {cluster.vocalRegister}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-slate-700 tabular-nums">
                  발화 비중 {cluster.speakingSharePercent}% ({cluster.speakingSeconds}초)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 tabular-nums">
                <span>
                  기본주파수 F0{' '}
                  <strong className="text-slate-900">{cluster.medianPitchHz}Hz</strong> (
                  {cluster.pitchMinHz}~{cluster.pitchMaxHz}Hz)
                </span>
                <span>
                  스펙트럼 중심{' '}
                  <strong className="text-slate-900">
                    {cluster.spectralCentroidHz}Hz
                  </strong>
                </span>
                <span>
                  롤오프 <strong className="text-slate-900">{cluster.spectralRolloffHz}Hz</strong>
                </span>
              </div>

              {/* 4-Band Acoustic Energy Strip */}
              {cluster.bandEnergyRatios && (
                <div className="space-y-1">
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      className="bg-slate-700"
                      style={{ width: `${cluster.bandEnergyRatios.lowHz80to300}%` }}
                      title={`저역 80-300Hz: ${cluster.bandEnergyRatios.lowHz80to300}%`}
                    />
                    <div
                      className="bg-blue-500"
                      style={{ width: `${cluster.bandEnergyRatios.warmthHz300to800}%` }}
                      title={`중저역 300-800Hz: ${cluster.bandEnergyRatios.warmthHz300to800}%`}
                    />
                    <div
                      className="bg-emerald-500"
                      style={{ width: `${cluster.bandEnergyRatios.formantHz800to2500}%` }}
                      title={`포먼트 800-2500Hz: ${cluster.bandEnergyRatios.formantHz800to2500}%`}
                    />
                    <div
                      className="bg-amber-400"
                      style={{ width: `${cluster.bandEnergyRatios.presenceHz2500to6000}%` }}
                      title={`명료/고역 2.5-6kHz: ${cluster.bandEnergyRatios.presenceHz2500to6000}%`}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500 tabular-nums">
                    <span>
                      대역 에너지: 저역 {cluster.bandEnergyRatios.lowHz80to300}% · 중저{' '}
                      {cluster.bandEnergyRatios.warmthHz300to800}% · 포먼트{' '}
                      {cluster.bandEnergyRatios.formantHz800to2500}% · 고역{' '}
                      {cluster.bandEnergyRatios.presenceHz2500to6000}%
                    </span>
                    {Array.isArray(cluster.sampleTimestamps) &&
                      cluster.sampleTimestamps.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-2.5 w-2.5" />
                          {cluster.sampleTimestamps.map((ts, idx) => (
                            <button
                              key={`${ts}-${idx}`}
                              type="button"
                              onClick={() => {
                                if (!onSeekSeconds) return;
                                const parts = ts.split(':').map(Number);
                                const sec =
                                  parts.length === 2
                                    ? parts[0] * 60 + parts[1]
                                    : cluster.firstTimestampSec;
                                onSeekSeconds(sec);
                              }}
                              className="underline hover:text-blue-700"
                            >
                              {ts}
                            </button>
                          ))}
                        </span>
                      )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Acoustic Speaker Timeline Strip */}
      {acoustic.timeline.length > 0 && (
        <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-slate-600">주파수 전환 타임라인:</span>
          {acoustic.timeline.slice(0, 10).map((turn, idx) => {
            const swatch = getSpeakerSwatch(turn.speakerId);
            return (
              <button
                key={`${turn.speakerId}-${idx}`}
                type="button"
                onClick={() => onSeekSeconds?.(turn.startSec)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 hover:bg-slate-100 tabular-nums"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${swatch.dot}`} />
                <span className="font-semibold text-slate-700">
                  {turn.speakerId.replace('SPK-', 'H')}
                </span>
                <span>
                  {formatSecondsMmSs(turn.startSec)} ({turn.medianPitchHz}Hz)
                </span>
              </button>
            );
          })}
          {acoustic.timeline.length > 10 && (
            <span className="text-slate-400">
              외 {acoustic.timeline.length - 10}구간
            </span>
          )}
        </div>
      )}
    </section>
  );
};
