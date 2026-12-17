import type {
  DetectedLanguageInfo,
  DirectoryContact,
  MeetingLanguageCode,
  SpeakerCluster,
  TranscriptTurn,
  VoiceAcousticAnalysis,
} from '../types/meeting.ts';
import { attachAcousticMetricsToSpeakers } from './voiceAcousticDiarizer.ts';

const EXTENSION_MIME_MAP: Record<string, string> = {
  mp3: 'audio/mp3',
  mpeg: 'audio/mp3',
  mpga: 'audio/mp3',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  mp4: 'audio/mp4',
  m4v: 'audio/mp4',
  aac: 'audio/aac',
  adts: 'audio/aac',
  wav: 'audio/wav',
  wave: 'audio/wav',
  webm: 'audio/webm',
  weba: 'audio/webm',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  spx: 'audio/ogg',
  flac: 'audio/flac',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
  wma: 'audio/mp3',
  amr: 'audio/mp3',
  awb: 'audio/mp3',
  '3gp': 'audio/mp4',
  '3g2': 'audio/mp4',
  caf: 'audio/mp4',
  alac: 'audio/mp4',
  ac3: 'audio/mp3',
  dts: 'audio/mp3',
  mov: 'audio/mp4',
  mkv: 'audio/webm',
  mka: 'audio/webm',
  avi: 'audio/mp3',
  ts: 'audio/mp3',
  mts: 'audio/mp3',
  wmv: 'audio/mp3',
  flv: 'audio/mp3',
};

const SUPPORTED_GEMINI_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/mp3',
  'audio/aiff',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/mp4',
  'audio/webm',
]);

export function normalizeAudioMimeType(
  rawMime?: string,
  fileName?: string
): string {
  const baseMime = (rawMime || '').split(';')[0].trim().toLowerCase();

  if (
    baseMime === 'audio/mpeg' ||
    baseMime === 'audio/mpga' ||
    baseMime === 'audio/x-ms-wma' ||
    baseMime === 'audio/amr' ||
    baseMime === 'audio/amr-wb' ||
    baseMime === 'audio/ac3'
  ) {
    return 'audio/mp3';
  }
  if (
    baseMime === 'audio/x-m4a' ||
    baseMime === 'audio/m4a' ||
    baseMime === 'audio/mp4a-latm' ||
    baseMime === 'audio/x-caf' ||
    baseMime === 'audio/3gpp' ||
    baseMime === 'audio/3gpp2' ||
    baseMime === 'video/mp4' ||
    baseMime === 'video/quicktime' ||
    baseMime === 'video/3gpp'
  ) {
    return 'audio/mp4';
  }
  if (baseMime === 'audio/x-wav' || baseMime === 'audio/wave' || baseMime === 'audio/vnd.wave') {
    return 'audio/wav';
  }
  if (baseMime === 'video/webm' || baseMime === 'video/x-matroska' || baseMime === 'audio/x-matroska') {
    return 'audio/webm';
  }
  if (baseMime === 'audio/opus' || baseMime === 'application/ogg') {
    return 'audio/ogg';
  }
  if (baseMime === 'audio/x-aac') {
    return 'audio/aac';
  }
  if (baseMime === 'audio/x-flac') {
    return 'audio/flac';
  }
  if (baseMime === 'audio/x-aiff') {
    return 'audio/aiff';
  }

  if (SUPPORTED_GEMINI_AUDIO_MIMES.has(baseMime)) {
    return baseMime;
  }

  const extMatch = /\.([a-z0-9]+)$/i.exec((fileName || '').trim());
  if (extMatch) {
    const ext = extMatch[1].toLowerCase();
    if (EXTENSION_MIME_MAP[ext]) {
      return EXTENSION_MIME_MAP[ext];
    }
  }

  if (baseMime.startsWith('audio/') || baseMime.startsWith('video/')) {
    return 'audio/mp3';
  }

  return 'audio/mp3';
}

export function isSupportedAudioMime(mime: string): boolean {
  const normalized = normalizeAudioMimeType(mime);
  return SUPPORTED_GEMINI_AUDIO_MIMES.has(normalized);
}

export interface AudioSizeValidation {
  valid: boolean;
  byteLength: number;
  error?: string;
}

