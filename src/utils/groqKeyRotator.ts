import type { VoiceAcousticAnalysis } from '../types/meeting.ts';
import { formatSecondsMmSs } from './voiceAcousticDiarizer.ts';

export const GROQ_MAX_SLOTS = 5;
export const DEFAULT_PARALLEL_CONCURRENCY = 2;

export type GroqSlotHealthStatus =
  | 'ready'
  | 'cooldown'
  | 'auth_error'
  | 'error'
  | 'unconfigured';

export interface GroqSlotPublicStatus {
  slotIndex: number; // 1..5
  envName: string; // e.g. GROQ_API_KEY_1
  configured: boolean;
  status: GroqSlotHealthStatus;
  cooldownRemainingSec: number;
  requestsUsed: number;
  successCount: number;
  failureCount: number;
  lastUsedAt?: string;
  lastStatusCode?: number;
  lastError?: string;
}

export interface GroqRotationSnapshot {
  totalSlots: number;
  configuredCount: number;
  activeHealthyCount: number;
  parallelBatchSize: number;
  nextCursorSlot: number;
  slots: GroqSlotPublicStatus[];
}

interface InternalGroqSlot {
  slotIndex: number;
  envName: string;
  apiKey: string | null;
  status: GroqSlotHealthStatus;
  cooldownUntil: number;
  requestsUsed: number;
  successCount: number;
  failureCount: number;
  consecutiveErrors: number;
  lastUsedAt?: string;
  lastStatusCode?: number;
  lastError?: string;
}

function isPlaceholderKey(val?: string | null): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return /^(MY_GROQ_API_KEY|YOUR_GROQ_API_KEY|gsk_placeholder|changeme|placeholder)/i.test(
    trimmed
  );
}

/**
 * Loads up to 5 Groq API keys from server environment variables:
 * GROQ_API_KEY_1 .. GROQ_API_KEY_5, plus optional GROQ_API_KEYS (comma/newline list) and GROQ_API_KEY.
 */
export function loadGroqKeysFromEnv(
  env: Record<string, string | undefined> = process.env
): Array<{ slotIndex: number; envName: string; apiKey: string | null }> {
  const seenKeys = new Set<string>();
  const slots: Array<{ slotIndex: number; envName: string; apiKey: string | null }> = [];

  for (let i = 1; i <= GROQ_MAX_SLOTS; i += 1) {
    const envName = `GROQ_API_KEY_${i}`;
    const raw = env[envName];
    const clean = !isPlaceholderKey(raw) ? raw!.trim() : null;
    if (clean && !seenKeys.has(clean)) {
      seenKeys.add(clean);
      slots.push({ slotIndex: i, envName, apiKey: clean });
    } else {
      slots.push({ slotIndex: i, envName, apiKey: null });
    }
  }

  // Fill any empty slots from GROQ_API_KEYS (comma/semicolon/newline separated) or GROQ_API_KEY
  const extraPool: string[] = [];
  if (env.GROQ_API_KEYS) {
    for (const part of env.GROQ_API_KEYS.split(/[\s,;]+/)) {
      if (!isPlaceholderKey(part)) extraPool.push(part.trim());
    }
  }
  if (env.GROQ_API_KEY && !isPlaceholderKey(env.GROQ_API_KEY)) {
    extraPool.push(env.GROQ_API_KEY.trim());
  }

  for (const extraKey of extraPool) {
    if (seenKeys.has(extraKey)) continue;
    const emptySlot = slots.find((s) => s.apiKey === null);
    if (!emptySlot) break;
    seenKeys.add(extraKey);
    emptySlot.apiKey = extraKey;
  }

  return slots;
}

export class GroqHttpError extends Error {
  statusCode: number;
  retryAfterSec?: number;

  constructor(message: string, statusCode: number, retryAfterSec?: number) {
    super(message);
    this.name = 'GroqHttpError';
    this.statusCode = statusCode;
    this.retryAfterSec = retryAfterSec;
  }
}

function shouldRotateToNextSlot(err: unknown): {
  rotate: boolean;
  statusCode?: number;
  retryAfterSec?: number;
  message: string;
} {
  if (err instanceof GroqHttpError) {
    const code = err.statusCode;
    const rotate =
      code === 429 ||
      code === 401 ||
      code === 403 ||
      code === 408 ||
      code >= 500;
    return {
      rotate,
      statusCode: code,
      retryAfterSec: err.retryAfterSec,
      message: err.message,
    };
  }
  const msg = err instanceof Error ? err.message : String(err || 'Unknown Groq error');
  const isNetworkOrRateLimit =
    /\b(429|401|403|408|500|502|503|504|rate limit|quota|timeout|fetch failed|ECONNRESET|ETIMEDOUT)\b/i.test(
      msg
    );
  return {
    rotate: isNetworkOrRateLimit,
    message: msg,
  };
}

