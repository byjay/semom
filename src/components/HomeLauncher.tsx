import React, { useRef, useState } from 'react';
import {
  AppIconAnalyze,
  AppIconLauncherArchive,
  AppIconLauncherCalendar,
  AppIconLauncherCardOcr,
  AppIconLauncherMom,
  AppIconLauncherTodo,
  AppIconRecord,
  AppIconUploadAudio,
} from './SgwIcons';

export type LauncherActionId =
  | 'record'
  | 'studio'
  | 'speakers'
  | 'mom'
  | 'calendar'
  | 'todos'
  | 'archive'
  | 'business-card'
  | 'email';

interface HomeLauncherProps {
  onSelectAction: (action: LauncherActionId) => void;
  onDropAudioFile?: (file: File) => void;
  counts?: {
    meetings: number;
    pendingTodos: number;
    schedules: number;
    directory: number;
    attendees: number;
  };
}

export const HomeLauncher: React.FC<HomeLauncherProps> = ({
  onSelectAction,
  onDropAudioFile,
  counts,
}) => {
  const [isDragOverAudio, setIsDragOverAudio] = useState(false);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const handleDragOver = (e: React.DragEvent) => {
    if (!onDropAudioFile) return;
    e.preventDefault();
    if (!isDragOverAudio) setIsDragOverAudio(true);
  };

  const handleDragLeave = () => {
    if (isDragOverAudio) setIsDragOverAudio(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!onDropAudioFile) return;
    e.preventDefault();
    setIsDragOverAudio(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onDropAudioFile(file);
    }
  };

  const handleFileChange = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (file && onDropAudioFile) {
      onDropAudioFile(file);
    }
    ev.target.value = '';
  };

  const quickMenus: Array<{
    id: Exclude<LauncherActionId, 'record' | 'studio' | 'business-card' | 'speakers' | 'email'>;
    label: string;
    count?: number;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'mom',
      label: 'MOM',
      icon: AppIconLauncherMom,
    },
    {
      id: 'calendar',
      label: '일정',
      count: counts?.schedules,
      icon: AppIconLauncherCalendar,
    },
    {
      id: 'todos',
      label: '할일',
      count: counts?.pendingTodos,
      icon: AppIconLauncherTodo,
    },
    {
      id: 'archive',
      label: 'SGW함',
      count: counts?.meetings,
      icon: AppIconLauncherArchive,
    },
  ];

  return (
    <section
      data-testid="home-icon-launcher"
      aria-label="SGW 핵심 작업 메뉴"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`py-2 rounded-2xl transition-colors ${
        isDragOverAudio ? 'bg-blue-50/70 ring-2 ring-blue-400 ring-dashed' : ''
      }`}
    >
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,video/*,.m4a,.m4b,.m4v,.mp3,.mp4,.wav,.wave,.webm,.weba,.ogg,.oga,.opus,.spx,.aac,.adts,.flac,.aiff,.aif,.wma,.amr,.awb,.3gp,.3g2,.caf,.alac,.ac3,.dts,.mov,.mkv,.mka,.avi,.ts,.mts,.wmv,.flv"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="space-y-4">
        <div className="px-0.5">
          <h1 className="text-lg font-extrabold text-slate-950 tracking-tight">
            SGW 회의록
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            녹음 또는 파일 선택 한 번으로 회의록·할일 자동 완성
          </p>
        </div>

        {/* Clean 2x2 Primary Actions */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            data-testid="launcher-icon-record"
            onClick={() => onSelectAction('record')}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-white px-3 py-5 text-center shadow-xs transition-all hover:border-blue-400 hover:bg-blue-50/35 active:scale-[0.98]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-700 text-white">
              <AppIconRecord className="h-5 w-5" />
            </span>
            <div>
              <div className="text-sm font-bold text-slate-950">녹음</div>
              <div className="text-[11px] text-slate-500">실시간 마이크</div>
            </div>
          </button>

          <button
            type="button"
            data-testid="launcher-icon-upload-audio"
            onClick={() => audioInputRef.current?.click()}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-5 text-center shadow-xs transition-all hover:border-blue-400 hover:bg-blue-50/25 active:scale-[0.98]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 border border-slate-200">
              <AppIconUploadAudio className="h-5 w-5" />
            </span>
            <div>
              <div className="text-sm font-bold text-slate-950">파일 올리기</div>
              <div className="text-[11px] text-slate-500">모든 음성·영상</div>
            </div>
          </button>

          <button
            type="button"
            data-testid="launcher-icon-studio"
            onClick={() => onSelectAction('studio')}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-5 text-center shadow-xs transition-all hover:border-blue-400 hover:bg-blue-50/25 active:scale-[0.98]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white">
              <AppIconAnalyze className="h-5 w-5" />
            </span>
            <div>
              <div className="text-sm font-bold text-slate-950">AI 분석</div>
              <div className="text-[11px] text-slate-500">요약 · MOM 작성</div>
            </div>
          </button>

          <button
            type="button"
            data-testid="launcher-icon-business-card"
            onClick={() => onSelectAction('business-card')}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-5 text-center shadow-xs transition-all hover:border-blue-400 hover:bg-blue-50/25 active:scale-[0.98]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-50 border border-slate-200">
              <AppIconLauncherCardOcr className="h-8 w-8" />
            </span>
            <div>
              <div className="text-sm font-bold text-slate-950">명함 스캔</div>
              <div className="text-[11px] text-slate-500">bmail 자동등록</div>
            </div>
          </button>
        </div>

        {/* Ultra-Simple 4-Item Quick Menu Strip */}
        <div
          data-testid="home-secondary-tools"
          className="grid grid-cols-4 gap-2 pt-1"
        >
          {quickMenus.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`launcher-icon-${item.id}`}
                onClick={() => onSelectAction(item.id)}
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-3 px-1.5 text-center hover:border-blue-300 hover:bg-blue-50/40 active:scale-[0.98] transition-all"
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="text-[11px] font-semibold text-slate-800 truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};