export function estimateBase64ByteLength(base64: string): number {
  const cleaned = (base64 || '').replace(/\s+/g, '');
  if (!cleaned) return 0;
  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

export function validateAudioPayloadSize(
  base64: string,
  maxBytes = 50 * 1024 * 1024
): AudioSizeValidation {
  const byteLength = estimateBase64ByteLength(base64);
  if (byteLength < 64) {
    return {
      valid: false,
      byteLength,
      error:
        '녹음된 음성 데이터가 너무 짧거나 비어 있습니다. 마이크 입력 상태를 확인한 뒤 다시 녹음해 주세요.',
    };
  }
  if (byteLength > maxBytes) {
    return {
      valid: false,
      byteLength,
      error: `음성 파일 크기(${(byteLength / (1024 * 1024)).toFixed(
        1
      )}MB)가 최대 허용 용량(50MB)을 초과했습니다.`,
    };
  }
  return { valid: true, byteLength };
}

export function chooseSupportedRecorderMimeType(
  isTypeSupported: (mime: string) => boolean
): { recorderMime: string; uploadMime: string } {
  const candidates: Array<{ recorderMime: string; uploadMime: string }> = [
    { recorderMime: 'audio/webm;codecs=opus', uploadMime: 'audio/webm' },
    { recorderMime: 'audio/webm', uploadMime: 'audio/webm' },
    { recorderMime: 'audio/ogg;codecs=opus', uploadMime: 'audio/ogg' },
    { recorderMime: 'audio/mp4', uploadMime: 'audio/mp4' },
  ];

  for (const cand of candidates) {
    try {
      if (isTypeSupported(cand.recorderMime)) {
        return cand;
      }
    } catch {
      // Ignore browser quirks
    }
  }

  return { recorderMime: '', uploadMime: 'audio/webm' };
}

export interface ParsedLineTurn {
  speakerLabel: string;
  speakerId: string;
  timestamp: string;
  text: string;
}

export function parseSpeakerDiarizedTranscript(rawText: string): ParsedLineTurn[] {
  const lines = (rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const speakerMap = new Map<string, string>();
  const usedIds = new Set<string>();
  let nextSpkNum = 1;

  const getSpeakerId = (label: string): string => {
    const cleanKey =
      label
        .replace(/\*+/g, '')
        .replace(/\s*\([^)]*\)\s*/g, '')
        .replace(/^(화자)\s*(\d+)$/i, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim() || label;
    const existing = speakerMap.get(cleanKey);
    if (existing) return existing;

    const explicitNumMatch = /^(?:화자|speaker|spk)[-\s_]*(\d+)$/i.exec(cleanKey);
    let spkId: string;
    if (explicitNumMatch) {
      const explicitNum = Math.max(1, Number.parseInt(explicitNumMatch[1], 10) || 1);
      spkId = `SPK-${explicitNum}`;
    } else {
      while (usedIds.has(`SPK-${nextSpkNum}`)) {
        nextSpkNum += 1;
      }
      spkId = `SPK-${nextSpkNum}`;
      nextSpkNum += 1;
    }

    usedIds.add(spkId);
    speakerMap.set(cleanKey, spkId);
    return spkId;
  };

  const results: ParsedLineTurn[] = [];
  // Matches e.g. "[00:15] 화자 1 (차분한 톤): 안녕하세요" or "**[00:15]** 화자1: ..."
  const linePattern =
    /^(?:\*{0,2}\[?(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[~-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\]?\*{0,2}\s*)?([^:\n]{1,48}):\s*(.+)$/;

  for (const line of lines) {
    const match = linePattern.exec(line);
    if (match) {
      const timestamp = (match[1] || '').trim() || formatTurnTimestamp(results.length);
      const rawSpeaker = match[2].trim();
      const text = match[3].trim();
      if (!text) continue;

      // Avoid mis-parsing URLs or plain timestamps like "14:00: 회의 시작"
      if (/^https?$/i.test(rawSpeaker) || /^\d{1,2}$/.test(rawSpeaker)) {
        if (results.length > 0) {
          results[results.length - 1].text =
            `${results[results.length - 1].text} ${line}`.trim();
          continue;
        }
      }

      const cleanSpeaker = rawSpeaker
        .replace(/\*+/g, '')
        .replace(/^(화자)\s*(\d+)(\s*\(|$)/i, '$1 $2$3')
        .trim();

      results.push({
        speakerLabel: cleanSpeaker || rawSpeaker,
        speakerId: getSpeakerId(cleanSpeaker || rawSpeaker),
        timestamp,
        text,
      });
    } else if (results.length > 0) {
      results[results.length - 1].text =
        `${results[results.length - 1].text} ${line}`.trim();
    } else {
      results.push({
        speakerLabel: '화자 1',
        speakerId: getSpeakerId('화자 1'),
        timestamp: '00:00',
        text: line,
      });
    }
  }

  return results;
}

function formatTurnTimestamp(index: number): string {
  const sec = index * 12;
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function reconcileFullTranscriptTurns(params: {
  rawTranscribedText: string;
  aiTurns: Array<Partial<TranscriptTurn>>;
  aiSpeakers: Array<Partial<SpeakerCluster>>;
  knownDirectory: DirectoryContact[];
  acousticAnalysis?: VoiceAcousticAnalysis | null;
}): {
  speakers: SpeakerCluster[];
  transcript: TranscriptTurn[];
} {
  const parsedFromRaw = parseSpeakerDiarizedTranscript(params.rawTranscribedText);

  const normalizedAiTurns: TranscriptTurn[] = (params.aiTurns || [])
    .filter((t) => String(t.text || '').trim().length > 0)
    .map((t, idx) => ({
      id: t.id || `tr-ai-${idx + 1}`,
      speakerId: String(t.speakerId || 'SPK-1'),
      speakerName: String(t.speakerName || '화자 1'),
      speakerTitle: String(t.speakerTitle || ''),
      company: String(t.company || '미지정'),
      timestamp: String(t.timestamp || formatTurnTimestamp(idx)),
      text: String(t.text || '').trim(),
    }));

  const aiTotalChars = normalizedAiTurns.reduce((sum, t) => sum + t.text.length, 0);
  const rawTotalChars = parsedFromRaw.reduce((sum, t) => sum + t.text.length, 0);

  // Build speaker lookup from AI output + directory
  const speakerById = new Map<string, SpeakerCluster>();
  for (let i = 0; i < (params.aiSpeakers || []).length; i += 1) {
    const s = params.aiSpeakers[i];
    const speakerId = String(s.speakerId || `SPK-${i + 1}`);
    const matchedDir = params.knownDirectory.find((d) => {
      const nameNorm = (s.assignedName || '').trim();
      const emailNorm = (s.email || '').trim().toLowerCase();
      return (
        (emailNorm && d.email.trim().toLowerCase() === emailNorm) ||
        (nameNorm && d.name.trim() === nameNorm)
      );
    });
    speakerById.set(speakerId, {
      speakerId,
      detectedLabel: String(s.detectedLabel || `화자 ${i + 1}`),
      assignedName: String(
        matchedDir?.name || s.assignedName || `화자 ${i + 1}`
      ),
      assignedTitle: String(matchedDir?.title || s.assignedTitle || ''),
      assignedCompany: String(
        matchedDir?.company || s.assignedCompany || '미지정'
      ),
      email: String(matchedDir?.email || s.email || ''),
      sampleQuote: String(s.sampleQuote || ''),
      utteranceCount: Number(s.utteranceCount || 0),
      medianPitchHz:
        typeof s.medianPitchHz === 'number' ? s.medianPitchHz : undefined,
      pitchRangeLabel: s.pitchRangeLabel
        ? String(s.pitchRangeLabel)
        : undefined,
      spectralCentroidHz:
        typeof s.spectralCentroidHz === 'number'
          ? s.spectralCentroidHz
          : undefined,
      vocalRegister: s.vocalRegister ? String(s.vocalRegister) : undefined,
      speakingSharePercent:
        typeof s.speakingSharePercent === 'number'
          ? s.speakingSharePercent
          : undefined,
    });
  }

  // Decide whether AI compressed/dropped verbatim lines
  const aiDroppedContent =
    parsedFromRaw.length > 0 &&
    (normalizedAiTurns.length === 0 ||
      (parsedFromRaw.length > normalizedAiTurns.length &&
        aiTotalChars < rawTotalChars * 0.72));

  let finalTurns: TranscriptTurn[];
  if (aiDroppedContent) {
    finalTurns = parsedFromRaw.map((p, idx) => {
      const matchedSpeaker =
        speakerById.get(p.speakerId) ||
        Array.from(speakerById.values()).find(
          (s) =>
            p.speakerLabel.includes(s.assignedName) ||
            s.detectedLabel.includes(p.speakerLabel)
        );
      return {
        id: `tr-raw-${idx + 1}`,
        speakerId: matchedSpeaker?.speakerId || p.speakerId,
        speakerName:
          matchedSpeaker?.assignedName ||
          p.speakerLabel.replace(/\s*\([^)]*\)\s*/g, '').trim() ||
          p.speakerId,
        speakerTitle: matchedSpeaker?.assignedTitle || '',
        company: matchedSpeaker?.assignedCompany || '미지정',
        timestamp: p.timestamp,
        text: p.text,
      };
    });
  } else if (normalizedAiTurns.length > 0) {
    finalTurns = normalizedAiTurns;
  } else {
    finalTurns = parsedFromRaw.map((p, idx) => ({
      id: `tr-raw-${idx + 1}`,
      speakerId: p.speakerId,
      speakerName: p.speakerLabel,
      speakerTitle: '',
      company: '미지정',
      timestamp: p.timestamp,
      text: p.text,
    }));
  }

  // Recompute accurate utteranceCount and fill missing speaker clusters from turns
  const counts = new Map<string, number>();
  const firstQuote = new Map<string, string>();
  for (const turn of finalTurns) {
    counts.set(turn.speakerId, (counts.get(turn.speakerId) || 0) + 1);
    if (!firstQuote.has(turn.speakerId)) {
      firstQuote.set(turn.speakerId, turn.text);
    }
    if (!speakerById.has(turn.speakerId)) {
      speakerById.set(turn.speakerId, {
        speakerId: turn.speakerId,
        detectedLabel: turn.speakerName.startsWith('화자')
          ? turn.speakerName
          : `화자 (${turn.speakerName})`,
        assignedName: turn.speakerName,
        assignedTitle: turn.speakerTitle || '',
        assignedCompany: turn.company || '미지정',
        email: '',
        sampleQuote: turn.text.slice(0, 90),
        utteranceCount: 1,
      });
    }
  }

  const finalSpeakersRaw = Array.from(speakerById.values()).map((spk) => ({
    ...spk,
    sampleQuote: spk.sampleQuote || (firstQuote.get(spk.speakerId) || '').slice(0, 90),
    utteranceCount: counts.get(spk.speakerId) || Math.max(1, spk.utteranceCount),
  }));

  const finalSpeakers = attachAcousticMetricsToSpeakers(
    finalSpeakersRaw,
    params.acousticAnalysis
  );

  return {
    speakers: finalSpeakers,
    transcript: finalTurns,
  };
}

export class ApiResponseError extends Error {
  status: number;
  isHtmlProxy: boolean;
  isTransient: boolean;

  constructor(
    message: string,
    options: { status: number; isHtmlProxy?: boolean; isTransient?: boolean }
  ) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = options.status;
    this.isHtmlProxy = Boolean(options.isHtmlProxy);
    this.isTransient = Boolean(options.isTransient);
  }
}

export function isHtmlProxyOrTransientError(err: unknown): boolean {
  if (err instanceof ApiResponseError) {
    return err.isHtmlProxy || err.isTransient || [502, 503, 504].includes(err.status);
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    /웹페이지\(HTML\)|HTML.*응답|Failed to fetch|NetworkError|Load failed|fetch failed|timeout|502|504/i.test(
      msg
    )
  );
}

export function isMissingApiKeyMessage(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /GROQ_API_KEY|GEMINI_API_KEY|Settings\s*>\s*Secrets/i.test(msg);
}

export async function safeParseJsonResponse<T = Record<string, unknown>>(
  res: Response
): Promise<T> {
  const rawText = await res.text();
  if (!rawText) {
    if (!res.ok) {
      throw new ApiResponseError(`서버 응답 오류 (HTTP ${res.status})`, {
        status: res.status,
        isTransient: [502, 503, 504, 429].includes(res.status),
      });
    }
    return {} as T;
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    if (res.status === 413) {
      throw new ApiResponseError(
        '업로드한 음성/이미지 파일 크기가 너무 큽니다. 더 짧은 파일이나 압축된 파일로 다시 시도해 주세요.',
        { status: 413, isTransient: false }
      );
    }
    const trimmed = rawText.trim().toLowerCase();
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
      throw new ApiResponseError(
        `API 서버 대신 웹페이지(HTML) 응답이 반환되었습니다 (HTTP ${res.status}). 브라우저를 새로고침하거나 개발 서버 프리뷰 링크에서 다시 시도해 주세요.`,
        { status: res.status, isHtmlProxy: true, isTransient: true }
      );
    }
    throw new ApiResponseError(
      `서버 응답 처리 중 오류가 발생했습니다 (HTTP ${res.status}). 잠시 후 다시 시도해 주세요.`,
      { status: res.status, isTransient: res.status >= 500 }
    );
  }
}

export async function fetchApiJsonWithRetry<T = Record<string, unknown>>(
  url: string,
  init: RequestInit,
  options?: {
    maxAttempts?: number;
    backoffMs?: number;
    fetchImpl?: typeof fetch;
    onRetry?: (attempt: number, reason: string) => void;
  }
): Promise<{ res: Response; data: T; retryCount: number }> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 3);
  const backoffMs = Math.max(50, options?.backoffMs ?? 350);
  const doFetch = options?.fetchImpl ?? fetch;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const mergedHeaders = new Headers(init.headers);
      if (!mergedHeaders.has('Accept')) {
        mergedHeaders.set('Accept', 'application/json');
      }
      if (!mergedHeaders.has('X-Requested-With')) {
        mergedHeaders.set('X-Requested-With', 'XMLHttpRequest');
      }
      const res = await doFetch(url, {
        ...init,
        credentials: init.credentials ?? 'same-origin',
        headers: mergedHeaders,
      });
      const data = await safeParseJsonResponse<T>(res);
      const isGatewayTransient = [502, 504].includes(res.status);
      if (isGatewayTransient && attempt < maxAttempts) {
        options?.onRetry?.(attempt, `HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, backoffMs * attempt));
        continue;
      }
      return { res, data, retryCount: attempt - 1 };
    } catch (err) {
      lastErr = err;
      const shouldRetry = isHtmlProxyOrTransientError(err) && attempt < maxAttempts;
      if (!shouldRetry) {
        throw err;
      }
      const reason = err instanceof Error ? err.message : String(err);
      options?.onRetry?.(attempt, reason);
      await new Promise((r) => setTimeout(r, backoffMs * attempt));
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('API 요청 중 일시적인 네트워크 오류가 발생했습니다.');
}

function writeAsciiToView(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Downsamples arbitrary Float32 audio channel data to compact 16kHz 16-bit mono PCM WAV.
 * Ideal for voice transcription: 60s = ~1.92MB raw binary (well within proxy limits).
 */
export function encodeWav16kMonoFromSamples(
  samples: Float32Array,
  sourceSampleRate: number,
  targetSampleRate = 16000
): ArrayBuffer {
  const safeSrcRate = Math.max(4000, sourceSampleRate || 16000);
  const ratio = safeSrcRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const buffer = new ArrayBuffer(44 + outputLength * 2);
  const view = new DataView(buffer);

  writeAsciiToView(view, 0, 'RIFF');
  view.setUint32(4, 36 + outputLength * 2, true);
  writeAsciiToView(view, 8, 'WAVE');
  writeAsciiToView(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAsciiToView(view, 36, 'data');
  view.setUint32(40, outputLength * 2, true);

  let writeOffset = 44;
  for (let i = 0; i < outputLength; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.min(samples.length - 1, Math.floor(srcPos));
    const idx1 = Math.min(samples.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    const interpolated = samples[idx0] + (samples[idx1] - samples[idx0]) * frac;
    const clamped = Math.max(-1, Math.min(1, interpolated));
    view.setInt16(
      writeOffset,
      clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff),
      true
    );
    writeOffset += 2;
  }

  return buffer;
}

export interface AudioWavChunk {
  index: number;
  offsetSeconds: number;
  durationSeconds: number;
  wavBuffer: ArrayBuffer;
}

export function splitAudioSamplesIntoChunks(
  samples: Float32Array,
  sourceSampleRate: number,
  chunkDurationSeconds = 60,
  targetSampleRate = 16000
): AudioWavChunk[] {
  const safeSrcRate = Math.max(4000, sourceSampleRate || 16000);
  const samplesPerChunk = Math.max(
    safeSrcRate * 5,
    Math.floor(safeSrcRate * chunkDurationSeconds)
  );
  const chunks: AudioWavChunk[] = [];

  for (let start = 0; start < samples.length; start += samplesPerChunk) {
    const end = Math.min(samples.length, start + samplesPerChunk);
    const slice = samples.subarray(start, end);
    const offsetSeconds = Math.round(start / safeSrcRate);
    const durationSeconds = Math.max(1, Math.round((end - start) / safeSrcRate));
    chunks.push({
      index: chunks.length,
      offsetSeconds,
      durationSeconds,
      wavBuffer: encodeWav16kMonoFromSamples(slice, safeSrcRate, targetSampleRate),
    });
  }

  return chunks;
}

function formatOffsetTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
      secs
    ).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Shifts [MM:SS] or [HH:MM:SS] (including bold markdown or ranges) at the start of speaker lines by offsetSeconds.
 */
export function shiftTranscriptTimestamps(
  transcriptText: string,
  offsetSeconds: number
): string {
  if (!transcriptText || offsetSeconds <= 0) return transcriptText;

  return transcriptText
    .split(/\r?\n/)
    .map((line) => {
      const m = /^(\s*\*{0,2}\[?)(\d{1,2}):(\d{2})(?::(\d{2}))?(\]?\*{0,2}(?:\s*[~-]\s*\*{0,2}\[?\d{1,2}:\d{2}(?::\d{2})?\]?\*{0,2})?\s*.*)$/.exec(
        line
      );
      if (!m) return line;
      const [, prefix, p1, p2, p3, suffix] = m;
      const baseSec = p3 !== undefined
        ? Number(p1) * 3600 + Number(p2) * 60 + Number(p3)
        : Number(p1) * 60 + Number(p2);
      return `${prefix}${formatOffsetTimestamp(baseSec + offsetSeconds)}${suffix}`;
    })
    .join('\n');
}

function extractLineBodyForDedup(line: string): string {
  return line
    .replace(/^\s*\*{0,2}\[?\d{1,2}:\d{2}(?::\d{2})?\]?\*{0,2}\s*/g, '')
    .replace(/^[^:\n]{1,42}:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Strips leading duplicate utterances if the ASR model echoed lines from previousContext.
 */
export function deduplicateSegmentBoundaryLines(
  prevSegmentText: string,
  nextSegmentText: string
): string {
  const prevTailBodies = (prevSegmentText || '')
    .split(/\r?\n/)
    .map(extractLineBodyForDedup)
    .filter((b) => b.length >= 6)
    .slice(-4);
  if (prevTailBodies.length === 0) return nextSegmentText;

  const prevSet = new Set(prevTailBodies);
  const nextLines = (nextSegmentText || '').split(/\r?\n/);
  let dropCount = 0;

  while (dropCount < Math.min(2, nextLines.length)) {
    const body = extractLineBodyForDedup(nextLines[dropCount]);
    if (body && prevSet.has(body)) {
      dropCount += 1;
    } else {
      break;
    }
  }

  return dropCount > 0 ? nextLines.slice(dropCount).join('\n').trim() : nextSegmentText;
}

export interface TranscriptVerificationCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface TranscriptVerificationResult {
  status: 'empty' | 'warning' | 'pass';
  totalChars: number;
  wordCount: number;
  lineCount: number;
  timestampedLineCount: number;
  speakerLabelCount: number;
  meaningfulCharRatio: number;
  hasRepetitionLoop: boolean;
  checks: TranscriptVerificationCheck[];
  summaryMessage: string;
}

export function verifyTranscriptQuality(
  rawText: string
): TranscriptVerificationResult {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return {
      status: 'empty',
      totalChars: 0,
      wordCount: 0,
      lineCount: 0,
      timestampedLineCount: 0,
      speakerLabelCount: 0,
      meaningfulCharRatio: 0,
      hasRepetitionLoop: false,
      checks: [],
      summaryMessage: '검증할 전사 텍스트가 아직 없습니다.',
    };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const words = trimmed.split(/\s+/).filter(Boolean);
  const meaningfulChars = (trimmed.match(/[가-힣a-zA-Z0-9]/g) || []).length;
  const meaningfulCharRatio = Number(
    (meaningfulChars / Math.max(1, trimmed.replace(/\s+/g, '').length)).toFixed(2)
  );

  let timestampedLineCount = 0;
  let speakerLabelCount = 0;
  const bodyCounts = new Map<string, number>();

  for (const line of lines) {
    if (/^\*{0,2}\[?\d{1,2}:\d{2}(?::\d{2})?\]?\*{0,2}/.test(line)) {
      timestampedLineCount += 1;
    }
    if (/화자\s*\d+|speaker\s*\d+|^[^:\n]{1,30}:\s+/i.test(line)) {
      speakerLabelCount += 1;
    }
    const normalizedBody = extractLineBodyForDedup(line);
    if (normalizedBody.length >= 4) {
      bodyCounts.set(normalizedBody, (bodyCounts.get(normalizedBody) || 0) + 1);
    }
  }

  const maxRepeat = Math.max(0, ...Array.from(bodyCounts.values()));
  const hasRepetitionLoop = maxRepeat >= 4;

  const lengthOk = trimmed.length >= 12 && words.length >= 3;
  const charIntegrityOk = meaningfulCharRatio >= 0.45;
  const noLoopOk = !hasRepetitionLoop;
  const structureOk = lines.length >= 1 && (speakerLabelCount > 0 || trimmed.length >= 25);

  const checks: TranscriptVerificationCheck[] = [
    {
      id: 'length',
      label: '최소 발화량',
      passed: lengthOk,
      detail: `${trimmed.length}자 · ${words.length}단어`,
    },
    {
      id: 'integrity',
      label: '언어·문자 무결성',
      passed: charIntegrityOk,
      detail: `유효 문자 비율 ${Math.round(meaningfulCharRatio * 100)}%`,
    },
    {
      id: 'loop',
      label: 'ASR 반복 환각 점검',
      passed: noLoopOk,
      detail: hasRepetitionLoop
        ? `동일 문장 ${maxRepeat}회 반복 감지`
        : '중복 환각 없음',
    },
    {
      id: 'structure',
      label: '타임스탬프·화자 구조',
      passed: structureOk,
      detail:
        timestampedLineCount > 0 || speakerLabelCount > 0
          ? `타임스탬프 ${timestampedLineCount}줄 · 화자표기 ${speakerLabelCount}줄`
          : '자유 메모 형식 (분석 시 화자 자동 분리)',
    },
  ];

  const allPassed = checks.every((c) => c.passed);
  const status: 'pass' | 'warning' = allPassed ? 'pass' : 'warning';

  return {
    status,
    totalChars: trimmed.length,
    wordCount: words.length,
    lineCount: lines.length,
    timestampedLineCount,
    speakerLabelCount,
    meaningfulCharRatio,
    hasRepetitionLoop,
    checks,
    summaryMessage: allPassed
      ? `텍스트 변환 검증 통과 (${trimmed.length}자 · ${lines.length}문단) — 보고서·MOM·To-Do 작성 준비 완료`
      : '일부 검증 항목에 주의가 필요합니다. 원문을 확인한 뒤 분석을 진행하세요.',
  };
}

/**
 * Deterministic local MOM structurer used ONLY when real speech text already exists
 * (from W3C Web Speech live typing or typed notes) and server AI keys/proxy are unavailable.
 * Preserves verbatim utterances and aligns acoustic speaker profiles without fabricating dialogue.
 */
export function buildLocalFallbackAnalysisFromTranscript(params: {
  transcriptText: string;
  knownDirectory?: DirectoryContact[];
  acousticAnalysis?: VoiceAcousticAnalysis | null;
  topicHint?: string;
  author?: string;
  language?: MeetingLanguageCode;
  now?: Date;
}): Record<string, unknown> {
  const now = params.now || new Date();
  const baseText = (params.transcriptText || '').trim();
  const parsedLines = parseSpeakerDiarizedTranscript(baseText);
  const reconciled = reconcileFullTranscriptTurns({
    rawTranscribedText: baseText,
    aiTurns: parsedLines.map((p, idx) => ({
      id: `tr-loc-${idx + 1}`,
      speakerId: p.speakerId,
      speakerName: p.speakerLabel.replace(/\s*\([^)]*\)\s*/g, '').trim() || p.speakerId,
      company: '미지정',
      timestamp: p.timestamp,
      text: p.text,
    })),
    aiSpeakers: [],
    knownDirectory: params.knownDirectory || [],
    acousticAnalysis: params.acousticAnalysis,
  });

  const dueDateDefault = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const actionCueRe =
    /(까지|예정|확인|검토|전달|제출|공유|송부|보완|수정|진행|부탁|완료|마감)/;
  const criticalCueRe = /(긴급|필수|지연|리스크|승인|납기|마감|오류|차질)/;
  const closeCueRe = /(확정|완료|합의|종결|승인)/;

  const actionItems = reconciled.transcript
    .filter((t) => actionCueRe.test(t.text) && t.text.length >= 6)
    .slice(0, 8)
    .map((t) => ({
      task: t.text.slice(0, 120),
      assignee: t.speakerName || '담당자',
      company: t.company && t.company !== '미지정' ? t.company : '협의 확인',
      targetRecipient: params.author?.trim() || '주관 담당자',
      dueDate: dueDateDefault,
      priority: criticalCueRe.test(t.text) ? '긴급' : '높음',
      status: '진행',
      alarmEnabled: true,
      sourceTimestamp: t.timestamp,
    }));

  const isAcousticPlaceholderLine = (txt: string) =>
    /클라우드 ASR 키 등록 시|FFmpeg 음향 분석이 완료되었습니다/.test(txt);

  const isAcousticOnlyFallback =
    reconciled.transcript.length > 0 &&
    reconciled.transcript.every((t) => isAcousticPlaceholderLine(t.text));

  const cleanAcousticSnippet = (txt: string) =>
    txt
      .replace(/\s*·\s*클라우드 ASR 키 등록 시 원문 텍스트 변환/g, '')
      .replace(/\s*정확한 받아쓰기를 위해[\s\S]*$/g, '')
      .trim();

  const discussions = reconciled.transcript.slice(0, 10).map((t, idx) => {
    const cleaned = isAcousticOnlyFallback ? cleanAcousticSnippet(t.text) : t.text;
    const displayTitle = isAcousticOnlyFallback
      ? `구간 ${idx + 1} · ${t.speakerName || t.speakerId} (${cleaned})`.slice(0, 110)
      : t.text.slice(0, 110);
    return {
      order: idx + 1,
      text: displayTitle,
      subLines: !isAcousticOnlyFallback && t.text.length > 110 ? [t.text] : [],
      status: closeCueRe.test(t.text)
        ? 'CLOSE'
        : actionCueRe.test(t.text)
          ? 'OPEN'
          : 'NONE',
      sentiment: closeCueRe.test(t.text)
        ? '완료'
        : criticalCueRe.test(t.text)
          ? '부정'
          : '진행 중',
      isCritical: criticalCueRe.test(t.text),
      ownerCompany: t.company !== '미지정' ? t.company : undefined,
      sourceTimestamp: t.timestamp,
    };
  });

  const keyTakeaways = reconciled.transcript.slice(0, 6).map((t) => {
    if (isAcousticOnlyFallback) {
      return `[성문구간] ${t.speakerName || t.speakerId} — ${cleanAcousticSnippet(t.text)}`.slice(
        0,
        130
      );
    }
    const tag = criticalCueRe.test(t.text)
      ? '[리스크·보완]'
      : closeCueRe.test(t.text)
        ? '[핵심결정]'
        : actionCueRe.test(t.text)
          ? '[일정·마감]'
          : '[주요발언]';
    return `${tag} ${t.text.slice(0, 120)}`;
  });

  const takeawayTimestamps = reconciled.transcript
    .slice(0, 6)
    .map((t) => t.timestamp || '00:00');

  const firstSummary = reconciled.transcript
    .slice(0, 3)
    .map((t) => (isAcousticOnlyFallback ? cleanAcousticSnippet(t.text) : t.text))
    .join(' ')
    .slice(0, 360);

  const detectedSpkCount =
    params.acousticAnalysis?.estimatedSpeakerCount || reconciled.speakers.length || 1;
  const acousticNote =
    params.acousticAnalysis && params.acousticAnalysis.estimatedSpeakerCount > 0
      ? `음성 주파수 분석으로 ${params.acousticAnalysis.estimatedSpeakerCount}명의 화자가 감지되었으며, `
      : '';

  const fallbackTopic = isAcousticOnlyFallback
    ? `음성 녹음 · 성문 화자분리 회의 (${detectedSpkCount}명 감지)`
    : reconciled.transcript[0]?.text.slice(0, 42) ||
      (params.language === 'en' ? 'Meeting Minutes & Audio Transcript' : '실시간 음성·메모 회의록');

  return {
    topic: params.topicHint?.trim() || fallbackTopic,
    projectName: '',
    hostCompany: '',
    hostPerson: params.author?.trim() || '',
    category: '공정·업무협의',
    detectedLanguage: params.language && params.language !== 'auto' ? params.language : undefined,
    executiveSummary: isAcousticOnlyFallback
      ? `${acousticNote}총 ${reconciled.transcript.length}개 발화 구간의 성문·주파수 타임라인을 정리했습니다. 요약 구간: ${firstSummary}`
      : params.language === 'en'
        ? `${acousticNote}${reconciled.transcript.length} verbatim utterances captured and structured cleanly. Summary: ${firstSummary}`
        : `${acousticNote}수집된 실제 발화 ${reconciled.transcript.length}건을 원문 그대로 구조화했습니다. 주요 발화 요약: ${firstSummary}`,
    reportConclusion:
      params.language === 'en'
        ? 'Configure GROQ_API_KEY_1~5 or GEMINI_API_KEY in Settings > Secrets for full AI executive analysis. Please review the structured utterances and action items below.'
        : '서버 정밀 AI 키(GROQ_API_KEY 또는 GEMINI_API_KEY)가 설정되면 더욱 정교한 다국어 전사 및 맥락 분석이 적용됩니다. 현재 기록된 발화와 실행 과제를 검토해 주세요.',
    keyTakeaways,
    takeawayTimestamps,
    speakers: reconciled.speakers,
    transcript: reconciled.transcript,
    actionItems,
    discussions,
    ...(params.acousticAnalysis ? { acousticAnalysis: params.acousticAnalysis } : {}),
  };
}

const LANGUAGE_NAME_TO_ISO: Record<string, string> = {
  ko: 'ko',
  kor: 'ko',
  korean: 'ko',
  한국어: 'ko',
  한글: 'ko',
  en: 'en',
  eng: 'en',
  english: 'en',
  영어: 'en',
  ja: 'ja',
  jp: 'ja',
  jpn: 'ja',
  japanese: 'ja',
  일본어: 'ja',
  zh: 'zh',
  zho: 'zh',
  chi: 'zh',
  chinese: 'zh',
  mandarin: 'zh',
  cantonese: 'zh',
  중국어: 'zh',
  es: 'es',
  spa: 'es',
  spanish: 'es',
  스페인어: 'es',
  fr: 'fr',
  fra: 'fr',
  french: 'fr',
  프랑스어: 'fr',
  de: 'de',
  deu: 'de',
  german: 'de',
  독일어: 'de',
  vi: 'vi',
  vie: 'vi',
  vietnamese: 'vi',
  베트남어: 'vi',
  id: 'id',
  ind: 'id',
  indonesian: 'id',
  th: 'th',
  tha: 'th',
  thai: 'th',
};

const LANGUAGE_DISPLAY_LABELS: Record<string, string> = {
  ko: '한국어 (ko)',
  en: 'English (en)',
  ja: '日本語 (ja)',
  zh: '中文 (zh)',
  es: 'Español (es)',
  fr: 'Français (fr)',
  de: 'Deutsch (de)',
  vi: 'Tiếng Việt (vi)',
  id: 'Bahasa Indonesia (id)',
  th: 'ไทย (th)',
  auto: '자동 감지 (auto)',
};

export function normalizeDetectedLanguageCode(
  rawLang?: string | null
): MeetingLanguageCode {
  const cleaned = String(rawLang || '')
    .trim()
    .toLowerCase();
  if (!cleaned || cleaned === 'auto' || cleaned === 'unknown' || cleaned === 'und') {
    return 'auto';
  }
  if (LANGUAGE_NAME_TO_ISO[cleaned]) {
    return LANGUAGE_NAME_TO_ISO[cleaned];
  }
  const baseSubtag = cleaned.split(/[-_\s,]+/)[0];
  if (LANGUAGE_NAME_TO_ISO[baseSubtag]) {
    return LANGUAGE_NAME_TO_ISO[baseSubtag];
  }
  if (/^[a-z]{2}$/.test(baseSubtag)) {
    return baseSubtag;
  }
  return 'auto';
}

export function detectLanguageFromTextSample(
  text?: string | null
): MeetingLanguageCode {
  const raw = String(text || '').trim();
  if (!raw) return 'auto';

  // Strip speaker / timestamp tags like "[00:08] 화자 1 (중저음):" so Korean UI tags don't bias English speech
  const contentOnly = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*\*{0,2}\[?\d{1,2}:\d{2}(?::\d{2})?\]?\*{0,2}\s*/g, '')
        .replace(/^(?:화자|speaker|spk)\s*\d*(?:\s*\([^)]*\))?\s*:\s*/i, '')
    )
    .join(' ')
    .trim();

  if (!contentOnly) return 'auto';

  const hangulCount = (contentOnly.match(/[가-힣]/g) || []).length;
  const kanaCount = (contentOnly.match(/[\u3040-\u30ff]/g) || []).length;
  const cjkCount = (contentOnly.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinCount = (contentOnly.match(/[a-zA-Z]/g) || []).length;

  if (kanaCount >= 3) {
    return 'ja';
  }
  if (hangulCount >= 3 && hangulCount >= latinCount * 0.15) {
    return 'ko';
  }
  if (cjkCount >= 4 && hangulCount === 0 && kanaCount === 0) {
    return 'zh';
  }
  if (latinCount >= 8 && hangulCount <= 1) {
    return 'en';
  }
  return 'auto';
}

export function resolveStreamingAnalysisLanguage(params: {
  requestedLanguage?: MeetingLanguageCode | null;
  probeLanguage?: string | null;
  probeRawLanguage?: string | null;
  probeSource?: DetectedLanguageInfo['source'];
  probeSeconds?: number;
  sampleText?: string;
  liveTranscriptHint?: string;
}): {
  effectiveLanguage: MeetingLanguageCode;
  detection: DetectedLanguageInfo;
} {
  const reqNorm = normalizeDetectedLanguageCode(params.requestedLanguage);
  if (reqNorm !== 'auto') {
    return {
      effectiveLanguage: reqNorm,
      detection: {
        code: reqNorm,
        rawLabel: params.requestedLanguage || reqNorm,
        source: 'manual',
      },
    };
  }

  const probeNorm = normalizeDetectedLanguageCode(
    params.probeLanguage || params.probeRawLanguage
  );
  if (probeNorm !== 'auto') {
    return {
      effectiveLanguage: probeNorm,
      detection: {
        code: probeNorm,
        rawLabel: params.probeRawLanguage || params.probeLanguage || probeNorm,
        source: params.probeSource || 'audio-probe',
        probeSeconds: params.probeSeconds,
        sampleText: params.sampleText,
      },
    };
  }

  const textHintLang = detectLanguageFromTextSample(
    [params.sampleText, params.liveTranscriptHint].filter(Boolean).join(' ')
  );
  if (textHintLang !== 'auto') {
    return {
      effectiveLanguage: textHintLang,
      detection: {
        code: textHintLang,
        rawLabel: textHintLang,
        source: 'transcript-hint',
        probeSeconds: params.probeSeconds,
        sampleText: params.sampleText,
      },
    };
  }

  return {
    effectiveLanguage: 'auto',
    detection: {
      code: 'auto',
      rawLabel: params.probeRawLanguage || '',
      source: 'fallback',
      probeSeconds: params.probeSeconds,
      sampleText: params.sampleText,
    },
  };
}

export function formatDetectedLanguageLabel(
  code?: string | null,
  rawLabel?: string | null
): string {
  const norm = normalizeDetectedLanguageCode(code || rawLabel);
  if (LANGUAGE_DISPLAY_LABELS[norm]) {
    return LANGUAGE_DISPLAY_LABELS[norm];
  }
  const cleanRaw = String(rawLabel || '').trim();
  return cleanRaw ? `${cleanRaw} (${norm})` : norm;
}

/**
 * Builds a deterministic speaker-diarized timeline transcript from measured FFmpeg/DSP F0 acoustics
 * (or browser live speech captions when available) so uploaded or recorded audio ALWAYS completes
 * acoustic diarization, speaker analysis, and MOM structuring even when cloud ASR keys are offline.
 */
export function buildAcousticFallbackTranscriptFromAnalysis(params: {
  acousticAnalysis?: VoiceAcousticAnalysis | null;
  liveTranscriptHint?: string;
  offsetStartSec?: number;
  offsetEndSec?: number;
  durationSeconds?: number;
  fileName?: string;
}): string {
  const hint = (params.liveTranscriptHint || '').trim();
  if (hint) {
    return hint;
  }

  const acc = params.acousticAnalysis;
  const rangeStart = Math.max(0, Number(params.offsetStartSec ?? 0));
  const rangeEnd =
    params.offsetEndSec !== undefined && Number.isFinite(params.offsetEndSec)
      ? Math.max(rangeStart + 1, Number(params.offsetEndSec))
      : Infinity;

  const timeline = (acc?.timeline || []).filter(
    (t) => t.endSec >= rangeStart && t.startSec <= rangeEnd
  );

  if (timeline.length > 0) {
    const profileMap = new Map(
      (acc?.clusters || []).map((c) => [c.speakerId.toUpperCase(), c])
    );

    const lines = timeline.slice(0, 32).map((turn) => {
      const clampedStart = Math.max(rangeStart, turn.startSec);
      const clampedEnd = Math.min(
        Number.isFinite(rangeEnd) ? rangeEnd : turn.endSec,
        turn.endSec
      );
      const dur = Math.max(0.5, Number((clampedEnd - clampedStart).toFixed(1)));
      const numMatch = /(\d+)/.exec(turn.speakerId);
      const spkNum = numMatch ? numMatch[1] : '1';
      const profile = profileMap.get(turn.speakerId.toUpperCase());
      const reg = profile?.vocalRegister || '음성 대역';
      const pitch = turn.medianPitchHz || profile?.medianPitchHz || 0;
      const pitchText = pitch > 0 ? `F0 ${pitch}Hz` : '주파수 측정';
      const startStamp = formatOffsetTimestamp(clampedStart);
      const endStamp = formatOffsetTimestamp(Math.max(clampedStart + 1, clampedEnd));
      return `[${startStamp}] 화자 ${spkNum} (${reg} · ${pitchText}): ${startStamp}~${endStamp} (${dur}초 발화 감지 · 중심주파수 ${turn.spectralCentroidHz}Hz · 클라우드 ASR 키 등록 시 원문 텍스트 변환)`;
    });

    if (lines.length > 0) {
      return lines.join('\n');
    }
  }

  const startStamp = formatOffsetTimestamp(rangeStart);
  const durSec = Math.max(
    1,
    Math.round(
      params.durationSeconds ??
        acc?.totalDurationSeconds ??
        (Number.isFinite(rangeEnd) ? rangeEnd - rangeStart : 10)
    )
  );
  const sourceLabel = (params.fileName || '업로드 음성').trim();
  const speakerHint =
    acc && acc.estimatedSpeakerCount > 0
      ? `화자 ${acc.estimatedSpeakerCount}명 음향 프로파일 감지`
      : '오디오 트랙 디코딩 완료';

  return `[${startStamp}] 화자 1 (${speakerHint}): ${sourceLabel} (${durSec}초) FFmpeg 음향 분석이 완료되었습니다. 정확한 받아쓰기를 위해 Secrets에 GROQ_API_KEY 또는 GEMINI_API_KEY를 등록하거나 실시간 음성인식을 함께 사용해 주세요.`;
}