export class GroqKeyRotator {
  private slots: InternalGroqSlot[];
  private cursor = 0;

  constructor(env: Record<string, string | undefined> = process.env) {
    const loaded = loadGroqKeysFromEnv(env);
    this.slots = loaded.map((item) => ({
      slotIndex: item.slotIndex,
      envName: item.envName,
      apiKey: item.apiKey,
      status: item.apiKey ? 'ready' : 'unconfigured',
      cooldownUntil: 0,
      requestsUsed: 0,
      successCount: 0,
      failureCount: 0,
      consecutiveErrors: 0,
    }));
  }

  refreshFromEnv(env: Record<string, string | undefined> = process.env): void {
    const loaded = loadGroqKeysFromEnv(env);
    for (let i = 0; i < loaded.length; i += 1) {
      const next = loaded[i];
      const existing = this.slots[i];
      if (!existing) continue;
      if (existing.apiKey !== next.apiKey) {
        existing.apiKey = next.apiKey;
        existing.status = next.apiKey ? 'ready' : 'unconfigured';
        existing.cooldownUntil = 0;
        existing.consecutiveErrors = 0;
        existing.lastError = undefined;
      }
    }
  }

  hasConfiguredKeys(): boolean {
    return this.slots.some((s) => Boolean(s.apiKey));
  }

  getConfiguredCount(): number {
    return this.slots.filter((s) => Boolean(s.apiKey)).length;
  }

  /**
   * Atomically picks the next healthy Groq API slot in circular round-robin order.
   * Safe for concurrent parallel workers (advances cursor immediately on selection).
   */
  acquireSlot(
    nowMs: number = Date.now(),
    excludedSlotIndices?: Set<number>
  ): {
    slotIndex: number;
    envName: string;
    apiKey: string;
    waitMs: number;
  } | null {
    const configured = this.slots.filter((s) => Boolean(s.apiKey));
    if (configured.length === 0) return null;

    // 1. Round-robin search for a ready, unexcluded slot
    for (let step = 0; step < this.slots.length; step += 1) {
      const idx = (this.cursor + step) % this.slots.length;
      const candidate = this.slots[idx];
      if (!candidate.apiKey) continue;
      if (excludedSlotIndices?.has(candidate.slotIndex)) continue;

      if (candidate.cooldownUntil <= nowMs) {
        candidate.status = 'ready';
        candidate.cooldownUntil = 0;
        candidate.requestsUsed += 1;
        candidate.lastUsedAt = new Date(nowMs).toISOString();
        this.cursor = (idx + 1) % this.slots.length;
        return {
          slotIndex: candidate.slotIndex,
          envName: candidate.envName,
          apiKey: candidate.apiKey,
          waitMs: 0,
        };
      }
    }

    // 2. Fallback: pick unexcluded configured slot whose cooldown expires soonest
    const pool = configured.filter(
      (s) => !excludedSlotIndices?.has(s.slotIndex)
    );
    const candidates = pool.length > 0 ? pool : configured;
    const sorted = [...candidates].sort((a, b) => {
      // Avoid permanently failing auth_error keys if non-auth cooldown exists
      if (a.status === 'auth_error' && b.status !== 'auth_error') return 1;
      if (b.status === 'auth_error' && a.status !== 'auth_error') return -1;
      return a.cooldownUntil - b.cooldownUntil;
    });
    const best = sorted[0];
    if (!best || !best.apiKey) return null;
    best.requestsUsed += 1;
    best.lastUsedAt = new Date(nowMs).toISOString();
    const slotArrayIdx = this.slots.findIndex((s) => s.slotIndex === best.slotIndex);
    if (slotArrayIdx >= 0) {
      this.cursor = (slotArrayIdx + 1) % this.slots.length;
    }
    return {
      slotIndex: best.slotIndex,
      envName: best.envName,
      apiKey: best.apiKey,
      waitMs: Math.max(0, best.cooldownUntil - nowMs),
    };
  }

  reportSuccess(slotIndex: number, nowMs: number = Date.now()): void {
    const slot = this.slots.find((s) => s.slotIndex === slotIndex);
    if (!slot || !slot.apiKey) return;
    slot.successCount += 1;
    slot.consecutiveErrors = 0;
    slot.status = 'ready';
    slot.cooldownUntil = 0;
    slot.lastError = undefined;
    slot.lastStatusCode = 200;
    slot.lastUsedAt = new Date(nowMs).toISOString();
  }

