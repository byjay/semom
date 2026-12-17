import React from 'react';
import {
  AlertTriangle,
  AudioLines,
  Check,
  CloudUpload,
  Layers,
  Loader2,
  Mic,
  Minus,
} from 'lucide-react';
import type {
  OneStopPipelineTrackerState,
  OneStopStepId,
  OneStopStepStatus,
} from '../utils/oneStopPipelineTracker';

interface OneStopPipelineTrackerProps {
  tracker: OneStopPipelineTrackerState;
}

function StepBaseIcon({
  stepId,
  className,
}: {
  stepId: OneStopStepId;
  className?: string;
}) {
  switch (stepId) {
    case 'audio-processing':
      return <AudioLines className={className} />;
    case 'transcription':
      return <Mic className={className} />;
    case 'analysis':
      return <Layers className={className} />;
    case 'sgw-sync':
      return <CloudUpload className={className} />;
  }
}

function AnimatedStepStatusIcon({
  stepId,
  status,
}: {
  stepId: OneStopStepId;
  status: OneStopStepStatus;
}) {
  if (status === 'completed') {
    return (
      <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs transition-transform duration-300 scale-100">
        <Check className="h-4 w-4 stroke-[2.5]" />
      </div>
    );
  }

  if (status === 'active') {
    return (
      <div className="relative flex h-8 w-8 items-center justify-center">
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-blue-500/25 animate-ping"
        />
        <span
          aria-hidden="true"
          className="absolute -inset-0.5 rounded-full border-2 border-blue-500/40 animate-pulse"
        />
        <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-blue-700 text-white shadow-sm">
          {stepId === 'audio-processing' ? (
            <AudioLines className="h-4 w-4 animate-pulse" />
          ) : stepId === 'transcription' ? (
            <Mic className="h-4 w-4 animate-bounce" />
          ) : stepId === 'analysis' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CloudUpload className="h-4 w-4 animate-bounce" />
          )}
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-white shadow-xs animate-pulse">
        <AlertTriangle className="h-4 w-4" />
      </div>
    );
  }

  if (status === 'skipped') {
    return (
      <div className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-slate-400">
        <Minus className="h-3.5 w-3.5" />
      </div>
    );
  }

  return (
    <div className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400">
      <StepBaseIcon stepId={stepId} className="h-3.5 w-3.5" />
    </div>
  );
}

