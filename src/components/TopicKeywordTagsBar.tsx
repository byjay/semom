import React, { useMemo, useState } from 'react';
import { Hash, Plus, RotateCcw, X } from 'lucide-react';
import type { MeetingMemo } from '../types/meeting';
import {
  extractTopicKeywords,
  normalizeKeywordLabel,
} from '../utils/topicKeywordLogic';

interface TopicKeywordTagsBarProps {
  memo: MeetingMemo;
  activeKeyword: string | null;
  onSelectKeyword: (keyword: string | null) => void;
  onAddKeyword: (keyword: string) => void;
  onRemoveKeyword: (keyword: string) => void;
  onResetKeywords: () => void;
}

export const TopicKeywordTagsBar: React.FC<TopicKeywordTagsBarProps> = ({
  memo,
  activeKeyword,
  onSelectKeyword,
  onAddKeyword,
  onRemoveKeyword,
  onResetKeywords,
}) => {
  const [isAdding, setIsAdding] = useState(false);
  const [draftKeyword, setDraftKeyword] = useState('');

  const keywords = useMemo(
    () => extractTopicKeywords(memo, { maxTags: 8 }),
    [memo]
  );

  const hasCustomOrSuppressed =
    (memo.suppressedTopicKeywords?.length || 0) > 0 ||
    (memo.topicKeywords?.length || 0) > 0;

  const handleSubmitNewKeyword = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeKeywordLabel(draftKeyword);
    if (cleaned.length < 2) return;
    onAddKeyword(cleaned);
    setDraftKeyword('');
    setIsAdding(false);
  };

  return (
    <section
      data-testid="topic-keyword-tags-bar"
      aria-label="회의록 주요 토픽 키워드"
      className="no-print rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Hash className="h-3.5 w-3.5 text-blue-700 shrink-0" strokeWidth={2.2} />
          <h2 className="text-xs font-bold text-slate-900 truncate">
            주요 토픽 키워드
          </h2>
          {keywords.length > 0 && (
            <span className="font-mono text-[10px] font-semibold text-slate-500 tabular-nums shrink-0">
              {keywords.length}개
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hasCustomOrSuppressed && (
            <button
              type="button"
              data-testid="topic-keyword-reset-btn"
              onClick={() => {
                onSelectKeyword(null);
                onResetKeywords();
              }}
              title="현재 회의 내용 기준으로 키워드 자동 재추출"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              재추출
            </button>
          )}
          <button
            type="button"
            data-testid="topic-keyword-add-toggle-btn"
            onClick={() => setIsAdding((prev) => !prev)}
            className="inline-flex h-6 items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="h-3 w-3 text-blue-700" />
            태그
          </button>
        </div>
      </div>

      {isAdding && (
        <form
          onSubmit={handleSubmitNewKeyword}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={draftKeyword}
            onChange={(e) => setDraftKeyword(e.target.value)}
            aria-label="새 토픽 키워드 입력"
            placeholder="토픽 키워드 입력 (2자 이상)"
            maxLength={28}
            autoFocus
            className="flex-1 min-w-0 h-7 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={normalizeKeywordLabel(draftKeyword).length < 2}
            className="h-7 rounded-lg bg-blue-700 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            추가
          </button>
          <button
            type="button"
            onClick={() => {
              setIsAdding(false);
              setDraftKeyword('');
            }}
            className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            취소
          </button>
        </form>
      )}

      {keywords.length === 0 ? (
        <p className="text-[11px] text-slate-400 leading-relaxed">
          회의 내용·녹음을 입력하거나 분석하면 주요 토픽 키워드 태그가 자동 추출됩니다.
        </p>
      ) : (
        <div
          data-testid="topic-keyword-tag-list"
          className="flex flex-wrap items-center gap-1.5"
        >
          {keywords.map((item, idx) => {
            const isActive =
              Boolean(activeKeyword) &&
              normalizeKeywordLabel(activeKeyword!).toLowerCase() ===
                item.keyword.toLowerCase();
            const isPrimary = idx === 0 || item.source === 'ai' || item.source === 'custom';

            const wrapperTone = isActive
              ? 'border-blue-700 bg-blue-700 text-white'
              : isPrimary
                ? 'border-blue-200 bg-blue-50/75 text-blue-800 hover:border-blue-300 hover:bg-blue-100/70'
                : 'border-slate-200 bg-slate-100/80 text-slate-800 hover:border-slate-300 hover:bg-slate-100';

            return (
              <div
                key={item.keyword.toLowerCase()}
                className={`inline-flex items-center rounded-lg border text-[11px] font-semibold transition-colors max-w-full ${wrapperTone}`}
              >
                <button
                  type="button"
                  data-testid="topic-keyword-tag"
                  aria-pressed={isActive}
                  onClick={() => onSelectKeyword(isActive ? null : item.keyword)}
                  className="inline-flex items-center gap-0.5 pl-2 pr-1 py-1 text-left truncate max-w-[180px] focus:outline-none focus-visible:underline"
                >
                  <span className={isActive ? 'text-blue-100' : 'text-blue-600'}>
                    #
                  </span>
                  <span className="truncate">{item.keyword}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isActive) onSelectKeyword(null);
                    onRemoveKeyword(item.keyword);
                  }}
                  aria-label={`${item.keyword} 키워드 삭제`}
                  className={`inline-flex items-center justify-center pr-1.5 pl-0.5 py-1 rounded-r-lg transition-colors ${
                    isActive
                      ? 'text-blue-100 hover:text-white'
                      : 'text-slate-400 hover:text-slate-700'
                  }`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {activeKeyword && (
        <div
          data-testid="topic-keyword-active-filter"
          className="flex items-center justify-between gap-2 rounded-lg bg-blue-50/80 border border-blue-200 px-2.5 py-1 text-[11px] text-blue-900"
        >
          <span className="truncate">
            <strong className="font-bold">#{activeKeyword}</strong> 관련 발화·안건 강조 중
          </span>
          <button
            type="button"
            onClick={() => onSelectKeyword(null)}
            className="font-semibold text-blue-700 hover:underline shrink-0"
          >
            해제
          </button>
        </div>
      )}
    </section>
  );
};