  reportFailure(
    slotIndex: number,
    info: { statusCode?: number; retryAfterSec?: number; message?: string },
    nowMs: number = Date.now()
  ): void {
    const slot = this.slots.find((s) => s.slotIndex === slotIndex);
    if (!slot || !slot.apiKey) return;
    slot.failureCount += 1;
    slot.consecutiveErrors += 1;
    slot.lastStatusCode = info.statusCode;
    slot.lastError = (info.message || 'Groq API error').slice(0, 160);
    slot.lastUsedAt = new Date(nowMs).toISOString();

    if (info.statusCode === 401 || info.statusCode === 403) {
      slot.status = 'auth_error';
      slot.cooldownUntil = nowMs + 15 * 60_000;
    } else if (info.statusCode === 429) {
      const waitSec = Math.max(15, Math.min(300, info.retryAfterSec || 60));
      slot.status = 'cooldown';
      slot.cooldownUntil = nowMs + waitSec * 1000;
    } else {
      const backoffMs = Math.min(60_000, 10_000 * slot.consecutiveErrors);
      slot.status = 'error';
      slot.cooldownUntil = nowMs + backoffMs;
    }
  }

  getSnapshot(nowMs: number = Date.now()): GroqRotationSnapshot {
    const slots: GroqSlotPublicStatus[] = this.slots.map((s) => {
      let effectiveStatus = s.status;
      if (s.apiKey && s.cooldownUntil > 0 && s.cooldownUntil <= nowMs) {
        effectiveStatus = 'ready';
      }
      const remainingSec =
        s.apiKey && s.cooldownUntil > nowMs
          ? Math.ceil((s.cooldownUntil - nowMs) / 1000)
          : 0;
      return {
        slotIndex: s.slotIndex,
        envName: s.envName,
        configured: Boolean(s.apiKey),
        status: effectiveStatus,
        cooldownRemainingSec: remainingSec,
        requestsUsed: s.requestsUsed,
        successCount: s.successCount,
        failureCount: s.failureCount,
        lastUsedAt: s.lastUsedAt,
        lastStatusCode: s.lastStatusCode,
        lastError: s.lastError,
      };
    });

    return {
      totalSlots: GROQ_MAX_SLOTS,
      configuredCount: slots.filter((s) => s.configured).length,
      activeHealthyCount: slots.filter(
        (s) => s.configured && s.status === 'ready'
      ).length,
      parallelBatchSize: DEFAULT_PARALLEL_CONCURRENCY,
      nextCursorSlot: this.slots[this.cursor]?.slotIndex || 1,
      slots,
    };
  }

  async executeWithRotation<T>(
    fn: (apiKey: string, slot: { slotIndex: number; envName: string }) => Promise<T>,
    options?: { maxAttempts?: number; waitFn?: (ms: number) => Promise<void> }
  ): Promise<{ result: T; slotIndex: number; envName: string }> {
    const configuredCount = this.getConfiguredCount();
    if (configuredCount === 0) {
      throw new Error(
        'GROQ_API_KEY_1~5 환경 변수가 설정되지 않았습니다. Settings > Secrets 패널에서 Groq API 키를 등록해 주세요.'
      );
    }

    const maxAttempts = Math.max(1, options?.maxAttempts ?? configuredCount);
    const triedSlots = new Set<number>();
    const waitFn =
      options?.waitFn ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const acquired = this.acquireSlot(Date.now(), triedSlots);
      if (!acquired) break;

      if (acquired.waitMs > 0) {
        if (acquired.waitMs <= 3500) {
          await waitFn(acquired.waitMs);
        } else {
          const waitSec = Math.ceil(acquired.waitMs / 1000);
          throw new Error(
            `모든 Groq API 키(${configuredCount}개)가 일시 요청 제한(쿨다운) 상태입니다. 약 ${waitSec}초 후 자동 복구됩니다.`
          );
        }
      }

      triedSlots.add(acquired.slotIndex);
      try {
        const result = await fn(acquired.apiKey, {
          slotIndex: acquired.slotIndex,
          envName: acquired.envName,
        });
        this.reportSuccess(acquired.slotIndex);
        return {
          result,
          slotIndex: acquired.slotIndex,
          envName: acquired.envName,
        };
      } catch (err) {
        lastErr = err;
        const verdict = shouldRotateToNextSlot(err);
        this.reportFailure(acquired.slotIndex, {
          statusCode: verdict.statusCode,
          retryAfterSec: verdict.retryAfterSec,
          message: verdict.message,
        });
        if (!verdict.rotate) {
          throw err;
        }
      }
    }