export const OneStopPipelineTracker: React.FC<OneStopPipelineTrackerProps> = ({
  tracker,
}) => {
  const isRunning =
    tracker.stage === 'audio-processing' ||
    tracker.stage === 'transcription' ||
    tracker.stage === 'analysis' ||
    tracker.stage === 'sgw-sync';

  const containerTone =
    tracker.stage === 'error'
      ? 'border-red-200 bg-red-50/40'
      : tracker.stage === 'completed'
        ? 'border-emerald-200 bg-emerald-50/40'
        : isRunning
          ? 'border-blue-300 bg-blue-50/40'
          : 'border-slate-200 bg-white';

  const barTone =
    tracker.stage === 'error'
      ? 'bg-red-500'
      : tracker.stage === 'completed'
        ? 'bg-emerald-600'
        : 'bg-blue-700';

  return (
    <section
      aria-label="원스톱 파이프라인 진행 현황"
      data-testid="one-stop-pipeline-tracker"
      data-pipeline-stage={tracker.stage}
      className={`rounded-xl border p-3 space-y-2.5 text-xs transition-colors duration-300 ${containerTone}`}
    >
      {/* Top Header + Progress % */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isRunning && (
            <Loader2 className="h-3.5 w-3.5 text-blue-700 animate-spin shrink-0" />
          )}
          <span
            data-testid="pipeline-tracker-headline"
            className={`text-[11px] font-bold truncate ${
              tracker.stage === 'error'
                ? 'text-red-900'
                : tracker.stage === 'completed'
                  ? 'text-emerald-950'
                  : isRunning
                    ? 'text-blue-950'
                    : 'text-slate-800'
            }`}
          >
            {tracker.headline}
          </span>
        </div>

        <span
          data-testid="pipeline-tracker-percent"
          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold tabular-nums shrink-0 whitespace-nowrap ${
            tracker.stage === 'error'
              ? 'bg-red-100 text-red-800'
              : tracker.stage === 'completed'
                ? 'bg-emerald-100 text-emerald-800'
                : isRunning
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-slate-100 text-slate-600'
          }`}
        >
          {tracker.overallPercent}%
        </span>
      </div>

      {/* Smooth Overall Progress Bar */}
      <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ease-out ${barTone} ${
            isRunning ? 'animate-pulse' : ''
          }`}
          style={{ width: `${Math.max(tracker.stage === 'idle' ? 0 : 6, tracker.overallPercent)}%` }}
        />
      </div>

      {/* 4-Step Horizontal Stepper with Connectors */}
      <div className="grid grid-cols-4 gap-1 pt-0.5">
        {tracker.steps.map((step, idx) => {
          const prevStep = idx > 0 ? tracker.steps[idx - 1] : null;
          const leftLineActive =
            prevStep &&
            (prevStep.status === 'completed' || prevStep.status === 'skipped') &&
            step.status !== 'pending';
          const rightLineCompleted =
            step.status === 'completed' || step.status === 'skipped';

          return (
            <div
              key={step.id}
              data-testid={`pipeline-step-${step.id}`}
              data-step-status={step.status}
              className="relative flex flex-col items-center text-center min-w-0"
            >
              {/* Left Connector */}
              {idx > 0 && (
                <div
                  aria-hidden="true"
                  className={`absolute top-4 right-1/2 left-0 h-0.5 transition-colors duration-300 ${
                    leftLineActive ? 'bg-emerald-500' : 'bg-slate-200'
                  }`}
                />
              )}
              {/* Right Connector */}
              {idx < tracker.steps.length - 1 && (
                <div
                  aria-hidden="true"
                  className={`absolute top-4 left-1/2 right-0 h-0.5 transition-colors duration-300 ${
                    rightLineCompleted ? 'bg-emerald-500' : 'bg-slate-200'
                  }`}
                />
              )}

              <div className="relative z-10">
                <AnimatedStepStatusIcon stepId={step.id} status={step.status} />
              </div>

              <span
                className={`mt-1.5 text-[10px] font-bold leading-tight whitespace-nowrap truncate max-w-full ${
                  step.status === 'active'
                    ? 'text-blue-800'
                    : step.status === 'completed'
                      ? 'text-emerald-800'
                      : step.status === 'error'
                        ? 'text-red-700'
                        : step.status === 'skipped'
                          ? 'text-slate-400'
                          : 'text-slate-600'
                }`}
              >
                {step.shortLabel}
              </span>
              <span
                className={`mt-0.5 text-[9px] leading-tight truncate max-w-full tabular-nums ${
                  step.status === 'active'
                    ? 'text-blue-700 font-medium'
                    : step.status === 'error'
                      ? 'text-red-600 font-medium'
                      : 'text-slate-500'
                }`}
              >
                {step.detail}
              </span>
            </div>
          );
        })}
      </div>

      {/* Live Step Sub-Detail Line */}
      <p
        data-testid="pipeline-tracker-detail"
        className={`text-[10px] leading-snug px-2 py-1 rounded-lg border break-words ${
          tracker.stage === 'error'
            ? 'border-red-200 bg-white/80 text-red-700'
            : tracker.stage === 'completed'
              ? 'border-emerald-200/80 bg-white/80 text-emerald-800'
              : isRunning
                ? 'border-blue-200/80 bg-white/90 text-blue-800'
                : 'border-slate-100 bg-slate-50/80 text-slate-500'
        }`}
      >
        {tracker.detailText}
      </p>
    </section>
  );
};
