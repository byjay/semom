import React, { useMemo } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
} from 'lucide-react';
import type { TranscriptTurn } from '../types/meeting';
import {
  buildFallbackWaveformPeaks,
  formatSecondsToTimestamp,
  parseTimestampToSeconds,
} from '../utils/transcriptSyncLogic';

interface SyncedAudioBarProps {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  audioUrl: string | null;
  audioLabel?: string | null;
  waveformPeaks: number[] | null;
  transcript: TranscriptTurn[];
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  playbackRate: number;
  autoScroll: boolean;
  activeTurn: TranscriptTurn | null;
  onTogglePlay: () => void;
  onSeekSeconds: (seconds: number, autoPlay?: boolean) => void;
  onCyclePlaybackRate: () => void;
  onToggleAutoScroll: () => void;
  onTimeUpdate: () => void;
  onLoadedMetadata: () => void;
  onEnded: () => void;
  onPlayStateChange: (playing: boolean) => void;
}

export const SyncedAudioBar: React.FC<SyncedAudioBarProps> = ({
  audioRef,
  audioUrl,
  audioLabel,
  waveformPeaks,
  transcript,
  currentTime,
  duration,
  isPlaying,
  playbackRate,
  autoScroll,
  activeTurn,
  onTogglePlay,
  onSeekSeconds,
  onCyclePlaybackRate,
  onToggleAutoScroll,
  onTimeUpdate,
  onLoadedMetadata,
  onEnded,
  onPlayStateChange,
}) => {
  const effectiveDuration = useMemo(() => {
    if (Number.isFinite(duration) && duration > 0) return duration;
    if (transcript.length === 0) return 60;
    const lastSec = parseTimestampToSeconds(
      transcript[transcript.length - 1]?.timestamp
    );
    return Math.max(15, (lastSec >= 0 ? lastSec : transcript.length * 12) + 12);
  }, [duration, transcript]);

  const bars = useMemo(() => {
    if (waveformPeaks && waveformPeaks.length > 0) return waveformPeaks;
    return buildFallbackWaveformPeaks(transcript, 56);
  }, [waveformPeaks, transcript]);

  const progressRatio =
    effectiveDuration > 0
      ? Math.min(1, Math.max(0, currentTime / effectiveDuration))
      : 0;

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeekSeconds(ratio * effectiveDuration, Boolean(audioUrl));
  };

  return (
    <div
      data-testid="synced-audio-player"
      className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 space-y-2.5"
    >
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          preload="metadata"
          onTimeUpdate={onTimeUpdate}
          onLoadedMetadata={onLoadedMetadata}
          onEnded={onEnded}
          onPlay={() => onPlayStateChange(true)}
          onPause={() => onPlayStateChange(false)}
          className="hidden"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            disabled={!audioUrl && transcript.length === 0}
            aria-label={isPlaying ? '음성 일시정지' : '음성 재생'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-40 transition-colors shrink-0"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5 ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSeekSeconds(Math.max(0, currentTime - 5), Boolean(audioUrl))}
            disabled={transcript.length === 0 && !audioUrl}
            aria-label="5초 뒤로 이동"
            className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
          >
            <RotateCcw className="h-3 w-3" />
            <span className="font-mono tabular-nums">5s</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onSeekSeconds(
                Math.min(effectiveDuration, currentTime + 5),
                Boolean(audioUrl)
              )
            }
            disabled={transcript.length === 0 && !audioUrl}
            aria-label="5초 앞으로 이동"
            className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
          >
            <RotateCw className="h-3 w-3" />
            <span className="font-mono tabular-nums">5s</span>
          </button>

          <button
            type="button"
            onClick={onCyclePlaybackRate}
            aria-label="재생 속도 변경"
            className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-mono font-semibold text-slate-800 hover:bg-slate-100 tabular-nums whitespace-nowrap"
          >
            {playbackRate}x
          </button>
        </div>

        <div className="flex items-center gap-2.5 text-[11px] min-w-0">
          {activeTurn && (
            <span className="truncate max-w-[180px] font-medium text-slate-700">
              {activeTurn.speakerName}
              {activeTurn.company && activeTurn.company !== '미지정'
                ? ` · ${activeTurn.company}`
                : ''}
            </span>
          )}
          <span
            data-testid="synced-audio-timecode"
            className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap shrink-0"
          >
            {formatSecondsToTimestamp(currentTime)} /{' '}
            {formatSecondsToTimestamp(effectiveDuration)}
          </span>
          <button
            type="button"
            onClick={onToggleAutoScroll}
            aria-pressed={autoScroll}
            className={`inline-flex h-7 items-center rounded-lg border px-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              autoScroll
                ? 'border-blue-300 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800'
            }`}
          >
            자동 추적 {autoScroll ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {/* Interactive Waveform Scrubber */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="음성 타임라인 탐색"
        aria-valuemin={0}
        aria-valuemax={Math.round(effectiveDuration)}
        aria-valuenow={Math.round(currentTime)}
        onClick={handleWaveformClick}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            onSeekSeconds(Math.min(effectiveDuration, currentTime + 5), false);
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onSeekSeconds(Math.max(0, currentTime - 5), false);
          }
        }}
        className="flex h-8 items-end gap-[2px] rounded-lg border border-slate-200 bg-white px-2 py-1.5 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        {bars.map((amp, idx) => {
          const barRatio = (idx + 0.5) / bars.length;
          const played = barRatio <= progressRatio;
          const pct = Math.round(Math.min(100, Math.max(18, amp * 100)));
          return (
            <span
              key={idx}
              style={{ height: `${pct}%` }}
              className={`flex-1 rounded-xs transition-colors ${
                played ? 'bg-blue-700' : 'bg-slate-200'
              }`}
            />
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <div className="flex items-center gap-1.5 min-w-0">
          <Volume2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          <span className="truncate">
            {audioUrl
              ? audioLabel || '원본 회의 음성 연결됨 · 요약/발화 클릭 시 해당 시점 즉시 재생'
              : '타임라인 시점 동기화 모드 · 오른쪽 요약이나 발화를 클릭하면 해당 시점으로 즉시 이동합니다'}
          </span>
        </div>
      </div>
    </div>
  );
};