    throw lastErr instanceof Error
      ? lastErr
      : new Error('모든 Groq API 키 로테이션 시도가 실패했습니다.');
  }
}

/**
 * Executes async tasks in bounded parallel batches (default concurrency = 2),
 * preserving exact input order in the returned results array.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  });

  await Promise.all(runners);
  return results;
}

export interface WhisperSegmentLike {
  start?: number;
  end?: number;
  text?: string;
  avg_logprob?: number;
  no_speech_prob?: number;
  compression_ratio?: number;
}

const WHISPER_HALLUCINATION_PATTERNS: RegExp[] = [
  /^(?:시청\s*해?\s*주셔서\s*감사합니다|구독과\s*좋아요|좋아요와\s*구독|알림\s*설정)[.!?\s]*$/i,
  /^(?:mbc|kbs|sbs|ytn|jtbc|ebs)\s*(?:뉴스|기상|자막).*$/i,
  /^(?:자막\s*제공|번역\s*[:：]|한글\s*자막|배달의\s*민족|이\s*영상은).*$/i,
  /^(?:thank(?:s|\s+you)\s+for\s+watching|please\s+subscribe|subtitles\s+by|captions\s+by|amara\.org)[.!?\s]*$/i,
  /^(?:\.+|,+|…+|\?+|!+|\*+|음+|어+|아+|네+|예+)[.!?\s]*$/i,
];

/**
 * Strips bracketed timestamps and speaker descriptor prefixes from previousContext
 * before passing into Whisper `prompt`, avoiding timestamp/tag hallucination echoes.
 */
export function sanitizeWhisperPromptHint(raw?: string): string {
  if (!raw || !raw.trim()) return '';
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*\*{0,2}\[?\d{1,2}:\d{2}(?::\d{2})?\]?\*{0,2}\s*/g, '')
        .replace(/^(?:화자|speaker)\s*\d+\s*(?:\([^)]*\))?\s*[:：]\s*/i, '')
        .trim()
    )
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(-320);
}

/**
 * Filters Whisper verbose_json segments for silence hallucinations, extreme compression loops,
 * and boilerplate subtitle artifacts while preserving genuine short conversational replies.
 */
export function filterWhisperSegments(segments: WhisperSegmentLike[]): {
  kept: WhisperSegmentLike[];
  filteredCount: number;
} {
  const kept: WhisperSegmentLike[] = [];
  let filteredCount = 0;

  for (const seg of segments || []) {
    const text = typeof seg.text === 'string' ? seg.text.trim() : '';
    if (!text) continue;

    const noSpeech =
      typeof seg.no_speech_prob === 'number' && Number.isFinite(seg.no_speech_prob)
        ? seg.no_speech_prob
        : 0;
    const avgLogprob =
      typeof seg.avg_logprob === 'number' && Number.isFinite(seg.avg_logprob)
        ? seg.avg_logprob
        : 0;
    const compression =
      typeof seg.compression_ratio === 'number' &&
      Number.isFinite(seg.compression_ratio)
        ? seg.compression_ratio
        : 1;

    const isKnownBoilerplate = WHISPER_HALLUCINATION_PATTERNS.some((re) =>
      re.test(text)
    );
    const isSilenceHallucination =
      noSpeech >= 0.78 && avgLogprob <= -0.95 && text.length < 48;
    const isCompressionLoop = compression >= 2.65 && text.length >= 16;
    const isExtremeLowConfidence =
      noSpeech >= 0.88 || (avgLogprob <= -1.65 && text.length <= 24);

    if (
      isKnownBoilerplate ||
      isSilenceHallucination ||
      isCompressionLoop ||
      isExtremeLowConfidence
    ) {
      filteredCount += 1;
      continue;
    }

    kept.push({ ...seg, text });
  }

  return { kept, filteredCount };
}

/**
 * Maps Groq Whisper timestamped segments onto measured F0 acoustic speaker timeline
 * with hallucination filtering, proportional overlap voting, and micro-turn smoothing.
 */
export function alignWhisperSegmentsWithAcousticsDetailed(params: {
  segments?: WhisperSegmentLike[];
  fallbackText?: string;
  offsetSeconds?: number;
  acousticAnalysis?: VoiceAcousticAnalysis | null;
}): { text: string; filteredCount: number } {
  const offset = Math.max(0, Number(params.offsetSeconds || 0));
  const acoustic = params.acousticAnalysis;
  const { kept: filteredSegments, filteredCount } = filterWhisperSegments(
    params.segments || []
  );

  const lookupSpeakerMeta = (speakerId: string): string => {
    const profile = acoustic?.clusters.find(
      (c) => c.speakerId.toUpperCase() === speakerId.toUpperCase()
    );
    const numMatch = /(\d+)/.exec(speakerId);
    const spkNum = numMatch ? numMatch[1] : '1';
    if (!profile) return `화자 ${spkNum}`;
    return `화자 ${spkNum} (${profile.vocalRegister} · F0 ${profile.medianPitchHz}Hz)`;
  };

  const resolveSpeakerIdForSpan = (absStart: number, absEnd: number): string => {
    if (!acoustic || acoustic.timeline.length === 0) {
      return 'SPK-1';
    }
    const overlapBySpeaker = new Map<string, number>();

    for (const turn of acoustic.timeline) {
      const overlap =
        Math.min(absEnd, turn.endSec) - Math.max(absStart, turn.startSec);
      if (overlap > 0) {
        overlapBySpeaker.set(
          turn.speakerId,
          (overlapBySpeaker.get(turn.speakerId) || 0) + overlap
        );
      }
    }

    if (overlapBySpeaker.size > 0) {
      let bestId = acoustic.timeline[0].speakerId;
      let bestOverlap = -1;
      for (const [spkId, totalOv] of overlapBySpeaker.entries()) {
        if (totalOv > bestOverlap) {
          bestOverlap = totalOv;
          bestId = spkId;
        }
      }
      return bestId;
    }

    // Nearest timeline midpoint if Whisper segment sits in brief silence border
    const mid = (absStart + absEnd) / 2;
    let bestId = acoustic.timeline[0].speakerId;
    let minDist = Infinity;
    for (const turn of acoustic.timeline) {
      const turnMid = (turn.startSec + turn.endSec) / 2;
      const dist = Math.abs(mid - turnMid);
      if (dist < minDist) {
        minDist = dist;
        bestId = turn.speakerId;
      }
    }
    return bestId;
  };

  if (filteredSegments.length === 0) {
    // If raw segments existed and ALL were filtered as hallucinations, suppress fallbackText
    if ((params.segments || []).length > 0 && filteredCount > 0) {
      return { text: '', filteredCount };
    }
    const cleanFallback = (params.fallbackText || '').trim();
    if (!cleanFallback) return { text: '', filteredCount };
    const isHallucinatedFallback = WHISPER_HALLUCINATION_PATTERNS.some((re) =>
      re.test(cleanFallback)
    );
    if (isHallucinatedFallback) {
      return { text: '', filteredCount: filteredCount + 1 };
    }
    const speakerId = resolveSpeakerIdForSpan(offset, offset + 5);
    return {
      text: `[${formatSecondsMmSs(offset)}] ${lookupSpeakerMeta(speakerId)}: ${cleanFallback}`,
      filteredCount,
    };
  }

  const mapped = filteredSegments.map((seg) => {
    const relStart = Math.max(0, Number(seg.start ?? 0));
    const relEnd = Math.max(relStart + 0.3, Number(seg.end ?? relStart + 2));
    const absStart = offset + relStart;
    const absEnd = offset + relEnd;
    return {
      absStart,
      durationSec: Math.max(0.2, relEnd - relStart),
      speakerId: resolveSpeakerIdForSpan(absStart, absEnd),
      text: seg.text!.trim(),
    };
  });

  // Temporal smoothing: eliminate <= 1.0s isolated micro-flip-flops (A -> B -> A)
  for (let i = 1; i < mapped.length - 1; i += 1) {
    const prev = mapped[i - 1];
    const curr = mapped[i];
    const next = mapped[i + 1];
    if (
      prev.speakerId === next.speakerId &&
      curr.speakerId !== prev.speakerId &&
      curr.durationSec <= 1.0 &&
      curr.text.length <= 14
    ) {
      curr.speakerId = prev.speakerId;
    }
  }

  return {
    text: mapped
      .map(
        (m) =>
          `[${formatSecondsMmSs(m.absStart)}] ${lookupSpeakerMeta(m.speakerId)}: ${m.text}`
      )
      .join('\n'),
    filteredCount,
  };
}

export function alignWhisperSegmentsWithAcoustics(params: {
  segments?: WhisperSegmentLike[];
  fallbackText?: string;
  offsetSeconds?: number;
  acousticAnalysis?: VoiceAcousticAnalysis | null;
}): string {
  return alignWhisperSegmentsWithAcousticsDetailed(params).text;
}
