import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GoogleGenAI, Type } from '@google/genai';
import {
  INITIAL_COMPANY_TODOS,
  INITIAL_DIRECTORY_CONTACTS,
  INITIAL_EMAIL_LOGS,
  INITIAL_PROJECT_SCHEDULES,
  INITIAL_SEED_MEETINGS,
} from './src/data/seedMeetings.ts';
import type {
  CompanyTodoItem,
  DirectoryContact,
  DualAsrVerificationSummary,
  EmailDispatchRecord,
  MeetingLanguageCode,
  MeetingMemo,
  ProjectScheduleItem,
  ProjectScheduleStatus,
  TripleAnalysisSummary,
  VoiceAcousticAnalysis,
} from './src/types/meeting.ts';
import {
  findDuplicateDirectoryContact,
  formatAutoDocDate,
  formatAutoMeetingDateTime,
  generateDocumentCode,
  validateEmailDispatchInput,
} from './src/utils/momLogic.ts';
import {
  buildAcousticFallbackTranscriptFromAnalysis,
  buildLocalFallbackAnalysisFromTranscript,
  deduplicateSegmentBoundaryLines,
  detectLanguageFromTextSample,
  isSupportedAudioMime,
  normalizeAudioMimeType,
  normalizeDetectedLanguageCode,
  reconcileFullTranscriptTurns,
  shiftTranscriptTimestamps,
  validateAudioPayloadSize,
} from './src/utils/audioAnalysisLogic.ts';
import {
  analyzeAcousticSpeakersFromSamples,
  formatAcousticPromptContext,
  pcm16BufferToFloat32,
} from './src/utils/voiceAcousticDiarizer.ts';
import { formatKoreanPhoneNumber } from './src/utils/businessCardBatchLogic.ts';
import {
  DEFAULT_PARALLEL_CONCURRENCY,
  GroqHttpError,
  GroqKeyRotator,
  alignWhisperSegmentsWithAcousticsDetailed,
  runWithConcurrency,
  sanitizeWhisperPromptHint,
  type WhisperSegmentLike,
} from './src/utils/groqKeyRotator.ts';
import {
  buildLocalTripleFallbackSummary,
  compareDualAsrResults,
  synthesizeTripleEngineAnalysis,
  type DualAsrCandidateInput,
  type TripleAnalysisCandidateInput,
} from './src/utils/multiEngineVerification.ts';

type SpeedMode = 'fast' | 'balanced' | 'precision';

function normalizeSpeedMode(raw?: string): SpeedMode {
  return raw === 'fast' || raw === 'precision' ? raw : 'balanced';
}

function clampParallelConcurrency(raw?: number, fallback = DEFAULT_PARALLEL_CONCURRENCY): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.max(1, Math.min(5, Math.round(num)));
}

/**
 * Runs multiple engine promises in parallel; once ANY engine satisfies `isSuccess`,
 * gives remaining pending engines a short grace window (`graceMs`) instead of stalling
 * for 45~60s on a slow secondary/tertiary provider. Returns settled/fallback entries.
 */
async function raceEnginesWithGrace<T>(
  tasks: Array<{ promise: Promise<T>; onTimeout: () => T }>,
  isSuccess: (result: T) => boolean,
  graceMs: number
): Promise<T[]> {
  if (tasks.length <= 1 || graceMs <= 0) {
    return Promise.all(tasks.map((t) => t.promise));
  }

  const results: Array<T | undefined> = new Array(tasks.length).fill(undefined);
  const done = new Array<boolean>(tasks.length).fill(false);

  return new Promise<T[]>((resolve) => {
    let settledCount = 0;
    let resolved = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (resolved) return;
      resolved = true;
      if (graceTimer) clearTimeout(graceTimer);
      resolve(
        tasks.map((t, idx) =>
          done[idx] && results[idx] !== undefined ? (results[idx] as T) : t.onTimeout()
        )
      );
    };

    tasks.forEach((task, idx) => {
      task.promise
        .then((val) => {
          results[idx] = val;
          done[idx] = true;
          settledCount += 1;
          if (settledCount >= tasks.length) {
            finish();
            return;
          }
          if (isSuccess(val) && !graceTimer) {
            graceTimer = setTimeout(finish, graceMs);
          }
        })
        .catch(() => {
          results[idx] = task.onTimeout();
          done[idx] = true;
          settledCount += 1;
          if (settledCount >= tasks.length) {
            finish();
          }
        });
    });
  });
}

const execFileAsync = promisify(execFile);
const AUDIO_SESSION_ROOT = path.join(os.tmpdir(), 'sgw-audio-sessions');
const AUDIO_SESSION_TTL_MS = 30 * 60 * 1000;

interface AudioSessionSegmentMeta {
  index: number;
  fileName: string;
  offsetSeconds: number;
  durationSeconds: number;
  byteLength: number;
  isSilent?: boolean;
  meanVolumeDb?: number;
  maxVolumeDb?: number;
}

interface AudioSessionMeta {
  sessionId: string;
  fileName: string;
  ext: string;
  mimeType: string;
  totalBytes: number;
  receivedBytes: number;
  createdAt: number;
  inputPath: string;
  durationSeconds?: number;
  detectedLanguage?: MeetingLanguageCode;
  segments?: AudioSessionSegmentMeta[];
  acousticAnalysis?: VoiceAcousticAnalysis;
}

function sanitizeAudioSessionId(raw: string): string {
  const cleaned = String(raw || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cleaned)) {
    throw new Error('유효하지 않은 오디오 분석 세션 ID입니다.');
  }
  return cleaned;
}

const KNOWN_MEDIA_EXTS = new Set([
  'm4a',
  'm4b',
  'm4v',
  'mp4',
  'mp3',
  'mpeg',
  'mpga',
  'wav',
  'wave',
  'webm',
  'weba',
  'ogg',
  'oga',
  'opus',
  'spx',
  'aac',
  'adts',
  'flac',
  'aiff',
  'aif',
  'wma',
  'amr',
  'awb',
  '3gp',
  '3g2',
  'caf',
  'alac',
  'ac3',
  'dts',
  'mov',
  'mkv',
  'mka',
  'avi',
  'ts',
  'mts',
  'wmv',
  'flv',
]);

function resolveAudioExt(fileName?: string, mimeType?: string): string {
  const extMatch = /\.([a-z0-9]+)$/i.exec((fileName || '').trim());
  if (extMatch) {
    const ext = extMatch[1].toLowerCase();
    if (KNOWN_MEDIA_EXTS.has(ext)) {
      return ext;
    }
  }
  const mime = String(mimeType || '').toLowerCase();
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('matroska')) return 'mkv';
  if (mime.includes('quicktime')) return 'mov';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg') || mime.includes('opus')) return 'ogg';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('aac')) return 'aac';
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('amr')) return 'amr';
  if (mime.includes('3gpp')) return '3gp';
  if (mime.includes('ms-wma') || mime.includes('wma')) return 'wma';
  if (mime.includes('aiff')) return 'aiff';
  if (mime.includes('x-msvideo') || mime.includes('avi')) return 'avi';
  return 'mp3';
}

async function cleanupExpiredAudioSessions(): Promise<void> {
  try {
    await fs.mkdir(AUDIO_SESSION_ROOT, { recursive: true });
    const entries = await fs.readdir(AUDIO_SESSION_ROOT, { withFileTypes: true });
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.join(AUDIO_SESSION_ROOT, entry.name);
      try {
        const stat = await fs.stat(dirPath);
        if (now - stat.mtimeMs > AUDIO_SESSION_TTL_MS) {
          await fs.rm(dirPath, { recursive: true, force: true });
        }
      } catch {
        // Ignore transient stat/removal errors
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

interface AudioStreamProbeInfo {
  durationSeconds: number;
  hasAudioStream: boolean;
  streamCount: number;
  codecName?: string;
  sampleRate?: number;
  channels?: number;
  formatName?: string;
}

async function probeAudioStreamInfo(filePath: string): Promise<AudioStreamProbeInfo> {
  try {
    const { stdout } = await execFileAsync('/usr/bin/ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=format_name,duration',
      '-show_entries',
      'stream=codec_name,codec_type,sample_rate,channels',
      '-of',
      'json',
      filePath,
    ]);
    const parsed = JSON.parse(stdout || '{}') as {
      format?: { format_name?: string; duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        sample_rate?: string;
        channels?: number;
      }>;
    };
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const dur = Number.parseFloat(parsed.format?.duration || '0');
    const sr = Number.parseInt(audioStream?.sample_rate || '0', 10);
    return {
      durationSeconds: Number.isFinite(dur) && dur > 0 ? dur : 0,
      hasAudioStream: Boolean(audioStream),
      streamCount: streams.length,
      codecName: audioStream?.codec_name || undefined,
      sampleRate: Number.isFinite(sr) && sr > 0 ? sr : undefined,
      channels:
        typeof audioStream?.channels === 'number' && audioStream.channels > 0
          ? audioStream.channels
          : undefined,
      formatName: parsed.format?.format_name || undefined,
    };
  } catch {
    return { durationSeconds: 0, hasAudioStream: true, streamCount: 0 };
  }
}

async function probeAudioDurationSeconds(filePath: string): Promise<number> {
  const info = await probeAudioStreamInfo(filePath);
  return info.durationSeconds;
}

const SPEECH_FILTER_CHAIN =
  'aresample=16000,highpass=f=80,lowpass=f=7600,afftdn=nf=-25,dynaudnorm=f=150:g=15';
const SPEECH_FILTER_FALLBACK = 'highpass=f=80,lowpass=f=7600,dynaudnorm=f=150:g=15';
const SPEECH_FILTER_FAST =
  'aresample=16000,highpass=f=80,lowpass=f=7600,dynaudnorm=f=150:g=15';

async function detectSilenceMidpoints(filePath: string): Promise<number[]> {
  try {
    const { stderr } = await execFileAsync(
      '/usr/bin/ffmpeg',
      [
        '-threads',
        '0',
        '-i',
        filePath,
        '-af',
        'silencedetect=noise=-35dB:d=0.35',
        '-f',
        'null',
        '-',
      ],
      { maxBuffer: 8 * 1024 * 1024 }
    );
    const midpoints: number[] = [];
    let currentStart: number | null = null;
    for (const line of (stderr || '').split(/\r?\n/)) {
      const startMatch = /silence_start:\s*([\d.]+)/.exec(line);
      if (startMatch) {
        currentStart = Number.parseFloat(startMatch[1]);
        continue;
      }
      const endMatch = /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/.exec(
        line
      );
      if (endMatch) {
        const endSec = Number.parseFloat(endMatch[1]);
        const durSec = Number.parseFloat(endMatch[2]);
        const startSec =
          currentStart !== null ? currentStart : Math.max(0, endSec - durSec);
        if (Number.isFinite(startSec) && Number.isFinite(endSec)) {
          midpoints.push(Number(((startSec + endSec) / 2).toFixed(2)));
        }
        currentStart = null;
      }
    }
    return midpoints;
  } catch {
    return [];
  }
}

function chooseSilenceAlignedCutTimes(
  durationSeconds: number,
  silenceMidpoints: number[],
  targetChunkSec = 60,
  minChunkSec = 42,
  maxChunkSec = 75
): number[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= maxChunkSec) {
    return [];
  }
  const cuts: number[] = [];
  let cursor = 0;

  while (cursor + maxChunkSec < durationSeconds) {
    const target = cursor + targetChunkSec;
    const minCut = cursor + minChunkSec;
    const maxCut = Math.min(durationSeconds - 8, cursor + maxChunkSec);
    if (minCut >= maxCut) break;

    let bestCut: number | null = null;
    let bestDist = Infinity;
    for (const mp of silenceMidpoints) {
      if (mp >= minCut && mp <= maxCut) {
        const dist = Math.abs(mp - target);
        if (dist < bestDist) {
          bestDist = dist;
          bestCut = mp;
        }
      }
    }
    const chosen = bestCut ?? target;
    cuts.push(Number(chosen.toFixed(2)));
    cursor = chosen;
  }

  return cuts;
}

async function probeSegmentVolume(
  filePath: string
): Promise<{ meanDb: number; maxDb: number; isSilent: boolean }> {
  try {
    const { stderr } = await execFileAsync(
      '/usr/bin/ffmpeg',
      ['-threads', '0', '-i', filePath, '-af', 'volumedetect', '-f', 'null', '-'],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    const meanMatch = /mean_volume:\s*([-\d.]+)\s*dB/.exec(stderr || '');
    const maxMatch = /max_volume:\s*([-\d.]+)\s*dB/.exec(stderr || '');
    const meanDb = meanMatch ? Number.parseFloat(meanMatch[1]) : -30;
    const maxDb = maxMatch ? Number.parseFloat(maxMatch[1]) : -10;
    const isSilent =
      (Number.isFinite(maxDb) && maxDb < -44) ||
      (Number.isFinite(meanDb) && meanDb < -60 && maxDb < -38);
    return { meanDb, maxDb, isSilent };
  } catch {
    return { meanDb: -30, maxDb: -10, isSilent: false };
  }
}

async function encodeNormalizedSpeechMp3(
  inputPath: string,
  outputPath: string,
  speedMode: SpeedMode = 'balanced'
): Promise<string> {
  const attempts: Array<{ label: string; af?: string }> =
    speedMode === 'fast'
      ? [
          { label: SPEECH_FILTER_FAST, af: SPEECH_FILTER_FAST },
          { label: SPEECH_FILTER_FALLBACK, af: SPEECH_FILTER_FALLBACK },
          { label: 'plain-16khz-mono-pcm-decode' },
        ]
      : [
          { label: SPEECH_FILTER_CHAIN, af: SPEECH_FILTER_CHAIN },
          { label: SPEECH_FILTER_FALLBACK, af: SPEECH_FILTER_FALLBACK },
          { label: 'plain-16khz-mono-pcm-decode' },
        ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    try {
      const args = ['-y', '-threads', '0', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000'];
      if (attempt.af) {
        args.push('-af', attempt.af);
      }
      args.push('-c:a', 'libmp3lame', '-b:a', '64k', outputPath);
      await execFileAsync('/usr/bin/ffmpeg', args, { maxBuffer: 8 * 1024 * 1024 });
      return attempt.label;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function normalizeBufferWithFfmpeg(
  inputBuffer: Buffer,
  fileName?: string,
  mimeType?: string,
  speedMode: SpeedMode = 'balanced'
): Promise<{ buffer: Buffer; mimeType: string; filterChainUsed: string }> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sgw-ffnorm-'));
  const ext = resolveAudioExt(fileName, mimeType);
  const inputPath = path.join(tempDir, `source.${ext}`);
  const outputPath = path.join(tempDir, 'normalized.mp3');
  try {
    await fs.writeFile(inputPath, inputBuffer);
    const filterChainUsed = await encodeNormalizedSpeechMp3(inputPath, outputPath, speedMode);
    const outBuffer = await fs.readFile(outputPath);
    if (outBuffer.length < 64) {
      throw new Error('FFmpeg 오디오 변환 결과가 비어 있습니다.');
    }
    return { buffer: outBuffer, mimeType: 'audio/mp3', filterChainUsed };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function extractAcousticAnalysisFromMedia(
  inputPath: string,
  expectedSpeakerCount?: number | null,
  maxSeconds = 5400
): Promise<VoiceAcousticAnalysis | undefined> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sgw-pcm-'));
  const pcmPath = path.join(tempDir, 'mono16k.pcm');
  try {
    await execFileAsync(
      '/usr/bin/ffmpeg',
      [
        '-y',
        '-i',
        inputPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-af',
        'aresample=async=1,highpass=f=60,lowpass=f=7600',
        '-t',
        String(maxSeconds),
        '-f',
        's16le',
        '-acodec',
        'pcm_s16le',
        pcmPath,
      ],
      { maxBuffer: 8 * 1024 * 1024 }
    );
    const pcmBuffer = await fs.readFile(pcmPath);
    if (pcmBuffer.byteLength < 3200) {
      return undefined;
    }
    const samples = pcm16BufferToFloat32(pcmBuffer);
    return analyzeAcousticSpeakersFromSamples(samples, {
      sampleRate: 16000,
      expectedSpeakerCount: expectedSpeakerCount ?? null,
    });
  } catch {
    return undefined;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function prepareAudioSessionSegments(
  sessionDir: string,
  inputPath: string,
  expectedSpeakerCount?: number | null,
  options?: {
    speedMode?: SpeedMode;
    segmentSeconds?: 45 | 60 | 90;
    enableAcousticDiarization?: boolean;
    skipSilentSegments?: boolean;
  }
): Promise<{
  durationSeconds: number;
  segments: AudioSessionSegmentMeta[];
  speechCutMode: 'silence-aligned' | 'fixed-interval' | 'single-segment';
  silentSkippedCount: number;
  inputStreamInfo: AudioStreamProbeInfo;
  filterChainUsed: string;
  acousticAnalysis?: VoiceAcousticAnalysis;
}> {
  const speedMode = normalizeSpeedMode(options?.speedMode);
  const targetChunkSec =
    options?.segmentSeconds === 45 || options?.segmentSeconds === 90
      ? options.segmentSeconds
      : 60;
  const maxChunkSec = targetChunkSec + 15;
  const minChunkSec = Math.max(28, targetChunkSec - 18);
  const enableAcoustic = options?.enableAcousticDiarization !== false;
  const checkSilence = options?.skipSilentSegments !== false;

  const inputStreamInfo = await probeAudioStreamInfo(inputPath);
  if (inputStreamInfo.streamCount > 0 && !inputStreamInfo.hasAudioStream) {
    throw new Error(
      '업로드한 미디어 파일에 음성(오디오) 트랙이 포함되어 있지 않습니다. 음성이 녹음된 파일로 다시 시도해 주세요.'
    );
  }
  const durationSeconds = inputStreamInfo.durationSeconds;
  const normalizedPath = path.join(sessionDir, 'normalized-full.mp3');
  const segmentPattern = path.join(sessionDir, 'seg-%03d.mp3');

  // Remove any previously prepared segment files
  const existing = await fs.readdir(sessionDir).catch(() => [] as string[]);
  for (const name of existing) {
    if ((name.startsWith('seg-') || name === 'normalized-full.mp3') && name.endsWith('.mp3')) {
      await fs.unlink(path.join(sessionDir, name)).catch(() => undefined);
    }
  }

  // Pass 1: Normalize speech MP3 AND extract acoustic F0 analysis in PARALLEL
  let filterChainUsed = speedMode === 'fast' ? SPEECH_FILTER_FAST : SPEECH_FILTER_CHAIN;
  let acousticAnalysis: VoiceAcousticAnalysis | undefined;
  try {
    const [encodedChain, acousticResult] = await Promise.all([
      encodeNormalizedSpeechMp3(inputPath, normalizedPath, speedMode),
      enableAcoustic
        ? extractAcousticAnalysisFromMedia(inputPath, expectedSpeakerCount)
        : Promise.resolve(undefined),
    ]);
    filterChainUsed = encodedChain;
    acousticAnalysis = acousticResult;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `오디오 디코딩/정규화 처리에 실패했습니다. 지원 포맷(MP3, M4A, WAV, WEBM, OGG, AAC, FLAC, WMA, AMR, 3GP, MP4/MOV/MKV) 또는 파일 손상 여부를 확인해 주세요. (${detail.slice(0, 140)})`
    );
  }

  const effectiveDuration =
    (await probeAudioDurationSeconds(normalizedPath)) || durationSeconds;
  const silenceMidpoints =
    speedMode !== 'fast' && effectiveDuration > maxChunkSec
      ? await detectSilenceMidpoints(normalizedPath)
      : [];
  const cutTimes = chooseSilenceAlignedCutTimes(
    effectiveDuration,
    silenceMidpoints,
    targetChunkSec,
    minChunkSec,
    maxChunkSec
  );

  let speechCutMode: 'silence-aligned' | 'fixed-interval' | 'single-segment' =
    'single-segment';

  if (cutTimes.length > 0) {
    speechCutMode =
      silenceMidpoints.length > 0 ? 'silence-aligned' : 'fixed-interval';
    await execFileAsync('/usr/bin/ffmpeg', [
      '-y',
      '-i',
      normalizedPath,
      '-c',
      'copy',
      '-f',
      'segment',
      '-segment_times',
      cutTimes.join(','),
      '-reset_timestamps',
      '1',
      segmentPattern,
    ]);
  } else if (effectiveDuration > maxChunkSec) {
    speechCutMode = 'fixed-interval';
    await execFileAsync('/usr/bin/ffmpeg', [
      '-y',
      '-i',
      normalizedPath,
      '-c',
      'copy',
      '-f',
      'segment',
      '-segment_time',
      String(targetChunkSec),
      '-reset_timestamps',
      '1',
      segmentPattern,
    ]);
  } else {
    await fs.rename(normalizedPath, path.join(sessionDir, 'seg-000.mp3'));
  }

  await fs.unlink(normalizedPath).catch(() => undefined);

  const segFiles = (await fs.readdir(sessionDir))
    .filter((f) => /^seg-\d+\.mp3$/.test(f))
    .sort();

  // Probe all generated segments concurrently (up to 4x) instead of sequentially
  const probedList = await runWithConcurrency(segFiles, 4, async (fileName, i) => {
    const fullPath = path.join(sessionDir, fileName);
    const [stat, probedSegDuration, vol] = await Promise.all([
      fs.stat(fullPath),
      probeAudioDurationSeconds(fullPath),
      checkSilence
        ? probeSegmentVolume(fullPath)
        : Promise.resolve({ meanDb: -24, maxDb: -6, isSilent: false }),
    ]);
    return { index: i, fileName, statSize: stat.size, probedSegDuration, vol };
  });

  const segments: AudioSessionSegmentMeta[] = [];
  let runningOffset = 0;
  let silentSkippedCount = 0;

  for (const item of probedList) {
    if (checkSilence && item.vol.isSilent) {
      silentSkippedCount += 1;
    }
    const segDuration =
      item.probedSegDuration > 0
        ? Math.round(item.probedSegDuration)
        : Math.max(
            1,
            Math.round(effectiveDuration / Math.max(1, segFiles.length)) || targetChunkSec
          );

    segments.push({
      index: item.index,
      fileName: item.fileName,
      offsetSeconds: Math.round(runningOffset),
      durationSeconds: segDuration,
      byteLength: item.statSize,
      isSilent: checkSilence ? item.vol.isSilent : false,
      meanVolumeDb: item.vol.meanDb,
      maxVolumeDb: item.vol.maxDb,
    });
    runningOffset += item.probedSegDuration > 0 ? item.probedSegDuration : segDuration;
  }

  return {
    durationSeconds:
      effectiveDuration > 0
        ? Math.round(effectiveDuration)
        : Math.round(runningOffset),
    segments,
    speechCutMode,
    silentSkippedCount,
    inputStreamInfo,
    filterChainUsed,
    acousticAnalysis,
  };
}

interface SgwStoreData {
  meetings: MeetingMemo[];
  directory: DirectoryContact[];
  emailLogs: EmailDispatchRecord[];
  schedules: ProjectScheduleItem[];
  todos: CompanyTodoItem[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'sgw-store.json');

async function ensureStore(): Promise<SgwStoreData> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SgwStoreData>;
    return {
      meetings: Array.isArray(parsed.meetings)
        ? parsed.meetings
        : structuredClone(INITIAL_SEED_MEETINGS),
      directory: Array.isArray(parsed.directory)
        ? parsed.directory
        : structuredClone(INITIAL_DIRECTORY_CONTACTS),
      emailLogs: Array.isArray(parsed.emailLogs)
        ? parsed.emailLogs
        : structuredClone(INITIAL_EMAIL_LOGS),
      schedules: Array.isArray(parsed.schedules)
        ? parsed.schedules
        : structuredClone(INITIAL_PROJECT_SCHEDULES),
      todos: Array.isArray(parsed.todos)
        ? parsed.todos
        : structuredClone(INITIAL_COMPANY_TODOS),
    };
  } catch {
    const initial: SgwStoreData = {
      meetings: structuredClone(INITIAL_SEED_MEETINGS),
      directory: structuredClone(INITIAL_DIRECTORY_CONTACTS),
      emailLogs: structuredClone(INITIAL_EMAIL_LOGS),
      schedules: structuredClone(INITIAL_PROJECT_SCHEDULES),
      todos: structuredClone(INITIAL_COMPANY_TODOS),
    };
    await fs.writeFile(STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
}

async function saveStore(data: SgwStoreData): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(STORE_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

const groqRotator = new GroqKeyRotator(process.env);

function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY;
  return Boolean(apiKey && apiKey.trim() && apiKey !== 'MY_GEMINI_API_KEY');
}

function getGeminiClientOptional(): GoogleGenAI | null {
  if (!isGeminiConfigured()) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGeminiClient(): GoogleGenAI {
  const client = getGeminiClientOptional();
  if (!client) {
    throw new Error(
      'GROQ_API_KEY_1~5 또는 GEMINI_API_KEY가 설정되지 않았습니다. Settings > Secrets 패널에서 API 키를 확인해 주세요.'
    );
  }
  return client;
}

function isApiKeyMissingError(msg: string): boolean {
  return msg.includes('GEMINI_API_KEY') || msg.includes('GROQ_API_KEY');
}

function parseJsonObjectLenient(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned || '{}') as Record<string, unknown>;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<
        string,
        unknown
      >;
    }
    throw new Error('AI 응답 JSON 파싱에 실패했습니다.');
  }
}

async function throwGroqHttpError(res: Response, fallbackMsg: string): Promise<never> {
  const retryAfterRaw = res.headers.get('retry-after');
  const retryAfterSec = retryAfterRaw ? Number.parseFloat(retryAfterRaw) : undefined;
  let detail = '';
  try {
    const text = await res.text();
    const parsed = JSON.parse(text) as { error?: { message?: string } };
    detail = parsed.error?.message || text.slice(0, 180);
  } catch {
    // ignore read error
  }
  throw new GroqHttpError(
    detail ? `Groq API (${res.status}): ${detail}` : `${fallbackMsg} (HTTP ${res.status})`,
    res.status,
    Number.isFinite(retryAfterSec) ? retryAfterSec : undefined
  );
}

async function callGroqWhisperTranscription(params: {
  apiKey: string;
  audioBuffer: Buffer;
  mimeType: string;
  fileName?: string;
  promptHint?: string;
  language?: MeetingLanguageCode;
  modelOverride?: string;
}): Promise<{
  text: string;
  segments: WhisperSegmentLike[];
  modelUsed: string;
  detectedLanguage?: MeetingLanguageCode;
  rawDetectedLanguage?: string;
}> {
  const models = params.modelOverride
    ? [params.modelOverride]
    : (['whisper-large-v3-turbo', 'whisper-large-v3'] as const);
  const ext = resolveAudioExt(params.fileName, params.mimeType);
  const uploadName = `segment.${ext}`;
  const langMode = normalizeDetectedLanguageCode(params.language);
  let lastErr: unknown;

  for (const model of models) {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.audioBuffer)], {
      type: params.mimeType || 'audio/mp3',
    });
    form.append('file', blob, uploadName);
    form.append('model', model);
    if (langMode !== 'auto' && /^[a-z]{2}$/i.test(langMode)) {
      form.append('language', langMode.toLowerCase());
    }
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    form.append('temperature', '0');
    if (params.promptHint && params.promptHint.trim()) {
      form.append('prompt', params.promptHint.trim().slice(0, 600));
    }

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: form,
      signal: AbortSignal.timeout(45_000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        text?: string;
        language?: string;
        segments?: WhisperSegmentLike[];
      };
      const cleanText = (data.text || '').trim();
      const rawLang = String(data.language || '').trim();
      const normLang = normalizeDetectedLanguageCode(rawLang);
      const fallbackTextLang =
        normLang !== 'auto' ? normLang : detectLanguageFromTextSample(cleanText);
      return {
        text: cleanText,
        segments: Array.isArray(data.segments) ? data.segments : [],
        modelUsed: model,
        detectedLanguage: fallbackTextLang !== 'auto' ? fallbackTextLang : undefined,
        rawDetectedLanguage: rawLang || undefined,
      };
    }

    if (res.status === 404 || res.status === 400) {
      try {
        await throwGroqHttpError(res, 'Groq Whisper 호출 실패');
      } catch (err) {
        lastErr = err;
        continue;
      }
    }
    await throwGroqHttpError(res, 'Groq Whisper 호출 실패');
  }

  throw lastErr instanceof Error ? lastErr : new Error('Groq Whisper 전사에 실패했습니다.');
}

async function callGroqChatJson(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  modelOverride?: string;
}): Promise<{ parsed: Record<string, unknown>; modelUsed: string }> {
  const models = params.modelOverride
    ? [params.modelOverride]
    : (['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] as const);
  let lastErr: unknown;

  for (const model of models) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.15,
        max_completion_tokens: 8192,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content || '{}';
      return {
        parsed: parseJsonObjectLenient(content),
        modelUsed: model,
      };
    }

    if (res.status === 404 || res.status === 400) {
      try {
        await throwGroqHttpError(res, 'Groq LLM 호출 실패');
      } catch (err) {
        lastErr = err;
        continue;
      }
    }
    await throwGroqHttpError(res, 'Groq LLM 호출 실패');
  }

  throw lastErr instanceof Error ? lastErr : new Error('Groq 텍스트 분석에 실패했습니다.');
}

async function callGroqVisionOcr(params: {
  apiKey: string;
  imageBase64: string;
  mimeType: string;
  prompt: string;
}): Promise<{ parsed: Record<string, unknown>; modelUsed: string }> {
  const models = [
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
  ] as const;
  let lastErr: unknown;

  for (const model of models) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_completion_tokens: 2048,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: params.prompt },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${params.mimeType};base64,${params.imageBase64}`,
                },
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content || '{}';
      return {
        parsed: parseJsonObjectLenient(content),
        modelUsed: model,
      };
    }

    if (res.status === 404 || res.status === 400) {
      try {
        await throwGroqHttpError(res, 'Groq Vision OCR 호출 실패');
      } catch (err) {
        lastErr = err;
        continue;
      }
    }
    await throwGroqHttpError(res, 'Groq Vision OCR 호출 실패');
  }

  throw lastErr instanceof Error ? lastErr : new Error('Groq 명함 OCR 판독에 실패했습니다.');
}

async function analyzeMeetingTranscriptWithGemini(params: {
  ai: GoogleGenAI;
  transcriptText: string;
  knownDirectory: DirectoryContact[];
  topicHint?: string;
  location?: string;
  author?: string;
  department?: string;
  acousticAnalysis?: VoiceAcousticAnalysis | null;
  language?: MeetingLanguageCode;
}) {
  const directoryContext = params.knownDirectory
    .map(
      (c) =>
        `- 이름: ${c.name}, 직급: ${c.title}, 회사: ${c.company}, 이메일: ${c.email}`
    )
    .join('\n');
  const acousticContext = formatAcousticPromptContext(params.acousticAnalysis);
  const normLanguage = normalizeDetectedLanguageCode(params.language);
  const languageGuidance =
    normLanguage === 'en'
      ? '\n[감지된 회의 언어: English (en)]\n- 회의 원문이 영어 위주입니다. transcript 원문과 topic/keyTakeaways/actionItems/discussions의 실무 서술은 영어 원어 맥락을 훼손하지 말고 명확히 반영하되(필요 시 영어 회의록 톤 유지), JSON 스키마의 고정 enum 필드(category, priority, status, sentiment)는 지정된 허용값 중에서 선택하세요.'
      : normLanguage !== 'auto'
        ? `\n[감지된 회의 언어: ${normLanguage}]\n- 감지된 회의 언어(${normLanguage}) 맥락과 원문 용어를 정확히 보존하여 구조화하세요.`
        : '';

  const todayIso = new Date().toISOString().slice(0, 10);
  const prompt = `당신은 SGW 스마트 그룹웨어의 최상위 회의록(MINUTES of MEETING) 200% 심층 AI 분석 엔진입니다.
아래 회의 음성 전사문 또는 회의 텍스트를 극도로 면밀하게 분석하여 한 단어의 핵심 정보도 누락 없이 다음을 수행하세요:

[1. 화자 분리 및 인물/음성 매칭 (speakers)]
- 발화 맥락, 호칭, 말투/음성 특징 태그, 등록된 주소록 단서를 조합해 모든 화자를 정확히 분리하세요.
- detectedLabel에는 화자 번호와 함께 음성·역할 특징을 구체적으로 기재하세요(예: "화자 1 (차분한 중저음 · 회의 진행 주도)", "화자 2 (명료한 어조 · 설계/기술 검토)").
- 발화 중 이름·직급·소속회사·이메일이 언급되거나 주소록과 일치하면 assignedName, assignedTitle, assignedCompany, email을 정확히 채우고, 불명확하면 assignedName은 "화자 N", assignedCompany는 "미지정"으로 유지하세요.

[2. 100% 원문 보존 화자별 전사 타임라인 (transcript)]
- 원문 녹취의 모든 발화를 절대 요약·압축·생략·병합하지 말고 **100% 원문 그대로** 시간순으로 구조화하세요.
- 원문에 있는 숫자, 날짜, 시간, 도면번호, 기술 사양, 금액, 담당자, 합의 조건, 반대/우려 의견을 빠짐없이 그대로 보존하세요.

[3. 200% 심층 핵심 요약 (executiveSummary) & 카테고리별 핵심 정리 (keyTakeaways)]
- executiveSummary: 회의 목적·배경, 핵심 합의사항, 기술/일정 결정, 회사별 역할 분담, 주요 리스크 및 다음 조치까지 5~7문장으로 입체적이고 상세하게 요약하세요.
- keyTakeaways: 최소 5개에서 최대 12개까지, 회의에서 나온 모든 결정·일정·기술·리스크·확인사항을 태그를 붙여 구체적으로 도출하세요. (예: "[핵심결정] ...", "[일정·마감] ...", "[기술·사양] ...", "[리스크·보완] ...", "[담당·확인] ...")
- takeawayTimestamps: keyTakeaways 각 항목의 근거 발화가 시작된 정확한 녹음 시각("MM:SS")을 동일 순서 배열로 반환하세요.

[4. 날짜별 실행 과제 및 회사별 To-Do 도표 (actionItems) — 필수 생성]
- 기준일(${todayIso})을 참고해 모든 실행 과제·후속 확인·자료 제출·검토 요청 사항을 하나도 빠짐없이 추출하세요.
- 회의 내용에서 확인·제출·검토·협의·일정이 1건이라도 언급되면 반드시 actionItems 배열에 최소 1건 이상의 구체적인 실행 과제를 생성하세요(빈 배열 금지).
- dueDate는 "YYYY-MM-DD" 형식으로 명확히 기입(상대적 표현 '이번 주 금요일', '내일' 등은 기준일 기반 계산, 기한이 불명확하면 기준일+3일 등 합리적 후속 일자 기입)하고 날짜순으로 정렬하세요.
- 누가(company 담당 회사, assignee 담당자), 언제까지(dueDate), 누구에게(targetRecipient 보고·전달·협의 대상 회사/담당자, 불명확하면 주최사 또는 관련 상대사), 무엇을(task 구체적 실행 내용), priority("긴급" | "높음" | "보통"), status("진행" | "완료" | "리마인드"), alarmEnabled(true), recipientEmail, sourceTimestamp(해당 과업이 언급된 "MM:SS" 시각)을 정확히 채우세요.

[5. 공식 MOM 양식 상세 논의사항 도표 (discussions) & 주최·주관 & 종합 보고서 결론]
- hostCompany: 이번 회의를 주최·소집·주관한 회사명을 판별해 기재하세요(발화 맥락·작성자 소속 기반, 특별히 타사가 아니면 주최사명 또는 SEASTAR).
- hostPerson: 이번 회의를 주최·주관·진행한 담당자 이름(및 직급)을 판별해 기재하세요.
- 공식 MINUTES of MEETING 양식에 들어갈 모든 논의 안건을 번호순으로 누락 없이 정리하세요(discussions 최소 1건 이상 필수 생성).
- 각 안건의 배경 수치/세부 조건/확인사항은 subLines 배열에 빠짐없이 구조화하세요.
- 긴급 기한, 승인 절차, 공식 수신처 지정, 리스크/차질 이슈, 핵심 계약/납기 항목은 isCritical: true로 지정하세요.
- 미결·후속확인 필요는 status: "OPEN", 합의완료·확정은 "CLOSE", 일반 안내/원칙은 "NONE"으로 지정하세요.
- 각 안건의 분위기와 진행 성격을 분석해 sentiment를 반드시 "긍정" | "부정" | "진행 중" | "완료" 중 하나로 판별하세요 (완료/합의종결->완료, 찬성/원활/합의->긍정, 지연/우려/반대/차질/오류->부정, 검토중/미결/확인필요->진행 중).
- sourceTimestamp: 각 안건이 논의된 대표 발화 시점("MM:SS")을 정확히 기재해 클릭 시 해당 발화로 즉시 이동할 수 있게 하세요.
- reportConclusion: 경영진·상대방 보고용 공식 종합 결론 및 차기 회의 우선 안건을 3~4문장으로 반드시 작성하세요.
- projectName: Sedms, WWDMS 등 프로젝트명이 언급되면 정확히 추출하세요(없으면 빈 문자열).

[등록된 참석자·회사 주소록 참고]
${directoryContext || '(등록된 주소록 없음)'}
${acousticContext ? `\n${acousticContext}\n` : ''}${languageGuidance}
[사용자 입력 힌트]
- 안건 힌트: ${params.topicHint || '(자동 추출)'}
- 장소: ${params.location || '(자동 추출 또는 미지정)'}
- 작성자: ${params.author || '(미지정)'}
- 부서: ${params.department || '(미지정)'}

[분석 대상 회의 원문 / 녹취록]
${params.transcriptText}`;

  const response = await params.ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        '모든 응답은 반드시 요청된 JSON 스키마 형식으로만 반환하며, 원문의 발화 내용을 절대 축약하지 않고 100% 보존하고, 요약·핵심정리·실행과제·MOM 도표는 200% 수준으로 상세하고 실무적으로 작성하세요.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          topic: {
            type: Type.STRING,
            description: '회의 안건/주제 한 줄 제목',
          },
          projectName: {
            type: Type.STRING,
            description: '회의에서 논의된 프로젝트명 (예: Sedms, WWDMS, 없으면 빈 문자열)',
          },
          hostCompany: {
            type: Type.STRING,
            description: '회의를 주최·주관한 회사명',
          },
          hostPerson: {
            type: Type.STRING,
            description: '회의 주최자/주관 담당자 성명 및 직급',
          },
          category: {
            type: Type.STRING,
            description:
              '공정·업무협의, 기술·설계미팅, 주간정기회의, 경영·계약협의 중 하나',
          },
          targetEmailDefault: {
            type: Type.STRING,
            description: '대화에서 언급된 상대방 주요 수신 이메일 (없으면 빈 문자열)',
          },
          executiveSummary: {
            type: Type.STRING,
            description: '배경·합의·일정·리스크·역할분담을 모두 포함한 5~7문장의 심층 회의 요약',
          },
          reportConclusion: {
            type: Type.STRING,
            description: '보고서용 종합 결론 및 차기 회의 권고 사항 3~4문장',
          },
          keyTakeaways: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '태그([핵심결정], [일정], [기술], [리스크], [담당])가 포함된 상세 핵심 정리 포인트 5~12개',
          },
          takeawayTimestamps: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '각 keyTakeaways 항목의 근거 발화 타임스탬프(MM:SS) 목록',
          },
          topicKeywords: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '회의 핵심 토픽·도메인 키워드 태그 4~8개 (예: Sedms, 도면승인, 납기일정)',
          },
          speakers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                speakerId: { type: Type.STRING },
                detectedLabel: { type: Type.STRING },
                assignedName: { type: Type.STRING },
                assignedTitle: { type: Type.STRING },
                assignedCompany: { type: Type.STRING },
                email: { type: Type.STRING },
                sampleQuote: { type: Type.STRING },
                utteranceCount: { type: Type.INTEGER },
              },
              required: [
                'speakerId',
                'detectedLabel',
                'assignedName',
                'assignedCompany',
                'sampleQuote',
                'utteranceCount',
              ],
            },
          },
          transcript: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                speakerId: { type: Type.STRING },
                speakerName: { type: Type.STRING },
                speakerTitle: { type: Type.STRING },
                company: { type: Type.STRING },
                timestamp: { type: Type.STRING },
                text: { type: Type.STRING },
              },
              required: ['speakerId', 'speakerName', 'company', 'timestamp', 'text'],
            },
          },
          actionItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                task: { type: Type.STRING },
                assignee: { type: Type.STRING },
                company: { type: Type.STRING },
                targetRecipient: {
                  type: Type.STRING,
                  description: '보고·전달·협의 대상 회사 또는 담당자(누구에게)',
                },
                dueDate: { type: Type.STRING },
                priority: { type: Type.STRING },
                status: { type: Type.STRING },
                alarmEnabled: { type: Type.BOOLEAN },
                recipientEmail: { type: Type.STRING },
                sourceTimestamp: { type: Type.STRING },
              },
              required: ['task', 'assignee', 'company', 'dueDate', 'priority'],
            },
          },
          discussions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                order: { type: Type.INTEGER },
                text: { type: Type.STRING },
                subLines: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                status: { type: Type.STRING },
                sentiment: {
                  type: Type.STRING,
                  description: '긍정, 부정, 진행 중, 완료 중 하나',
                },
                isCritical: { type: Type.BOOLEAN },
                ownerCompany: { type: Type.STRING },
                dueDate: { type: Type.STRING },
                sourceTimestamp: { type: Type.STRING },
              },
              required: ['order', 'text', 'status', 'sentiment', 'isCritical'],
            },
          },
        },
        required: [
          'topic',
          'executiveSummary',
          'keyTakeaways',
          'speakers',
          'transcript',
          'actionItems',
          'discussions',
        ],
      },
    },
  });

  const text = (response.text ?? '{}').trim();
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const reconciled = reconcileFullTranscriptTurns({
    rawTranscribedText: params.transcriptText,
    aiTurns: Array.isArray(parsed.transcript)
      ? (parsed.transcript as Array<Record<string, unknown>>)
      : [],
    aiSpeakers: Array.isArray(parsed.speakers)
      ? (parsed.speakers as Array<Record<string, unknown>>)
      : [],
    knownDirectory: params.knownDirectory,
    acousticAnalysis: params.acousticAnalysis,
  });

  return {
    ...parsed,
    speakers: reconciled.speakers,
    transcript: reconciled.transcript,
    ...(params.acousticAnalysis
      ? { acousticAnalysis: params.acousticAnalysis }
      : {}),
  };
}

function isRetryableGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\b(429|500|502|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|timeout)\b/i.test(msg);
}

async function runWithRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('GEMINI_API_KEY') || attempt >= maxAttempts || !isRetryableGeminiError(err)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
  throw lastError;
}

function buildAudioTranscribePrompt(
  knownDirectory: DirectoryContact[],
  previousContext?: string,
  acousticContext?: string
): string {
  const directoryHint = knownDirectory
    .slice(0, 25)
    .map((d) => `${d.name}(${d.company} ${d.title})`)
    .join(', ');

  const trimmedPrev = (previousContext || '').trim();
  const trimmedAcoustic = (acousticContext || '').trim();

  return `당신은 최고 정밀도의 한국어·다국어 회의 음성 전사 및 화자 분리 엔진입니다.
아래 지침을 100% 준수하여 들리는 모든 발화를 한 마디도 생략하거나 요약하지 말고 원문 그대로 받아적으세요:

1. 화자 분리 (가장 중요):
   - 목소리 음색(남성/여성 추정, 고음/중저음), 기본주파수(F0 Hz) 차이, 말투, 발화 속도, 억양이 바뀔 때마다 반드시 줄바꿈하여 새 화자 태그로 구분하세요.
   - 각 발화는 반드시 "[MM:SS] 화자 N (음성 특징 한 줄): 발화 원문" 형식으로 작성하세요.
   - 예: "[00:08] 화자 1 (차분한 중저음): 네, 오늘 Sedms 공정 회의 시작하겠습니다."
   - 동일 화자라도 긴 발언이 15~20초 이상 이어지면 타임스탬프를 갱신해 문단으로 나누어 적으세요.

2. 100% 원문(Verbatim) 전사:
   - 절대 요약하거나 의역하지 말고, 실제 말한 단어·수치·날짜·시간·도면번호·이메일·영문 기술용어·할일·우려사항을 전부 그대로 텍스트로 옮기세요.
   - 겹치는 발화나 짧은 추임새/동의 표현(예: "네 알겠습니다", "금요일까지 보내드리죠")도 화자별로 누락 없이 기록하세요.
${
  directoryHint
    ? `\n3. 등록된 참석자 이름/회사 발음 참고(실제 발화 시 표기 정확도 향상용, 없는 발화 창작 금지): ${directoryHint}`
    : ''
}${
  trimmedAcoustic ? `\n4. ${trimmedAcoustic}` : ''
}${
  trimmedPrev
    ? `\n5. 직전 구간 화자·문맥 연속성(중복 출력 금지): 직전 구간 마지막 발화는 아래와 같습니다. 동일한 화자 번호(화자 1, 화자 2...)와 표기를 일관되게 유지하고, 직전 구간 내용을 반복 출력하지 말고 오직 이번 오디오 구간에 들리는 발화만 전사하세요.\n[직전 구간 참고]\n${trimmedPrev.slice(-450)}`
    : ''
}`;
}

async function transcribeAudioBufferWithGemini(params: {
  ai: GoogleGenAI;
  base64Audio: string;
  mimeType: string;
  knownDirectory: DirectoryContact[];
  offsetSeconds?: number;
  previousContext?: string;
  acousticContext?: string;
}): Promise<{ transcriptText: string; engineUsed: string }> {
  const transcribePrompt = buildAudioTranscribePrompt(
    params.knownDirectory,
    params.previousContext,
    params.acousticContext
  );
  const offset = Math.max(0, Number(params.offsetSeconds || 0));

  // Primary engine: gemini-3.5-transcribe -> Fallback engine: gemini-4-hydrogen multimodal
  const engines = ['gemini-3.5-transcribe', 'gemini-4-hydrogen'] as const;
  let lastErr: unknown;

  for (const modelName of engines) {
    try {
      const response = await runWithRetry(
        () =>
          params.ai.models.generateContent({
            model: modelName,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: params.mimeType,
                    data: params.base64Audio,
                  },
                },
                {
                  text: transcribePrompt,
                },
              ],
            },
          }),
        2
      );
      const rawText = (response.text ?? '').trim();
      if (rawText) {
        return {
          transcriptText:
            offset > 0 ? shiftTranscriptTimestamps(rawText, offset) : rawText,
          engineUsed: modelName,
        };
      }
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('GEMINI_API_KEY')) {
        throw err;
      }
    }
  }

  if (lastErr) {
    throw lastErr;
  }
  return { transcriptText: '', engineUsed: 'gemini-3.5-transcribe' };
}

async function detectAudioLanguageWithGemini(params: {
  ai: GoogleGenAI;
  base64Audio: string;
  mimeType: string;
}): Promise<{
  language: MeetingLanguageCode;
  rawLanguage: string;
  sampleText: string;
  engineUsed: string;
}> {
  const prompt =
    'Listen to the first few seconds of this meeting audio clip and identify the primary spoken language. Respond ONLY with a JSON object: {"language":"ko|en|ja|zh|es|fr|de|auto","rawLanguage":"korean|english|...","sampleText":"brief verbatim snippet of the opening words"}.';
  const engines = ['gemini-3.5-transcribe', 'gemini-4-hydrogen'] as const;
  let lastErr: unknown;

  for (const modelName of engines) {
    try {
      const response = await runWithRetry(
        () =>
          params.ai.models.generateContent({
            model: modelName,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: params.mimeType,
                    data: params.base64Audio,
                  },
                },
                { text: prompt },
              ],
            },
          }),
        2
      );
      const parsed = parseJsonObjectLenient(response.text ?? '{}');
      const rawLang = String(parsed.rawLanguage || parsed.language || '').trim();
      const sampleText = String(parsed.sampleText || '').trim();
      let code = normalizeDetectedLanguageCode(String(parsed.language || rawLang));
      if (code === 'auto' && sampleText) {
        code = detectLanguageFromTextSample(sampleText);
      }
      return {
        language: code,
        rawLanguage: rawLang || code,
        sampleText,
        engineUsed: modelName,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
  return {
    language: 'auto',
    rawLanguage: '',
    sampleText: '',
    engineUsed: 'gemini-3.5-transcribe',
  };
}

async function detectAudioSessionLanguage(params: {
  sessionDir: string;
  inputPath: string;
  startOffsetSeconds?: number;
  probeSeconds?: number;
}): Promise<{
  language: MeetingLanguageCode;
  rawLanguage: string;
  source: 'audio-probe' | 'fallback';
  probeSeconds: number;
  sampleText?: string;
  engineUsed?: string;
  groqSlotIndex?: number;
  skippedNoApiKey?: boolean;
}> {
  const probeSeconds = Math.max(3, Math.min(20, Math.round(params.probeSeconds || 10)));
  const startOffset = Math.max(0, Math.round(params.startOffsetSeconds || 0));
  const probePath = path.join(params.sessionDir, 'lang-probe.mp3');

  groqRotator.refreshFromEnv(process.env);
  const hasGroq = groqRotator.hasConfiguredKeys();
  const ai = getGeminiClientOptional();

  try {
    const args = ['-y'];
    if (startOffset > 0) {
      args.push('-ss', String(startOffset));
    }
    args.push(
      '-i',
      params.inputPath,
      '-t',
      String(probeSeconds),
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-af',
      SPEECH_FILTER_FALLBACK,
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      probePath
    );
    try {
      await execFileAsync('/usr/bin/ffmpeg', args, { maxBuffer: 4 * 1024 * 1024 });
    } catch {
      // Fallback: extract from segment 0 without -ss/filter
      await execFileAsync(
        '/usr/bin/ffmpeg',
        [
          '-y',
          '-i',
          params.inputPath,
          '-t',
          String(probeSeconds),
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '64k',
          probePath,
        ],
        { maxBuffer: 4 * 1024 * 1024 }
      );
    }

    const probeBuffer = await fs.readFile(probePath).catch(() => Buffer.alloc(0));
    if (probeBuffer.length < 64) {
      return {
        language: 'auto',
        rawLanguage: '',
        source: 'fallback',
        probeSeconds,
        skippedNoApiKey: !hasGroq && !ai,
      };
    }

    if (!hasGroq && !ai) {
      return {
        language: 'auto',
        rawLanguage: '',
        source: 'fallback',
        probeSeconds,
        skippedNoApiKey: true,
      };
    }

    if (hasGroq) {
      try {
        const rotated = await groqRotator.executeWithRotation((apiKey) =>
          callGroqWhisperTranscription({
            apiKey,
            audioBuffer: probeBuffer,
            mimeType: 'audio/mp3',
            fileName: 'lang-probe.mp3',
            language: 'auto',
          })
        );
        const norm =
          rotated.result.detectedLanguage ||
          normalizeDetectedLanguageCode(rotated.result.rawDetectedLanguage) ||
          detectLanguageFromTextSample(rotated.result.text);
        return {
          language: norm,
          rawLanguage: rotated.result.rawDetectedLanguage || norm,
          source: norm !== 'auto' ? 'audio-probe' : 'fallback',
          probeSeconds,
          sampleText: rotated.result.text.slice(0, 140),
          engineUsed: `groq#${rotated.slotIndex}:${rotated.result.modelUsed}`,
          groqSlotIndex: rotated.slotIndex,
        };
      } catch {
        // Fallback to Gemini below if Groq probe fails
      }
    }

    if (ai) {
      const gem = await detectAudioLanguageWithGemini({
        ai,
        base64Audio: probeBuffer.toString('base64'),
        mimeType: 'audio/mp3',
      });
      return {
        language: gem.language,
        rawLanguage: gem.rawLanguage,
        source: gem.language !== 'auto' ? 'audio-probe' : 'fallback',
        probeSeconds,
        sampleText: gem.sampleText.slice(0, 140),
        engineUsed: gem.engineUsed,
      };
    }

    return {
      language: 'auto',
      rawLanguage: '',
      source: 'fallback',
      probeSeconds,
    };
  } finally {
    await fs.unlink(probePath).catch(() => undefined);
  }
}

async function transcribeAudioWithRotatedAi(params: {
  base64Audio: string;
  mimeType: string;
  fileName?: string;
  knownDirectory: DirectoryContact[];
  offsetSeconds?: number;
  durationSeconds?: number;
  previousContext?: string;
  acousticContext?: string;
  acousticAnalysis?: VoiceAcousticAnalysis | null;
  language?: MeetingLanguageCode;
  dualVerify?: boolean;
  speedMode?: SpeedMode;
  allowOfflineFallback?: boolean;
  liveTranscriptHint?: string;
}): Promise<{
  transcriptText: string;
  engineUsed: string;
  groqSlotIndex?: number;
  filteredHallucinationCount?: number;
  detectedLanguage?: MeetingLanguageCode;
  rawDetectedLanguage?: string;
  asrVerification?: DualAsrVerificationSummary;
  requiresApiKeyForVerbatim?: boolean;
}> {
  groqRotator.refreshFromEnv(process.env);
  const offset = Math.max(0, Number(params.offsetSeconds || 0));
  const hasGroq = groqRotator.hasConfiguredKeys();
  const ai = getGeminiClientOptional();
  const speedMode = normalizeSpeedMode(params.speedMode);

  if (!hasGroq && !ai) {
    if (params.allowOfflineFallback === false) {
      throw new Error(
        'GROQ_API_KEY_1~5 또는 GEMINI_API_KEY가 설정되지 않았습니다. Settings > Secrets 패널에서 API 키를 등록해 주세요.'
      );
    }
    const fallbackText = buildAcousticFallbackTranscriptFromAnalysis({
      acousticAnalysis: params.acousticAnalysis,
      liveTranscriptHint: params.liveTranscriptHint,
      offsetStartSec: offset,
      offsetEndSec: params.durationSeconds ? offset + params.durationSeconds : undefined,
      durationSeconds: params.durationSeconds,
      fileName: params.fileName,
    });
    const normLang = normalizeDetectedLanguageCode(params.language);
    const inferredLang =
      normLang !== 'auto' ? normLang : detectLanguageFromTextSample(fallbackText);
    return {
      transcriptText: fallbackText,
      engineUsed: 'acoustic-f0-offline',
      filteredHallucinationCount: 0,
      detectedLanguage: inferredLang !== 'auto' ? inferredLang : undefined,
      requiresApiKeyForVerbatim: true,
      asrVerification: {
        isDualVerified: false,
        activeEngineCount: 0,
        targetEngineCount: 2,
        agreementPercent: 100,
        charDelta: 0,
        selectedEngineId: 'acoustic-f0-offline',
        selectedEngineLabel: 'FFmpeg · F0 성문 음향분석 (오프라인 폴백)',
        verdictSummary:
          '클라우드 ASR 키 미등록 상태로 FFmpeg 음향 정규화 및 F0 성문 화자 타임라인으로 대체 완료',
        engines: [
          {
            engineId: 'groq-whisper-turbo',
            engineLabel: 'Groq Whisper v3 Turbo',
            modelName: 'whisper-large-v3-turbo',
            status: 'unconfigured',
            transcriptText: '',
            charCount: 0,
            filteredHallucinationCount: 0,
            durationMs: 0,
            qualityScore: 0,
            error: 'GROQ_API_KEY_1~5 미등록',
          },
          {
            engineId: 'gemini-transcribe',
            engineLabel: 'Gemini 3.5 Transcribe',
            modelName: 'gemini-3.5-transcribe',
            status: 'unconfigured',
            transcriptText: '',
            charCount: 0,
            filteredHallucinationCount: 0,
            durationMs: 0,
            qualityScore: 0,
            error: 'GEMINI_API_KEY 미등록',
          },
        ],
        diffPairs: [],
      },
    };
  }

  const directoryHint = params.knownDirectory
    .slice(0, 15)
    .map((d) => `${d.name}(${d.company})`)
    .join(', ');
  const cleanedPrev = sanitizeWhisperPromptHint(params.previousContext);
  const promptHint = [
    directoryHint ? `참석자 명단: ${directoryHint}.` : '',
    cleanedPrev,
  ]
    .filter(Boolean)
    .join(' ');
  const audioBuffer = Buffer.from(params.base64Audio, 'base64');

  const runGroqEngine = async (
    engineId: string,
    engineLabel: string,
    modelName: string,
    preferenceRank: number
  ): Promise<DualAsrCandidateInput> => {
    if (!hasGroq) {
      return {
        engineId,
        engineLabel,
        modelName,
        status: 'unconfigured',
        error: 'GROQ_API_KEY_1~5 미등록',
        preferenceRank,
      };
    }
    const t0 = Date.now();
    try {
      const rotated = await groqRotator.executeWithRotation((apiKey) =>
        callGroqWhisperTranscription({
          apiKey,
          audioBuffer,
          mimeType: params.mimeType,
          fileName: params.fileName,
          promptHint,
          language: params.language,
          modelOverride: modelName,
        })
      );
      const aligned = alignWhisperSegmentsWithAcousticsDetailed({
        segments: rotated.result.segments,
        fallbackText: rotated.result.text,
        offsetSeconds: offset,
        acousticAnalysis: params.acousticAnalysis,
      });
      return {
        engineId,
        engineLabel,
        modelName: rotated.result.modelUsed,
        status: 'ok',
        transcriptText: aligned.text.trim(),
        filteredHallucinationCount: aligned.filteredCount,
        durationMs: Date.now() - t0,
        groqSlotIndex: rotated.slotIndex,
        detectedLanguage: rotated.result.detectedLanguage,
        rawDetectedLanguage: rotated.result.rawDetectedLanguage,
        preferenceRank,
      };
    } catch (err) {
      return {
        engineId,
        engineLabel,
        modelName,
        status: 'error',
        durationMs: Date.now() - t0,
        error: err instanceof Error ? err.message : 'Groq Whisper 전사 오류',
        preferenceRank,
      };
    }
  };

  const runGeminiEngine = async (
    preferenceRank: number
  ): Promise<DualAsrCandidateInput> => {
    if (!ai) {
      return {
        engineId: 'gemini-transcribe',
        engineLabel: 'Gemini 3.5 Transcribe',
        modelName: 'gemini-3.5-transcribe',
        status: 'unconfigured',
        error: 'GEMINI_API_KEY 미등록',
        preferenceRank,
      };
    }
    const t0 = Date.now();
    try {
      const gem = await transcribeAudioBufferWithGemini({
        ai,
        base64Audio: params.base64Audio,
        mimeType: params.mimeType,
        knownDirectory: params.knownDirectory,
        offsetSeconds: offset,
        previousContext: params.previousContext,
        acousticContext: params.acousticContext,
      });
      const textLang = detectLanguageFromTextSample(gem.transcriptText);
      return {
        engineId: 'gemini-transcribe',
        engineLabel: 'Gemini 3.5 Transcribe',
        modelName: gem.engineUsed || 'gemini-3.5-transcribe',
        status: 'ok',
        transcriptText: gem.transcriptText.trim(),
        filteredHallucinationCount: 0,
        durationMs: Date.now() - t0,
        detectedLanguage: textLang !== 'auto' ? textLang : undefined,
        preferenceRank,
      };
    } catch (err) {
      return {
        engineId: 'gemini-transcribe',
        engineLabel: 'Gemini 3.5 Transcribe',
        modelName: 'gemini-3.5-transcribe',
        status: 'error',
        durationMs: Date.now() - t0,
        error: err instanceof Error ? err.message : 'Gemini 음성 전사 오류',
        preferenceRank,
      };
    }
  };

  const useDual = speedMode !== 'fast' && params.dualVerify !== false;
  const asrGraceMs = speedMode === 'precision' ? 0 : 4500;
  let candidates: DualAsrCandidateInput[];

  if (useDual) {
    if (hasGroq && ai) {
      candidates = await raceEnginesWithGrace<DualAsrCandidateInput>(
        [
          {
            promise: runGroqEngine(
              'groq-whisper-turbo',
              'Groq Whisper v3 Turbo',
              'whisper-large-v3-turbo',
              0
            ),
            onTimeout: () => ({
              engineId: 'groq-whisper-turbo',
              engineLabel: 'Groq Whisper v3 Turbo',
              modelName: 'whisper-large-v3-turbo',
              status: 'skipped',
              error: '고속 제한시간 초과로 선행 엔진 채택',
              preferenceRank: 0,
            }),
          },
          {
            promise: runGeminiEngine(1),
            onTimeout: () => ({
              engineId: 'gemini-transcribe',
              engineLabel: 'Gemini 3.5 Transcribe',
              modelName: 'gemini-3.5-transcribe',
              status: 'skipped',
              error: '고속 제한시간 초과로 선행 엔진 채택',
              preferenceRank: 1,
            }),
          },
        ],
        (r) => r.status === 'ok' && Boolean(r.transcriptText?.trim()),
        asrGraceMs
      );
    } else if (hasGroq) {
      candidates = await raceEnginesWithGrace<DualAsrCandidateInput>(
        [
          {
            promise: runGroqEngine(
              'groq-whisper-turbo',
              'Groq Whisper v3 Turbo',
              'whisper-large-v3-turbo',
              0
            ),
            onTimeout: () => ({
              engineId: 'groq-whisper-turbo',
              engineLabel: 'Groq Whisper v3 Turbo',
              modelName: 'whisper-large-v3-turbo',
              status: 'skipped',
              error: '고속 제한시간 초과로 선행 엔진 채택',
              preferenceRank: 0,
            }),
          },
          {
            promise: runGroqEngine(
              'groq-whisper-v3',
              'Groq Whisper Large v3',
              'whisper-large-v3',
              1
            ),
            onTimeout: () => ({
              engineId: 'groq-whisper-v3',
              engineLabel: 'Groq Whisper Large v3',
              modelName: 'whisper-large-v3',
              status: 'skipped',
              error: '고속 제한시간 초과로 선행 엔진 채택',
              preferenceRank: 1,
            }),
          },
        ],
        (r) => r.status === 'ok' && Boolean(r.transcriptText?.trim()),
        asrGraceMs
      );
    } else {
      candidates = await Promise.all([
        runGeminiEngine(0),
        Promise.resolve({
          engineId: 'groq-whisper-turbo',
          engineLabel: 'Groq Whisper v3 Turbo',
          modelName: 'whisper-large-v3-turbo',
          status: 'unconfigured',
          error: 'GROQ_API_KEY_1~5 미등록',
          preferenceRank: 1,
        } satisfies DualAsrCandidateInput),
      ]);
    }
  } else {
    const primary = hasGroq
      ? await runGroqEngine('groq-whisper-turbo', 'Groq Whisper v3 Turbo', 'whisper-large-v3-turbo', 0)
      : await runGeminiEngine(0);
    candidates = [primary];
  }

  const compared = compareDualAsrResults(candidates);
  if (!compared.verifiedTranscript && compared.summary.activeEngineCount === 0) {
    const firstErr = candidates.find((c) => c.error)?.error;
    throw new Error(firstErr || '음성 인식 전사에 실패했습니다.');
  }

  return {
    transcriptText: compared.verifiedTranscript,
    engineUsed: compared.selectedEngineId,
    groqSlotIndex: compared.groqSlotIndex,
    filteredHallucinationCount: compared.filteredHallucinationCount,
    detectedLanguage: compared.detectedLanguage,
    rawDetectedLanguage: compared.rawDetectedLanguage,
    asrVerification: compared.summary,
  };
}

async function analyzeMeetingWithRotatedAi(params: {
  transcriptText: string;
  knownDirectory: DirectoryContact[];
  topicHint?: string;
  location?: string;
  author?: string;
  department?: string;
  acousticAnalysis?: VoiceAcousticAnalysis | null;
  language?: MeetingLanguageCode;
  speedMode?: SpeedMode;
  tripleVerify?: boolean;
  allowOfflineFallback?: boolean;
}): Promise<{
  analysis: Record<string, unknown>;
  tripleAnalysisSummary: TripleAnalysisSummary;
  engineUsed: string;
  groqSlotIndex?: number;
  requiresApiKeyForVerbatim?: boolean;
}> {
  groqRotator.refreshFromEnv(process.env);
  const hasGroq = groqRotator.hasConfiguredKeys();
  const ai = getGeminiClientOptional();
  const normLanguage = normalizeDetectedLanguageCode(params.language);
  const speedMode = normalizeSpeedMode(params.speedMode);

  if (!hasGroq && !ai) {
    if (params.allowOfflineFallback === false) {
      throw new Error(
        'GROQ_API_KEY_1~5 또는 GEMINI_API_KEY가 설정되지 않았습니다. Settings > Secrets 패널에서 API 키를 등록해 주세요.'
      );
    }
    const localAnalysis = buildLocalFallbackAnalysisFromTranscript({
      transcriptText: params.transcriptText,
      knownDirectory: params.knownDirectory,
      acousticAnalysis: params.acousticAnalysis,
      topicHint: params.topicHint,
      author: params.author,
      language: normLanguage,
    });
    const localSummary = buildLocalTripleFallbackSummary(
      localAnalysis,
      '서버 AI 키(GROQ_API_KEY_1~5 또는 GEMINI_API_KEY) 미등록 상태로 음향 F0 분석 및 로컬 구조화를 완료했습니다.'
    );
    const reconciled = reconcileFullTranscriptTurns({
      rawTranscribedText: params.transcriptText,
      aiTurns: Array.isArray(localAnalysis.transcript)
        ? (localAnalysis.transcript as Array<Record<string, unknown>>)
        : [],
      aiSpeakers: Array.isArray(localAnalysis.speakers)
        ? (localAnalysis.speakers as Array<Record<string, unknown>>)
        : [],
      knownDirectory: params.knownDirectory,
      acousticAnalysis: params.acousticAnalysis,
    });
    return {
      analysis: {
        ...localAnalysis,
        speakers: reconciled.speakers,
        transcript: reconciled.transcript,
        ...(params.acousticAnalysis
          ? { acousticAnalysis: params.acousticAnalysis }
          : {}),
        tripleAnalysisSummary: localSummary,
      },
      tripleAnalysisSummary: localSummary,
      engineUsed: 'local-acoustic-structurer',
      requiresApiKeyForVerbatim: true,
    };
  }

  const directoryContext = params.knownDirectory
    .map(
      (c) =>
        `- 이름: ${c.name}, 직급: ${c.title}, 회사: ${c.company}, 이메일: ${c.email}`
    )
    .join('\n');
  const acousticContext = formatAcousticPromptContext(params.acousticAnalysis);
  const todayIso = new Date().toISOString().slice(0, 10);
  const languageGuidance =
    normLanguage === 'en'
      ? '\n[감지된 회의 언어: English (en)]\n- 회의 원문이 영어 위주입니다. transcript 원문과 topic/keyTakeaways/actionItems/discussions 내용은 영어 원어 맥락을 정확히 반영하되, 고정 enum 필드(category, priority, status, sentiment)는 스키마 허용값 중 하나를 사용하세요.'
      : normLanguage !== 'auto'
        ? `\n[감지된 회의 언어: ${normLanguage}]\n- 감지된 회의 언어(${normLanguage}) 원문 표현을 훼손 없이 반영하세요.`
        : '';

  const systemInstruction =
    '당신은 SGW 스마트 그룹웨어의 최상위 회의록(MINUTES of MEETING) 200% 심층 AI 분석 엔진입니다. 반드시 유효한 JSON 객체 하나만 반환하세요. 원문의 발화를 절대 요약하거나 생략하지 말고 100% 그대로 transcript 배열에 보존하세요.';

  const userPrompt = `기준일(${todayIso})과 아래 회의 원문을 분석해 반드시 다음 JSON 스키마 키를 모두 포함한 JSON 객체로 응답하세요:
{
  "topic": "회의 안건 한 줄 제목",
  "projectName": "프로젝트명(없으면 빈 문자열)",
  "hostCompany": "주최 회사명",
  "hostPerson": "주최/진행자 이름 및 직급",
  "category": "공정·업무협의 | 기술·설계미팅 | 주간정기회의 | 경영·계약협의 중 택1",
  "targetEmailDefault": "주요 수신 이메일(없으면 빈 문자열)",
  "executiveSummary": "배경·합의·일정·리스크·역할분담을 포함한 5~7문장 심층 요약",
  "reportConclusion": "종합 결론 및 차기 회의 권고 3~4문장",
  "keyTakeaways": ["[핵심결정] ...", "[일정·마감] ...", "... (5~12개)"],
  "takeawayTimestamps": ["MM:SS", "..."],
  "topicKeywords": ["핵심토픽1", "핵심토픽2", "... (4~8개)"],
  "speakers": [{ "speakerId": "SPK-1", "detectedLabel": "화자 1 (...)", "assignedName": "", "assignedTitle": "", "assignedCompany": "", "email": "", "sampleQuote": "", "utteranceCount": 1 }],
  "transcript": [{ "speakerId": "SPK-1", "speakerName": "", "speakerTitle": "", "company": "", "timestamp": "00:00", "text": "원문 발화 그대로" }],
  "actionItems": [{ "task": "구체적 실행 과제", "assignee": "담당자", "company": "담당회사", "targetRecipient": "대상", "dueDate": "YYYY-MM-DD", "priority": "긴급|높음|보통", "status": "진행|완료|리마인드", "alarmEnabled": true, "recipientEmail": "", "sourceTimestamp": "MM:SS" }],
  "discussions": [{ "order": 1, "text": "안건 제목", "subLines": ["세부 사항"], "status": "OPEN|CLOSE|NONE", "sentiment": "긍정|부정|진행 중|완료", "isCritical": false, "ownerCompany": "", "dueDate": "YYYY-MM-DD", "sourceTimestamp": "MM:SS" }]
}

[주소록 참고]
${directoryContext || '(등록된 주소록 없음)'}
${acousticContext ? `\n${acousticContext}\n` : ''}${languageGuidance}
[힌트]
안건: ${params.topicHint || '(자동)'}, 장소: ${params.location || '(자동)'}, 작성자: ${params.author || '(미지정)'}, 부서: ${params.department || '(미지정)'}, 언어: ${normLanguage}

[회의 원문]
${params.transcriptText}`;

  const runGroqAnalysisEngine = async (
    engineId: string,
    engineLabel: string,
    modelName: string
  ): Promise<TripleAnalysisCandidateInput> => {
    if (!hasGroq) {
      return {
        engineId,
        engineLabel,
        modelName,
        status: 'unconfigured',
        error: 'GROQ_API_KEY_1~5 미등록',
      };
    }
    const t0 = Date.now();
    try {
      const rotated = await groqRotator.executeWithRotation((apiKey) =>
        callGroqChatJson({
          apiKey,
          systemInstruction,
          userPrompt,
          modelOverride: modelName,
        })
      );
      return {
        engineId,
        engineLabel,
        modelName: rotated.result.modelUsed,
        status: 'ok',
        durationMs: Date.now() - t0,
        groqSlotIndex: rotated.slotIndex,
        analysis: rotated.result.parsed,
      };
    } catch (err) {
      return {
        engineId,
        engineLabel,
        modelName,
        status: 'error',
        durationMs: Date.now() - t0,
        error: err instanceof Error ? err.message : 'Groq AI 분석 오류',
      };
    }
  };

  const runGeminiAnalysisEngine = async (): Promise<TripleAnalysisCandidateInput> => {
    if (!ai) {
      return {
        engineId: 'gemini-hydrogen',
        engineLabel: 'Gemini 4 Hydrogen',
        modelName: 'gemini-4-hydrogen',
        status: 'unconfigured',
        error: 'GEMINI_API_KEY 미등록',
      };
    }
    const t0 = Date.now();
    try {
      const gemAnalysis = await analyzeMeetingTranscriptWithGemini({
        ai,
        transcriptText: params.transcriptText,
        knownDirectory: params.knownDirectory,
        topicHint: params.topicHint,
        location: params.location,
        author: params.author,
        department: params.department,
        acousticAnalysis: params.acousticAnalysis,
        language: normLanguage,
      });
      return {
        engineId: 'gemini-hydrogen',
        engineLabel: 'Gemini 4 Hydrogen',
        modelName: 'gemini-4-hydrogen',
        status: 'ok',
        durationMs: Date.now() - t0,
        analysis: gemAnalysis as Record<string, unknown>,
      };
    } catch (err) {
      return {
        engineId: 'gemini-hydrogen',
        engineLabel: 'Gemini 4 Hydrogen',
        modelName: 'gemini-4-hydrogen',
        status: 'error',
        durationMs: Date.now() - t0,
        error: err instanceof Error ? err.message : 'Gemini AI 분석 오류',
      };
    }
  };

  const useTriple = speedMode !== 'fast' && params.tripleVerify !== false;
  const analysisGraceMs = speedMode === 'precision' ? 0 : 5500;
  let candidates: TripleAnalysisCandidateInput[];

  if (!useTriple) {
    const fastest = hasGroq
      ? await runGroqAnalysisEngine(
          'groq-llama-70b',
          'Groq Llama 3.3 70B',
          'llama-3.3-70b-versatile'
        )
      : await runGeminiAnalysisEngine();
    candidates = [fastest];
  } else {
    candidates = await raceEnginesWithGrace<TripleAnalysisCandidateInput>(
      [
        {
          promise: runGroqAnalysisEngine(
            'groq-llama-70b',
            'Groq Llama 3.3 70B',
            'llama-3.3-70b-versatile'
          ),
          onTimeout: () => ({
            engineId: 'groq-llama-70b',
            engineLabel: 'Groq Llama 3.3 70B',
            modelName: 'llama-3.3-70b-versatile',
            status: 'fallback',
            error: '고속 제한시간(5.5초) 초과로 선행 합의 채택',
          }),
        },
        {
          promise: runGroqAnalysisEngine(
            'groq-llama-8b',
            'Groq Llama 3.1 8B',
            'llama-3.1-8b-instant'
          ),
          onTimeout: () => ({
            engineId: 'groq-llama-8b',
            engineLabel: 'Groq Llama 3.1 8B',
            modelName: 'llama-3.1-8b-instant',
            status: 'fallback',
            error: '고속 제한시간(5.5초) 초과로 선행 합의 채택',
          }),
        },
        {
          promise: runGeminiAnalysisEngine(),
          onTimeout: () => ({
            engineId: 'gemini-hydrogen',
            engineLabel: 'Gemini 4 Hydrogen',
            modelName: 'gemini-4-hydrogen',
            status: 'fallback',
            error: '고속 제한시간(5.5초) 초과로 선행 합의 채택',
          }),
        },
      ],
      (r) => r.status === 'ok' && Boolean(r.analysis),
      analysisGraceMs
    );
  }

  const anyOk = candidates.some((c) => c.status === 'ok' && c.analysis);
  if (!anyOk) {
    const firstErr = candidates.find((c) => c.status === 'error' && c.error)?.error;
    throw new Error(
      firstErr ||
        'GROQ_API_KEY_1~5 또는 GEMINI_API_KEY가 설정되지 않았습니다. Settings > Secrets 패널에서 API 키를 등록해 주세요.'
    );
  }

  const { mergedAnalysis, summary } = synthesizeTripleEngineAnalysis(
    candidates,
    params.transcriptText
  );

  const reconciled = reconcileFullTranscriptTurns({
    rawTranscribedText: params.transcriptText,
    aiTurns: Array.isArray(mergedAnalysis.transcript)
      ? (mergedAnalysis.transcript as Array<Record<string, unknown>>)
      : [],
    aiSpeakers: Array.isArray(mergedAnalysis.speakers)
      ? (mergedAnalysis.speakers as Array<Record<string, unknown>>)
      : [],
    knownDirectory: params.knownDirectory,
    acousticAnalysis: params.acousticAnalysis,
  });

  const primaryWinner = candidates.find(
    (c) => c.engineId === summary.selectedPrimaryEngineId
  );

  return {
    analysis: {
      ...mergedAnalysis,
      speakers: reconciled.speakers,
      transcript: reconciled.transcript,
      ...(params.acousticAnalysis
        ? { acousticAnalysis: params.acousticAnalysis }
        : {}),
      tripleAnalysisSummary: summary,
    },
    tripleAnalysisSummary: summary,
    engineUsed: `${summary.selectedPrimaryEngineId}(${summary.activeEngineCount}/${candidates.length})`,
    groqSlotIndex: primaryWinner?.groqSlotIndex,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '80mb' }));

  app.get('/api/health', (_req, res) => {
    groqRotator.refreshFromEnv(process.env);
    const geminiOk = isGeminiConfigured();
    const groqSnapshot = groqRotator.getSnapshot();
    res.json({
      ok: true,
      service: 'sgw-meeting-memo',
      aiConfigured: geminiOk || groqSnapshot.configuredCount > 0,
      geminiConfigured: geminiOk,
      groqConfiguredCount: groqSnapshot.configuredCount,
      parallelConcurrency: DEFAULT_PARALLEL_CONCURRENCY,
      groqRotation: groqSnapshot,
    });
  });

  app.get('/api/ai/groq-status', (_req, res) => {
    groqRotator.refreshFromEnv(process.env);
    res.json({
      ok: true,
      parallelConcurrency: DEFAULT_PARALLEL_CONCURRENCY,
      rotation: groqRotator.getSnapshot(),
    });
  });

  app.get('/api/bootstrap', async (_req, res) => {
    try {
      const store = await ensureStore();
      res.json(store);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '데이터 로드 중 오류가 발생했습니다.',
      });
    }
  });

  app.post('/api/meetings', async (req, res) => {
    try {
      const incoming = req.body as Partial<MeetingMemo>;
      if (!incoming || !incoming.topic?.trim() || !incoming.author?.trim()) {
        res.status(400).json({
          error: '회의 안건(Topic)과 작성자는 필수 입력 항목입니다.',
        });
        return;
      }

      const store = await ensureStore();
      const now = new Date();
      const id = incoming.id?.trim() || `mom-${crypto.randomUUID().slice(0, 8)}`;
      const existingIdx = store.meetings.findIndex((m) => m.id === id);

      const saved: MeetingMemo = {
        id,
        docNumber:
          incoming.docNumber?.trim() ||
          generateDocumentCode(now, store.meetings.length + 1),
        organizationName: incoming.organizationName?.trim() || '',
        organizationSubtitle: incoming.organizationSubtitle?.trim() || '',
        department: incoming.department?.trim() || '',
        pageLabel: incoming.pageLabel?.trim() || '1/1 페이지',
        author: incoming.author.trim(),
        hostCompany: incoming.hostCompany?.trim() || undefined,
        hostPerson: incoming.hostPerson?.trim() || undefined,
        createdDate: incoming.createdDate?.trim() || formatAutoDocDate(now),
        meetingDateTime:
          incoming.meetingDateTime?.trim() || formatAutoMeetingDateTime(now),
        location: incoming.location?.trim() || '',
        topic: incoming.topic.trim(),
        category: incoming.category || '공정·업무협의',
        groupwareStatus: incoming.groupwareStatus || 'SGW 등록완료',
        registeredAt: incoming.registeredAt || now.toISOString(),
        targetEmailDefault: incoming.targetEmailDefault?.trim() || '',
        extraRecipientEmails: Array.isArray(incoming.extraRecipientEmails)
          ? incoming.extraRecipientEmails
          : [],
        attendees: Array.isArray(incoming.attendees) ? incoming.attendees : [],
        speakers: Array.isArray(incoming.speakers) ? incoming.speakers : [],
        acousticAnalysis: incoming.acousticAnalysis || undefined,
        transcript: Array.isArray(incoming.transcript) ? incoming.transcript : [],
        rawInputText: incoming.rawInputText || '',
        executiveSummary: incoming.executiveSummary || '',
        reportConclusion: incoming.reportConclusion || '',
        keyTakeaways: Array.isArray(incoming.keyTakeaways)
          ? incoming.keyTakeaways
          : [],
        takeawayTimestamps: Array.isArray(incoming.takeawayTimestamps)
          ? incoming.takeawayTimestamps.map((t) => String(t || ''))
          : undefined,
        actionItems: Array.isArray(incoming.actionItems)
          ? incoming.actionItems
          : [],
        discussions: Array.isArray(incoming.discussions)
          ? incoming.discussions
          : [],
        projectName: incoming.projectName?.trim() || '',
        linkedScheduleId: incoming.linkedScheduleId?.trim() || undefined,
        topicKeywords: Array.isArray(incoming.topicKeywords)
          ? incoming.topicKeywords.map((k) => String(k || '').trim()).filter(Boolean)
          : undefined,
        suppressedTopicKeywords: Array.isArray(incoming.suppressedTopicKeywords)
          ? incoming.suppressedTopicKeywords
              .map((k) => String(k || '').trim())
              .filter(Boolean)
          : undefined,
        asrVerification: incoming.asrVerification || undefined,
        tripleAnalysisSummary: incoming.tripleAnalysisSummary || undefined,
      };

      if (existingIdx >= 0) {
        store.meetings[existingIdx] = saved;
      } else {
        store.meetings.unshift(saved);
      }

      if (saved.linkedScheduleId) {
        const sIdx = store.schedules.findIndex(
          (s) => s.id === saved.linkedScheduleId
        );
        if (sIdx >= 0) {
          const syncedAttendees = saved.attendees
            .map((a) => `${a.company} ${a.name}${a.title ? ` ${a.title}` : ''}`.trim())
            .filter(Boolean);
          store.schedules[sIdx] = {
            ...store.schedules[sIdx],
            linkedMeetingId: saved.id,
            attendees:
              syncedAttendees.length > 0
                ? syncedAttendees
                : store.schedules[sIdx].attendees,
          };
        }
      }

      await saveStore(store);
      res.status(201).json({
        meeting: saved,
        meetings: store.meetings,
        schedules: store.schedules,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'SGW 그룹웨어 등록 중 오류가 발생했습니다.',
      });
    }
  });

  app.patch('/api/meetings/:id', async (req, res) => {
    try {
      const store = await ensureStore();
      const idx = store.meetings.findIndex((m) => m.id === req.params.id);
      if (idx < 0) {
        res.status(404).json({ error: '해당 회의록을 찾을 수 없습니다.' });
        return;
      }

      const patch = req.body as Partial<MeetingMemo>;
      store.meetings[idx] = {
        ...store.meetings[idx],
        ...patch,
        id: store.meetings[idx].id,
      };
      await saveStore(store);
      res.json({ meeting: store.meetings[idx], meetings: store.meetings });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '회의록 수정 중 오류가 발생했습니다.',
      });
    }
  });

  app.delete('/api/meetings/:id', async (req, res) => {
    try {
      const store = await ensureStore();
      const next = store.meetings.filter((m) => m.id !== req.params.id);
      if (next.length === store.meetings.length) {
        res.status(404).json({ error: '삭제할 회의록을 찾을 수 없습니다.' });
        return;
      }
      store.meetings = next;
      await saveStore(store);
      res.json({ meetings: store.meetings });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '회의록 삭제 중 오류가 발생했습니다.',
      });
    }
  });

  app.post('/api/schedules', async (req, res) => {
    try {
      const incoming = req.body as Partial<ProjectScheduleItem>;
      if (!incoming?.title?.trim() || !incoming?.date?.trim()) {
        res.status(400).json({
          error: '스케줄 제목과 일자는 필수 입력 항목입니다.',
        });
        return;
      }

      const validStatuses: ProjectScheduleStatus[] = [
        '예정',
        '진행중',
        '완료',
        '지연',
      ];
      const status: ProjectScheduleStatus = validStatuses.includes(
        incoming.status as ProjectScheduleStatus
      )
        ? (incoming.status as ProjectScheduleStatus)
        : '예정';

      const store = await ensureStore();
      const schedule: ProjectScheduleItem = {
        id: `sch-${crypto.randomUUID().slice(0, 8)}`,
        projectName: incoming.projectName?.trim() || 'Sedms',
        title: incoming.title.trim(),
        phase: incoming.phase?.trim() || '협의',
        date: incoming.date.trim(),
        endDate: incoming.endDate?.trim() || undefined,
        timeLabel: incoming.timeLabel?.trim() || undefined,
        attendees: Array.isArray(incoming.attendees)
          ? incoming.attendees.map((a) => String(a).trim()).filter(Boolean)
          : [],
        ownerCompany: incoming.ownerCompany?.trim() || undefined,
        status,
        notes: incoming.notes?.trim() || undefined,
        linkedMeetingId: incoming.linkedMeetingId?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };

      store.schedules.unshift(schedule);
      await saveStore(store);
      res.status(201).json({ schedule, schedules: store.schedules });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '프로젝트 스케줄 등록 중 오류가 발생했습니다.',
      });
    }
  });

  app.patch('/api/schedules/:id', async (req, res) => {
    try {
      const store = await ensureStore();
      const idx = store.schedules.findIndex((s) => s.id === req.params.id);
      if (idx < 0) {
        res.status(404).json({ error: '해당 스케줄을 찾을 수 없습니다.' });
        return;
      }

      const patch = req.body as Partial<ProjectScheduleItem>;
      store.schedules[idx] = {
        ...store.schedules[idx],
        ...patch,
        id: store.schedules[idx].id,
      };
      await saveStore(store);
      res.json({ schedule: store.schedules[idx], schedules: store.schedules });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '프로젝트 스케줄 수정 중 오류가 발생했습니다.',
      });
    }
  });

  app.delete('/api/schedules/:id', async (req, res) => {
    try {
      const store = await ensureStore();
      const next = store.schedules.filter((s) => s.id !== req.params.id);
      if (next.length === store.schedules.length) {
        res.status(404).json({ error: '삭제할 스케줄을 찾을 수 없습니다.' });
        return;
      }
      store.schedules = next;
      await saveStore(store);
      res.json({ schedules: store.schedules });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '프로젝트 스케줄 삭제 중 오류가 발생했습니다.',
      });
    }
  });

  app.post('/api/todos', async (req, res) => {
    try {
      const incoming = req.body as Partial<CompanyTodoItem>;
      if (!incoming?.company?.trim() || !incoming?.task?.trim()) {
        res.status(400).json({
          error: '회사명과 할일 내용은 필수 입력 항목입니다.',
        });
        return;
      }

      const priority: '긴급' | '높음' | '보통' =
        incoming.priority === '긴급' || incoming.priority === '보통'
          ? incoming.priority
          : '높음';

      const store = await ensureStore();
      const todo: CompanyTodoItem = {
        id: `todo-${crypto.randomUUID().slice(0, 8)}`,
        company: incoming.company.trim(),
        projectName: incoming.projectName?.trim() || 'Sedms',
        task: incoming.task.trim(),
        assignee: incoming.assignee?.trim() || '담당자',
        dueDate: incoming.dueDate?.trim() || new Date().toISOString().slice(0, 10),
        priority,
        completed: Boolean(incoming.completed),
        linkedScheduleId: incoming.linkedScheduleId?.trim() || undefined,
        linkedMeetingId: incoming.linkedMeetingId?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };

      store.todos.unshift(todo);
      await saveStore(store);
      res.status(201).json({ todo, todos: store.todos });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '회사별 To-Do 등록 중 오류가 발생했습니다.',
      });
    }
  });

  app.patch('/api/todos/:id', async (req, res) => {
    try {
      const store = await ensureStore();
      const idx = store.todos.findIndex((t) => t.id === req.params.id);
      if (idx < 0) {
        res.status(404).json({ error: '해당 To-Do 항목을 찾을 수 없습니다.' });
        return;
      }

      const patch = req.body as Partial<CompanyTodoItem>;
      store.todos[idx] = {
        ...store.todos[idx],
        ...patch,
        id: store.todos[idx].id,
      };
      await saveStore(store);
      res.json({ todo: store.todos[idx], todos: store.todos });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '회사별 To-Do 수정 중 오류가 발생했습니다.',
      });
    }
  });

  app.delete('/api/todos/:id', async (req, res) => {
    try {
      const store = await ensureStore();
      const next = store.todos.filter((t) => t.id !== req.params.id);
      if (next.length === store.todos.length) {
        res.status(404).json({ error: '삭제할 To-Do 항목을 찾을 수 없습니다.' });
        return;
      }
      store.todos = next;
      await saveStore(store);
      res.json({ todos: store.todos });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '회사별 To-Do 삭제 중 오류가 발생했습니다.',
      });
    }
  });

  app.post('/api/directory', async (req, res) => {
    try {
      const {
        name,
        title,
        company,
        department,
        phone,
        email,
        isInternal,
        resolution,
      } = req.body as {
        name?: string;
        title?: string;
        company?: string;
        department?: string;
        phone?: string;
        email?: string;
        isInternal?: boolean;
        resolution?: 'keep_existing' | 'overwrite_new';
      };
      if (!name?.trim() || !company?.trim()) {
        res.status(400).json({
          error: '참석자 이름과 소속 회사명은 필수입니다.',
        });
        return;
      }

      const store = await ensureStore();
      const dupCheck = findDuplicateDirectoryContact(
        { name: name.trim(), company: company.trim(), email: email?.trim() },
        store.directory
      );
      const existingIdx = dupCheck.existingContact
        ? store.directory.findIndex(
            (c) => c.id === dupCheck.existingContact!.id
          )
        : -1;

      if (existingIdx >= 0 && resolution === 'keep_existing') {
        res.status(200).json({
          contact: store.directory[existingIdx],
          directory: store.directory,
          keptExisting: true,
        });
        return;
      }

      const contact: DirectoryContact = {
        id:
          existingIdx >= 0
            ? store.directory[existingIdx].id
            : `dir-${crypto.randomUUID().slice(0, 8)}`,
        name: name.trim(),
        title: (title || '').trim(),
        company: company.trim(),
        department: (department || '').trim() || undefined,
        phone: (phone || '').trim() || undefined,
        email: (email || '').trim(),
        isInternal: Boolean(isInternal),
        createdAt: new Date().toISOString(),
      };

      if (existingIdx >= 0) {
        store.directory[existingIdx] = contact;
      } else {
        store.directory.unshift(contact);
      }
      await saveStore(store);
      res.status(201).json({ contact, directory: store.directory });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '주소록 등록 중 오류가 발생했습니다.',
      });
    }
  });

  app.delete('/api/directory/:id', async (req, res) => {
    try {
      const store = await ensureStore();
      store.directory = store.directory.filter((c) => c.id !== req.params.id);
      await saveStore(store);
      res.json({ directory: store.directory });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '주소록 삭제 중 오류가 발생했습니다.',
      });
    }
  });

  app.post('/api/email/dispatch', async (req, res) => {
    try {
      const {
        meetingId,
        docNumber,
        topic,
        to,
        cc,
        subject,
        body,
        dispatchType,
      } = req.body as {
        meetingId?: string;
        docNumber?: string;
        topic?: string;
        to?: string;
        cc?: string;
        subject?: string;
        body?: string;
        dispatchType?: '초기송부' | '재반송·확인요청' | '리마인드';
      };

      const validation = validateEmailDispatchInput({
        to: to || '',
        cc: cc || '',
        subject: subject || '',
        body: body || '',
      });

      if (!validation.valid) {
        res.status(400).json({ error: validation.errors.join(' ') });
        return;
      }

      const store = await ensureStore();
      const record: EmailDispatchRecord = {
        id: `mail-${crypto.randomUUID().slice(0, 8)}`,
        meetingId: meetingId || '',
        docNumber: docNumber || '',
        topic: topic || subject || '',
        to: validation.toList,
        cc: validation.ccList,
        subject: (subject || '').trim(),
        bodyPreview: (body || '').trim().slice(0, 220),
        sentAt: new Date().toISOString(),
        status: '발송완료',
        dispatchType: dispatchType || '초기송부',
      };

      store.emailLogs.unshift(record);
      if (meetingId) {
        const mIdx = store.meetings.findIndex((m) => m.id === meetingId);
        if (mIdx >= 0) {
          store.meetings[mIdx].groupwareStatus = '이메일 송부완료';
        }
      }
      await saveStore(store);

      res.status(201).json({
        record,
        emailLogs: store.emailLogs,
        meetings: store.meetings,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '이메일 발송 처리 중 오류가 발생했습니다.',
      });
    }
  });

  app.post('/api/ai/analyze-text', async (req, res) => {
    try {
      const {
        rawText,
        topicHint,
        location,
        author,
        department,
        acousticAnalysis,
        language,
        speedMode,
        tripleVerify,
        allowOfflineFallback,
      } = req.body as {
        rawText?: string;
        topicHint?: string;
        location?: string;
        author?: string;
        department?: string;
        acousticAnalysis?: VoiceAcousticAnalysis | null;
        language?: MeetingLanguageCode;
        speedMode?: SpeedMode;
        tripleVerify?: boolean;
        allowOfflineFallback?: boolean;
      };

      if (!rawText || !rawText.trim()) {
        res.status(400).json({
          error: '분석할 회의 내용 또는 음성 전사 텍스트를 입력해 주세요.',
        });
        return;
      }

      const store = await ensureStore();
      const analyzed = await analyzeMeetingWithRotatedAi({
        transcriptText: rawText.trim(),
        knownDirectory: store.directory,
        topicHint,
        location,
        author,
        department,
        acousticAnalysis,
        language,
        speedMode,
        tripleVerify,
        allowOfflineFallback,
      });

      res.json({
        analysis: analyzed.analysis,
        tripleAnalysisSummary: analyzed.tripleAnalysisSummary,
        transcriptText: rawText.trim(),
        acousticAnalysis: acousticAnalysis || undefined,
        detectedLanguage: normalizeDetectedLanguageCode(language),
        engineUsed: analyzed.engineUsed,
        groqSlotIndex: analyzed.groqSlotIndex,
        requiresApiKeyForVerbatim: Boolean(analyzed.requiresApiKeyForVerbatim),
        groqRotation: groqRotator.getSnapshot(),
      });
    } catch (err) {
      console.error('AI analyze-text error:', err);
      const msg =
        err instanceof Error
          ? err.message
          : '회의 텍스트 AI 분석 중 오류가 발생했습니다.';
      const status = isApiKeyMissingError(msg) ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/ai/audio-session/init', async (req, res) => {
    try {
      void cleanupExpiredAudioSessions();
      const { fileName, mimeType, totalBytes } = (req.body || {}) as {
        fileName?: string;
        mimeType?: string;
        totalBytes?: number;
      };

      const safeTotalBytes = Math.max(0, Number(totalBytes || 0));
      if (safeTotalBytes > 100 * 1024 * 1024) {
        res.status(413).json({
          error: '음성 파일 용량이 100MB를 초과했습니다. 100MB 이하의 파일을 업로드해 주세요.',
        });
        return;
      }

      const sessionId = `aud-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const sessionDir = path.join(AUDIO_SESSION_ROOT, sessionId);
      await fs.mkdir(sessionDir, { recursive: true });

      const resolvedName = (fileName || 'recording.m4a').trim();
      const ext = resolveAudioExt(resolvedName, mimeType);
      const normalizedMime = normalizeAudioMimeType(mimeType, resolvedName);
      const inputPath = path.join(sessionDir, `input.${ext}`);
      await fs.writeFile(inputPath, Buffer.alloc(0));

      const meta: AudioSessionMeta = {
        sessionId,
        fileName: resolvedName,
        ext,
        mimeType: normalizedMime,
        totalBytes: safeTotalBytes,
        receivedBytes: 0,
        createdAt: Date.now(),
        inputPath,
      };
      await fs.writeFile(
        path.join(sessionDir, 'meta.json'),
        JSON.stringify(meta),
        'utf-8'
      );

      res.status(201).json({ sessionId, ext, mimeType: normalizedMime });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : '오디오 분석 세션 초기화 중 오류가 발생했습니다.',
      });
    }
  });

  app.post(
    '/api/ai/audio-session/chunk',
    express.raw({
      limit: '4mb',
      type: (req) => !/application\/json/i.test(String(req.headers['content-type'] || '')),
    }),
    async (req, res) => {
      try {
        const jsonBody =
          !Buffer.isBuffer(req.body) && req.body && typeof req.body === 'object'
            ? (req.body as {
                sessionId?: string;
                chunkIndex?: number;
                chunkBase64?: string;
              })
            : null;
        const sessionId = sanitizeAudioSessionId(
          String(req.headers['x-session-id'] || jsonBody?.sessionId || '')
        );
        const sessionDir = path.join(AUDIO_SESSION_ROOT, sessionId);
        const metaPath = path.join(sessionDir, 'meta.json');
        const metaRaw = await fs.readFile(metaPath, 'utf-8').catch(() => null);
        if (!metaRaw) {
          res.status(404).json({
            error: '오디오 분석 세션을 찾을 수 없습니다. 업로드를 다시 시작해 주세요.',
          });
          return;
        }
        JSON.parse(metaRaw) as AudioSessionMeta;
        const buf = Buffer.isBuffer(req.body)
          ? req.body
          : typeof jsonBody?.chunkBase64 === 'string' && jsonBody.chunkBase64
            ? Buffer.from(jsonBody.chunkBase64, 'base64')
            : Buffer.alloc(0);
        if (buf.length === 0) {
          res.status(400).json({ error: '전송된 오디오 조각이 비어 있습니다.' });
          return;
        }

        const rawChunkIdxHeader =
          req.headers['x-chunk-index'] !== undefined
            ? req.headers['x-chunk-index']
            : jsonBody?.chunkIndex;
        let chunkIndex = 0;
        if (rawChunkIdxHeader !== undefined) {
          const parsedIdx = Number(rawChunkIdxHeader);
          if (!Number.isInteger(parsedIdx) || parsedIdx < 0 || parsedIdx >= 10000) {
            res.status(400).json({ error: '유효하지 않은 오디오 청크 인덱스입니다.' });
            return;
          }
          chunkIndex = parsedIdx;
        } else {
          const existingParts = (await fs.readdir(sessionDir).catch(() => [] as string[])).filter(
            (name) => /^chunk-\d+\.part$/.test(name)
          );
          chunkIndex = existingParts.length;
        }

        const partName = `chunk-${String(chunkIndex).padStart(5, '0')}.part`;
        await fs.writeFile(path.join(sessionDir, partName), buf);

        const partFiles = (await fs.readdir(sessionDir))
          .filter((name) => /^chunk-\d+\.part$/.test(name))
          .sort();
        let totalReceived = 0;
        for (const f of partFiles) {
          const st = await fs.stat(path.join(sessionDir, f)).catch(() => null);
          if (st) totalReceived += st.size;
        }

        res.json({
          sessionId,
          chunkIndex,
          receivedBytes: totalReceived,
          receivedChunks: partFiles.length,
        });
      } catch (err) {
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : '오디오 조각 업로드 처리 중 오류가 발생했습니다.',
        });
      }
    }
  );

  app.post('/api/ai/audio-session/prepare', async (req, res) => {
    try {
      const {
        sessionId: rawSessionId,
        expectedSpeakerCount,
        speedMode,
        segmentSeconds,
        enableAcousticDiarization,
        skipSilentSegments,
      } = (req.body || {}) as {
        sessionId?: string;
        expectedSpeakerCount?: number | null;
        speedMode?: SpeedMode;
        segmentSeconds?: 45 | 60 | 90;
        enableAcousticDiarization?: boolean;
        skipSilentSegments?: boolean;
      };
      const sessionId = sanitizeAudioSessionId(String(rawSessionId || ''));
      const sessionDir = path.join(AUDIO_SESSION_ROOT, sessionId);
      const metaPath = path.join(sessionDir, 'meta.json');
      const metaRaw = await fs.readFile(metaPath, 'utf-8').catch(() => null);
      if (!metaRaw) {
        res.status(404).json({
          error: '오디오 분석 세션을 찾을 수 없습니다.',
        });
        return;
      }

      const meta = JSON.parse(metaRaw) as AudioSessionMeta;

      // Assemble indexed .part files via streams in deterministic chunk order (keeps memory tiny on 100MB uploads)
      const partFiles = (await fs.readdir(sessionDir))
        .filter((name) => /^chunk-\d+\.part$/.test(name))
        .sort();
      if (partFiles.length > 0) {
        let assembledBytes = 0;
        const writer = createWriteStream(meta.inputPath, { flags: 'w' });
        try {
          for (const partName of partFiles) {
            const partPath = path.join(sessionDir, partName);
            const partStat = await fs.stat(partPath);
            assembledBytes += partStat.size;
            await pipeline(createReadStream(partPath), writer, { end: false });
          }
          await new Promise<void>((resolve, reject) => {
            writer.end(() => resolve());
            writer.once('error', reject);
          });
        } catch (pipeErr) {
          writer.destroy();
          throw pipeErr;
        }
        meta.receivedBytes = assembledBytes;
        for (const partName of partFiles) {
          await fs.unlink(path.join(sessionDir, partName)).catch(() => undefined);
        }
      }

      const stat = await fs.stat(meta.inputPath).catch(() => null);
      if (!stat || stat.size < 64) {
        res.status(400).json({
          error: '업로드된 음성 파일 데이터가 너무 작거나 손상되었습니다.',
        });
        return;
      }

      const normalizedSpeed = normalizeSpeedMode(speedMode);
      const prepared = await prepareAudioSessionSegments(
        sessionDir,
        meta.inputPath,
        expectedSpeakerCount,
        {
          speedMode: normalizedSpeed,
          segmentSeconds,
          enableAcousticDiarization,
          skipSilentSegments,
        }
      );
      meta.durationSeconds = prepared.durationSeconds;
      meta.segments = prepared.segments;
      meta.acousticAnalysis = prepared.acousticAnalysis;
      await fs.writeFile(metaPath, JSON.stringify(meta), 'utf-8');

      groqRotator.refreshFromEnv(process.env);
      res.json({
        sessionId,
        speedMode: normalizedSpeed,
        durationSeconds: prepared.durationSeconds,
        speechCutMode: prepared.speechCutMode,
        silentSkippedCount: prepared.silentSkippedCount,
        filterChainUsed: prepared.filterChainUsed,
        inputStreamInfo: prepared.inputStreamInfo,
        outputSpec: '16kHz Mono MP3 (64kbps)',
        parallelConcurrency: DEFAULT_PARALLEL_CONCURRENCY,
        groqRotation: groqRotator.getSnapshot(),
        acousticAnalysis: prepared.acousticAnalysis,
        segments: prepared.segments.map((s) => ({
          index: s.index,
          offsetSeconds: s.offsetSeconds,
          durationSeconds: s.durationSeconds,
          byteLength: s.byteLength,
          isSilent: Boolean(s.isSilent),
          meanVolumeDb: s.meanVolumeDb,
          maxVolumeDb: s.maxVolumeDb,
        })),
      });
    } catch (err) {
      console.error('AI audio-session/prepare error:', err);
      const message =
        err instanceof Error
          ? err.message
          : '오디오 파일 디코딩 및 세그먼트 분할 중 오류가 발생했습니다.';
      const status = /오디오\)\s*트랙/.test(message) ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/audio-session/detect-language', async (req, res) => {
    try {
      const { sessionId: rawId, probeSeconds } = (req.body || {}) as {
        sessionId?: string;
        probeSeconds?: number;
      };
      const sessionId = sanitizeAudioSessionId(String(rawId || ''));
      const sessionDir = path.join(AUDIO_SESSION_ROOT, sessionId);
      const metaPath = path.join(sessionDir, 'meta.json');
      const metaRaw = await fs.readFile(metaPath, 'utf-8').catch(() => null);
      if (!metaRaw) {
        res.status(404).json({ error: '오디오 분석 세션을 찾을 수 없습니다.' });
        return;
      }

      const meta = JSON.parse(metaRaw) as AudioSessionMeta;
      const firstVoicedSegment =
        meta.segments?.find((s) => !s.isSilent) || meta.segments?.[0];
      const detection = await detectAudioSessionLanguage({
        sessionDir,
        inputPath: meta.inputPath,
        startOffsetSeconds: firstVoicedSegment?.offsetSeconds || 0,
        probeSeconds: probeSeconds || 10,
      });

      meta.detectedLanguage = detection.language;
      await fs.writeFile(metaPath, JSON.stringify(meta), 'utf-8');

      res.json({
        sessionId,
        language: detection.language,
        rawLanguage: detection.rawLanguage,
        source: detection.source,
        probeSeconds: detection.probeSeconds,
        sampleText: detection.sampleText,
        engineUsed: detection.engineUsed,
        groqSlotIndex: detection.groqSlotIndex,
        skippedNoApiKey: Boolean(detection.skippedNoApiKey),
        groqRotation: groqRotator.getSnapshot(),
      });
    } catch (err) {
      console.error('AI audio-session/detect-language error:', err);
      res.status(200).json({
        language: 'auto',
        rawLanguage: '',
        source: 'fallback',
        probeSeconds: 10,
        groqRotation: groqRotator.getSnapshot(),
      });
    }
  });

  app.post('/api/ai/audio-session/transcribe-segment', async (req, res) => {
    try {
      const {
        sessionId: rawId,
        segmentIndex,
        previousContext,
        language,
        speedMode,
        dualVerify,
        allowOfflineFallback,
        liveTranscriptHint,
      } = (req.body || {}) as {
        sessionId?: string;
        segmentIndex?: number;
        previousContext?: string;
        language?: MeetingLanguageCode;
        speedMode?: SpeedMode;
        dualVerify?: boolean;
        allowOfflineFallback?: boolean;
        liveTranscriptHint?: string;
      };
      const sessionId = sanitizeAudioSessionId(String(rawId || ''));
      const sessionDir = path.join(AUDIO_SESSION_ROOT, sessionId);
      const metaPath = path.join(sessionDir, 'meta.json');
      const metaRaw = await fs.readFile(metaPath, 'utf-8').catch(() => null);
      if (!metaRaw) {
        res.status(404).json({ error: '오디오 세션을 찾을 수 없습니다.' });
        return;
      }

      const meta = JSON.parse(metaRaw) as AudioSessionMeta;
      const segIdx = Number(segmentIndex ?? 0);
      const segMeta = meta.segments?.find((s) => s.index === segIdx);
      if (!segMeta) {
        res.status(404).json({
          error: `요청한 오디오 구간(#${segIdx})을 찾을 수 없습니다.`,
        });
        return;
      }

      if (segMeta.isSilent) {
        res.json({
          segmentIndex: segMeta.index,
          offsetSeconds: segMeta.offsetSeconds,
          transcriptText: '',
          skippedSilent: true,
          filteredHallucinationCount: 0,
          engineUsed: 'ffmpeg-silence-filter',
          groqRotation: groqRotator.getSnapshot(),
        });
        return;
      }

      const segPath = path.join(sessionDir, segMeta.fileName);
      const segBuf = await fs.readFile(segPath);
      const store = await ensureStore();
      const acousticContext = formatAcousticPromptContext(
        meta.acousticAnalysis,
        segMeta.offsetSeconds,
        segMeta.offsetSeconds + segMeta.durationSeconds
      );

      const effectiveReqLang = language ?? meta.detectedLanguage;
      const result = await transcribeAudioWithRotatedAi({
        base64Audio: segBuf.toString('base64'),
        mimeType: 'audio/mp3',
        fileName: segMeta.fileName,
        knownDirectory: store.directory,
        offsetSeconds: segMeta.offsetSeconds,
        durationSeconds: segMeta.durationSeconds,
        previousContext,
        acousticContext,
        acousticAnalysis: meta.acousticAnalysis,
        language: effectiveReqLang,
        speedMode,
        dualVerify,
        allowOfflineFallback,
        liveTranscriptHint,
      });

      const dedupedText = previousContext
        ? deduplicateSegmentBoundaryLines(previousContext, result.transcriptText)
        : result.transcriptText;

      res.json({
        segmentIndex: segMeta.index,
        offsetSeconds: segMeta.offsetSeconds,
        transcriptText: dedupedText,
        detectedLanguage: result.detectedLanguage,
        rawDetectedLanguage: result.rawDetectedLanguage,
        filteredHallucinationCount: result.filteredHallucinationCount || 0,
        engineUsed: result.engineUsed,
        groqSlotIndex: result.groqSlotIndex,
        asrVerification: result.asrVerification,
        requiresApiKeyForVerbatim: Boolean(result.requiresApiKeyForVerbatim),
        groqRotation: groqRotator.getSnapshot(),
      });
    } catch (err) {
      console.error('AI audio-session/transcribe-segment error:', err);
      const msg =
        err instanceof Error
          ? err.message
          : '음성 구간 전사 처리 중 오류가 발생했습니다.';
      const status = isApiKeyMissingError(msg) ? 503 : 500;
      res.status(status).json({ error: msg, groqRotation: groqRotator.getSnapshot() });
    }
  });

  app.post('/api/ai/audio-session/transcribe-batch', async (req, res) => {
    try {
      const {
        sessionId: rawId,
        segmentIndices,
        previousContext,
        language,
        speedMode,
        dualVerify,
        parallelConcurrency,
        allowOfflineFallback,
        liveTranscriptHint,
      } = (req.body || {}) as {
        sessionId?: string;
        segmentIndices?: number[];
        previousContext?: string;
        language?: MeetingLanguageCode;
        speedMode?: SpeedMode;
        dualVerify?: boolean;
        parallelConcurrency?: number;
        allowOfflineFallback?: boolean;
        liveTranscriptHint?: string;
      };
      const sessionId = sanitizeAudioSessionId(String(rawId || ''));
      const sessionDir = path.join(AUDIO_SESSION_ROOT, sessionId);
      const metaPath = path.join(sessionDir, 'meta.json');
      const metaRaw = await fs.readFile(metaPath, 'utf-8').catch(() => null);
      if (!metaRaw) {
        res.status(404).json({ error: '오디오 세션을 찾을 수 없습니다.' });
        return;
      }

      const meta = JSON.parse(metaRaw) as AudioSessionMeta;
      const store = await ensureStore();
      const targetIndices = Array.isArray(segmentIndices)
        ? segmentIndices.filter((n) => Number.isInteger(n) && n >= 0)
        : (meta.segments || []).map((s) => s.index);
      const concurrency = clampParallelConcurrency(parallelConcurrency);

      const batchResults = await runWithConcurrency(
        targetIndices,
        concurrency,
        async (segIdx) => {
          const segMeta = meta.segments?.find((s) => s.index === segIdx);
          if (!segMeta) {
            throw new Error(`요청한 오디오 구간(#${segIdx})을 찾을 수 없습니다.`);
          }
          if (segMeta.isSilent) {
            return {
              segmentIndex: segMeta.index,
              offsetSeconds: segMeta.offsetSeconds,
              transcriptText: '',
              skippedSilent: true,
              engineUsed: 'ffmpeg-silence-filter',
              groqSlotIndex: undefined as number | undefined,
            };
          }
          const segPath = path.join(sessionDir, segMeta.fileName);
          const segBuf = await fs.readFile(segPath);
          const acousticContext = formatAcousticPromptContext(
            meta.acousticAnalysis,
            segMeta.offsetSeconds,
            segMeta.offsetSeconds + segMeta.durationSeconds
          );
          const r = await transcribeAudioWithRotatedAi({
            base64Audio: segBuf.toString('base64'),
            mimeType: 'audio/mp3',
            fileName: segMeta.fileName,
            knownDirectory: store.directory,
            offsetSeconds: segMeta.offsetSeconds,
            durationSeconds: segMeta.durationSeconds,
            previousContext,
            acousticContext,
            acousticAnalysis: meta.acousticAnalysis,
            language: language ?? meta.detectedLanguage,
            speedMode,
            dualVerify,
            allowOfflineFallback,
            liveTranscriptHint,
          });
          return {
            segmentIndex: segMeta.index,
            offsetSeconds: segMeta.offsetSeconds,
            transcriptText: r.transcriptText,
            detectedLanguage: r.detectedLanguage,
            skippedSilent: false,
            engineUsed: r.engineUsed,
            groqSlotIndex: r.groqSlotIndex,
            asrVerification: r.asrVerification,
            requiresApiKeyForVerbatim: Boolean(r.requiresApiKeyForVerbatim),
          };
        }
      );

      res.json({
        parallelConcurrency: concurrency,
        results: batchResults,
        groqRotation: groqRotator.getSnapshot(),
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : '병렬 음성 구간 전사 처리 중 오류가 발생했습니다.';
      const status = isApiKeyMissingError(msg) ? 503 : 500;
      res.status(status).json({ error: msg, groqRotation: groqRotator.getSnapshot() });
    }
  });

  app.post('/api/ai/audio-session/cleanup', async (req, res) => {
    try {
      const sessionId = sanitizeAudioSessionId(
        String((req.body as { sessionId?: string })?.sessionId || '')
      );
      const sessionDir = path.join(AUDIO_SESSION_ROOT, sessionId);
      await fs.rm(sessionDir, { recursive: true, force: true });
      res.json({ ok: true });
    } catch {
      res.json({ ok: false });
    }
  });

  app.post(
    '/api/ai/transcribe-chunk',
    express.raw({
      limit: '40mb',
      type: ['application/octet-stream', 'audio/*', 'video/mp4', 'application/ogg'],
    }),
    async (req, res) => {
      try {
        let base64Audio = '';
        let rawMime = '';
        let fileName = '';
        let offsetSeconds = 0;

        if (Buffer.isBuffer(req.body)) {
          if (req.body.length < 64) {
            res.status(400).json({
              error: '전달된 음성 구간 데이터가 너무 작거나 비어 있습니다.',
            });
            return;
          }
          if (req.body.length > 35 * 1024 * 1024) {
            res.status(413).json({
              error: '단일 음성 구간 용량이 35MB를 초과했습니다.',
            });
            return;
          }
          rawMime = String(req.headers['x-mime-type'] || 'audio/wav');
          const rawHeaderFileName = String(req.headers['x-file-name'] || 'chunk.wav');
          try {
            fileName = decodeURIComponent(rawHeaderFileName);
          } catch {
            fileName = rawHeaderFileName;
          }
          offsetSeconds = Math.max(
            0,
            Number(req.headers['x-offset-seconds'] || 0) || 0
          );
          const preNormMime = normalizeAudioMimeType(rawMime, fileName);
          const needsUniversalTranscode =
            preNormMime !== 'audio/mp3' &&
            preNormMime !== 'audio/wav';
          if (needsUniversalTranscode || req.body.length > 1.2 * 1024 * 1024) {
            try {
              const normalized = await normalizeBufferWithFfmpeg(req.body, fileName, preNormMime);
              base64Audio = normalized.buffer.toString('base64');
              rawMime = normalized.mimeType;
            } catch {
              base64Audio = req.body.toString('base64');
            }
          } else {
            base64Audio = req.body.toString('base64');
          }
        } else {
          const body = (req.body || {}) as {
            audioBase64?: string;
            mimeType?: string;
            fileName?: string;
            offsetSeconds?: number;
          };
          if (!body.audioBase64) {
            res.status(400).json({
              error: '변환할 음성 구간 데이터가 전달되지 않았습니다.',
            });
            return;
          }
          const sizeCheck = validateAudioPayloadSize(body.audioBase64);
          if (!sizeCheck.valid) {
            res.status(400).json({
              error: sizeCheck.error || '유효한 음성 구간이 아닙니다.',
            });
            return;
          }
          base64Audio = body.audioBase64;
          rawMime = body.mimeType || 'audio/wav';
          fileName = body.fileName || 'chunk.wav';
          offsetSeconds = Math.max(0, Number(body.offsetSeconds || 0) || 0);
        }

        const normalizedMime = normalizeAudioMimeType(rawMime, fileName);
        if (!isSupportedAudioMime(normalizedMime)) {
          res.status(400).json({
            error: `지원하지 않는 음성 형식(${normalizedMime})입니다. MP3, WAV, M4A, WEBM, OGG, AAC, FLAC 파일을 이용해 주세요.`,
          });
          return;
        }

        const store = await ensureStore();
        const result = await transcribeAudioWithRotatedAi({
          base64Audio,
          mimeType: normalizedMime,
          fileName,
          knownDirectory: store.directory,
          offsetSeconds,
        });

        res.json({
          transcriptText: result.transcriptText,
          engineUsed: result.engineUsed,
          groqSlotIndex: result.groqSlotIndex,
          groqRotation: groqRotator.getSnapshot(),
          offsetSeconds,
          mimeType: normalizedMime,
        });
      } catch (err) {
        console.error('AI transcribe-chunk error:', err);
        const msg =
          err instanceof Error
            ? err.message
            : '음성 구간 전사 처리 중 오류가 발생했습니다.';
        const status = isApiKeyMissingError(msg) ? 503 : 500;
        res.status(status).json({ error: msg });
      }
    }
  );

  app.post('/api/ai/transcribe-analyze', async (req, res) => {
    try {
      const {
        audioBase64,
        mimeType,
        fileName,
        liveTranscriptHint,
        topicHint,
        location,
        author,
        department,
        expectedSpeakerCount,
        language,
        speedMode,
        dualVerify,
        tripleVerify,
        enableAcousticDiarization,
        allowOfflineFallback,
      } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        fileName?: string;
        liveTranscriptHint?: string;
        topicHint?: string;
        location?: string;
        author?: string;
        department?: string;
        expectedSpeakerCount?: number | null;
        language?: MeetingLanguageCode;
        speedMode?: SpeedMode;
        dualVerify?: boolean;
        tripleVerify?: boolean;
        enableAcousticDiarization?: boolean;
        allowOfflineFallback?: boolean;
      };

      if (!audioBase64) {
        res.status(400).json({
          error: '변환할 음성 파일 데이터가 전달되지 않았습니다.',
        });
        return;
      }

      const sizeCheck = validateAudioPayloadSize(audioBase64);
      if (!sizeCheck.valid) {
        res.status(400).json({
          error: sizeCheck.error || '유효한 음성 파일이 아닙니다.',
        });
        return;
      }

      const normalizedMime = normalizeAudioMimeType(mimeType, fileName);
      if (!isSupportedAudioMime(normalizedMime)) {
        res.status(400).json({
          error: `지원하지 않는 음성 형식(${normalizedMime})입니다. MP3, WAV, M4A, WEBM, OGG, AAC, FLAC 파일을 이용해 주세요.`,
        });
        return;
      }

      const store = await ensureStore();
      const normalizedSpeed = normalizeSpeedMode(speedMode);

      let transcribedText = '';
      let transcriptionWarning: string | undefined;
      let asrVerification: DualAsrVerificationSummary | undefined;
      let detectedLanguage: MeetingLanguageCode = normalizeDetectedLanguageCode(language);

      const rawAudioBuffer = Buffer.from(audioBase64, 'base64');
      const shouldNormalize =
        (normalizedMime !== 'audio/mp3' && normalizedMime !== 'audio/wav') ||
        sizeCheck.byteLength > 1.5 * 1024 * 1024;
      const shouldAcoustic = enableAcousticDiarization !== false;

      const [normResult, acousticAnalysis] = await Promise.all([
        shouldNormalize
          ? normalizeBufferWithFfmpeg(
              rawAudioBuffer,
              fileName,
              normalizedMime,
              normalizedSpeed
            ).catch(() => null)
          : Promise.resolve(null),
        shouldAcoustic
          ? (async (): Promise<VoiceAcousticAnalysis | undefined> => {
              const tempAccDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sgw-ta-'));
              try {
                const accPath = path.join(
                  tempAccDir,
                  `audio.${resolveAudioExt(fileName, normalizedMime)}`
                );
                await fs.writeFile(accPath, rawAudioBuffer);
                return await extractAcousticAnalysisFromMedia(accPath, expectedSpeakerCount);
              } catch {
                return undefined;
              } finally {
                await fs.rm(tempAccDir, { recursive: true, force: true }).catch(() => undefined);
              }
            })()
          : Promise.resolve(undefined),
      ]);

      const effectiveBase64 = normResult
        ? normResult.buffer.toString('base64')
        : audioBase64;
      const effectiveMime = normResult ? normResult.mimeType : normalizedMime;
      const acousticContext = formatAcousticPromptContext(acousticAnalysis);

      try {
        const result = await transcribeAudioWithRotatedAi({
          base64Audio: effectiveBase64,
          mimeType: effectiveMime,
          fileName,
          knownDirectory: store.directory,
          durationSeconds: acousticAnalysis?.totalDurationSeconds,
          acousticContext,
          acousticAnalysis,
          language: detectedLanguage,
          speedMode: normalizedSpeed,
          dualVerify,
          allowOfflineFallback,
          liveTranscriptHint,
        });
        transcribedText = result.transcriptText;
        asrVerification = result.asrVerification;
        if (result.requiresApiKeyForVerbatim) {
          transcriptionWarning =
            '서버 AI 키(GROQ_API_KEY_1~5 또는 GEMINI_API_KEY)가 미등록 상태여서 FFmpeg 음향 정규화 및 주파수(F0) 성문 화자분석을 기반으로 회의록을 생성했습니다.';
        }
        if (detectedLanguage === 'auto' && result.detectedLanguage) {
          detectedLanguage = result.detectedLanguage;
        }
      } catch (transcribeErr) {
        if (liveTranscriptHint && liveTranscriptHint.trim()) {
          transcribedText = liveTranscriptHint.trim();
          transcriptionWarning =
            transcribeErr instanceof Error
              ? `오디오 파일 전사 대신 실시간 음성인식 텍스트로 분석했습니다 (${transcribeErr.message})`
              : '실시간 음성인식 텍스트로 분석을 이어서 진행했습니다.';
        } else {
          throw transcribeErr;
        }
      }

      if (!transcribedText && liveTranscriptHint && liveTranscriptHint.trim()) {
        transcribedText = liveTranscriptHint.trim();
        transcriptionWarning =
          '오디오 트랙에서 발화가 적어 실시간 브라우저 음성인식 텍스트를 바탕으로 분석했습니다.';
      }

      if (!transcribedText) {
        res.status(422).json({
          error:
            '음성에서 인식된 발화 내용이 없습니다. 마이크 입력 음량이나 녹음 파일에 음성이 포함되어 있는지 확인해 주세요.',
        });
        return;
      }

      if (detectedLanguage === 'auto') {
        detectedLanguage = detectLanguageFromTextSample(transcribedText);
      }

      const analyzed = await analyzeMeetingWithRotatedAi({
        transcriptText: transcribedText,
        knownDirectory: store.directory,
        topicHint,
        location,
        author,
        department,
        acousticAnalysis,
        language: detectedLanguage,
        speedMode: normalizedSpeed,
        tripleVerify,
        allowOfflineFallback,
      });

      res.json({
        transcriptText: transcribedText,
        analysis: {
          ...analyzed.analysis,
          ...(asrVerification ? { asrVerification } : {}),
        },
        asrVerification,
        tripleAnalysisSummary: analyzed.tripleAnalysisSummary,
        acousticAnalysis,
        detectedLanguage,
        engineUsed: analyzed.engineUsed,
        groqSlotIndex: analyzed.groqSlotIndex,
        requiresApiKeyForVerbatim: Boolean(analyzed.requiresApiKeyForVerbatim),
        groqRotation: groqRotator.getSnapshot(),
        mimeType: normalizedMime,
        warning: transcriptionWarning,
      });
    } catch (err) {
      console.error('AI transcribe-analyze error:', err);
      const msg =
        err instanceof Error
          ? err.message
          : '음성 인식 및 AI 핵심정리 중 오류가 발생했습니다.';
      const status = isApiKeyMissingError(msg) ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/ai/tts', async (req, res) => {
    try {
      const { mode, singleText, dialogueParts } = req.body as {
        mode?: 'summary' | 'dialogue' | 'report';
        singleText?: string;
        dialogueParts?: Array<{
          speaker: string;
          voiceName: string;
          style: string;
          text: string;
        }>;
      };

      const ai = getGeminiClient();

      if (mode === 'dialogue' && Array.isArray(dialogueParts) && dialogueParts.length >= 2) {
        const parts = dialogueParts.slice(0, 6).map((p) => ({
          text: p.text,
          speechMetadata: {
            speaker: p.speaker === 'Partner' ? 'Partner' : 'Host',
            style:
              p.style ||
              (p.speaker === 'Partner'
                ? 'Clear, cooperative partner representative'
                : 'Calm, authoritative meeting director'),
          },
        }));

        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash-tts',
          contents: [
            {
              role: 'user',
              parts,
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              multiSpeakerVoiceConfig: {
                speakerVoiceConfigs: [
                  {
                    speaker: 'Host',
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: 'Charon' },
                    },
                  },
                  {
                    speaker: 'Partner',
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: 'Kore' },
                    },
                  },
                ],
              },
            },
          },
        });

        const base64Audio =
          response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!base64Audio) {
          res.status(500).json({
            error: 'TTS 음성 데이터를 생성하지 못했습니다.',
          });
          return;
        }
        res.json({
          audioBase64: base64Audio,
          mimeType: 'audio/wav',
          model: 'gemini-3.8-flash-tts',
        });
        return;
      }

      const textToSpeak = (singleText || '').trim();
      if (!textToSpeak) {
        res.status(400).json({
          error: '음성으로 변환할 텍스트가 비어 있습니다.',
        });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: textToSpeak,
                speechMetadata: {
                  style: 'Clear, professional Korean executive meeting briefer',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(500).json({
          error: 'TTS 음성 데이터를 생성하지 못했습니다.',
        });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
        model: 'gemini-3.8-flash-tts',
      });
    } catch (err) {
      console.error('AI TTS error:', err);
      const msg =
        err instanceof Error
          ? err.message
          : '텍스트 음성 변환(TTS) 중 오류가 발생했습니다.';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/ai/ocr-business-card', async (req, res) => {
    try {
      const { imageBase64, mimeType } = req.body as {
        imageBase64?: string;
        mimeType?: string;
      };

      if (!imageBase64 || !mimeType) {
        res.status(400).json({
          error: '명함 이미지 데이터가 전달되지 않았습니다.',
        });
        return;
      }

      const store = await ensureStore();

      const ocrPrompt = `첨부된 사진(단일/다중 명함, 세로/회전 명함, QR 코드·영문 병기 명함 포함)의 모든 명함을 초정밀 OCR 판독해 JSON 객체({ "cards": [...] })로 반환하세요.
중요 판독 규칙:
1. 명함이 90도/180도/270도 회전되어 있거나 세로형 명함, 손으로 들고 촬영한 명함, 약간의 원근 왜곡이 있더라도 글자 방향과 계층을 스스로 판별해 정확히 읽어내세요.
2. 한 사진 안에 명함이 여러 장 배치되어 있으면 각 명함을 빠짐없이 cards 배열의 별도 객체로 모두 추출하세요.
3. 항목별 정밀 추출 기준:
   - name: 한글 성명 우선, 영문 명함이면 영문 성명 (한글·영문 병기 시 "홍길동 (Gildong Hong)" 또는 핵심 한글명)
   - title: 직급·직책·보직 (예: 대표이사, 상무, 부장, 수석연구원, Team Leader 등)
   - company: 회사명·기관명 (상단 로고 그래픽 문구 및 하단 사업자명 '㈜', '(주)', '주식회사' 포함 정확히 판독)
   - department: 사업부·본부·센터·실·연구소·팀명 (직급과 분리하여 추출)
   - email: E-mail / Mail 주소 (도메인 오타 예: .co.kr / .com / .kr 및 O/0, l/I 혼동 절대 주의)
   - phone: Mobile / H.P. / M. 휴대폰(010-XXXX-XXXX) 최우선 추출, 휴대폰이 없을 경우 직통전화(Direct / Tel, Fax 제외) 추출
   - isInternal: 회사명이 SEASTAR / 씨스타 / 세아스타 이거나 이메일 도메인이 seastar를 포함하면 true, 그 외 false
4. 확인되지 않는 항목만 빈 문자열("")로 두고, 추측으로 허위 연락처를 만들어내지 마세요.`;

      groqRotator.refreshFromEnv(process.env);
      let parsed: {
        cards?: Array<{
          name?: string;
          title?: string;
          company?: string;
          department?: string;
          email?: string;
          phone?: string;
          isInternal?: boolean;
        }>;
        name?: string;
        title?: string;
        company?: string;
        department?: string;
        email?: string;
        phone?: string;
        isInternal?: boolean;
      } = {};
      let engineUsed = 'gemini-4-hydrogen';
      let groqSlotIndex: number | undefined;
      let groqErr: unknown;

      if (groqRotator.hasConfiguredKeys()) {
        try {
          const rotated = await groqRotator.executeWithRotation((apiKey) =>
            callGroqVisionOcr({
              apiKey,
              imageBase64,
              mimeType,
              prompt: ocrPrompt,
            })
          );
          parsed = rotated.result.parsed as typeof parsed;
          engineUsed = `groq#${rotated.slotIndex}:${rotated.result.modelUsed}`;
          groqSlotIndex = rotated.slotIndex;
        } catch (err) {
          groqErr = err;
        }
      }

      if (!groqSlotIndex) {
        const ai = getGeminiClientOptional();
        if (!ai) {
          if (groqErr) throw groqErr;
          throw new Error(
            'GROQ_API_KEY_1~5 또는 GEMINI_API_KEY가 설정되지 않았습니다. Settings > Secrets 패널에서 API 키를 등록해 주세요.'
          );
        }
        const response = await runWithRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType,
                      data: imageBase64,
                    },
                  },
                  {
                    text: ocrPrompt,
                  },
                ],
              },
              config: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    cards: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          title: { type: Type.STRING },
                          company: { type: Type.STRING },
                          department: { type: Type.STRING },
                          email: { type: Type.STRING },
                          phone: { type: Type.STRING },
                          isInternal: { type: Type.BOOLEAN },
                        },
                        required: ['name', 'company', 'email'],
                      },
                    },
                  },
                  required: ['cards'],
                },
              },
            }),
          2
        );
        parsed = JSON.parse((response.text ?? '{}').trim()) as typeof parsed;
      }

      const rawList = Array.isArray(parsed.cards)
        ? parsed.cards
        : parsed.name || parsed.company || parsed.email
          ? [parsed]
          : [];

      const cards = rawList
        .map((c) => {
          const email = (c.email || '').trim();
          const company = (c.company || '').trim();
          const phone = formatKoreanPhoneNumber((c.phone || '').trim());
          const autoInternal =
            Boolean(c.isInternal) ||
            /@seastar/i.test(email) ||
            /^(seastar|씨스타|세아스타)/i.test(company);
          return {
            name: (c.name || '').trim(),
            title: (c.title || '').trim(),
            company,
            department: (c.department || '').trim(),
            email,
            phone,
            isInternal: autoInternal,
          };
        })
        .filter((c) => c.name || c.company || c.email || c.phone || c.title);

      const fallbackEmpty = {
        name: '',
        title: '',
        company: '',
        department: '',
        email: '',
        phone: '',
        isInternal: false,
      };
      const primaryCard = cards[0] || fallbackEmpty;
      const duplicateChecks = cards.map((c) =>
        findDuplicateDirectoryContact(c, store.directory)
      );

      res.json({
        card: primaryCard,
        cards: cards.length > 0 ? cards : [fallbackEmpty],
        duplicateCheck:
          duplicateChecks[0] ||
          findDuplicateDirectoryContact(primaryCard, store.directory),
        duplicateChecks,
        engineUsed,
        groqSlotIndex,
        groqRotation: groqRotator.getSnapshot(),
      });
    } catch (err) {
      console.error('AI OCR business card error:', err);
      const msg =
        err instanceof Error
          ? err.message
          : '명함 OCR 판독 중 오류가 발생했습니다.';
      const status = isApiKeyMissingError(msg) ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: '요청한 API 경로를 찾을 수 없습니다.',
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!req.path.startsWith('/api/')) {
        next(err);
        return;
      }
      const typedErr = err as { type?: string; status?: number; message?: string };
      if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
        res.status(413).json({
          error:
            '전송한 음성/이미지 파일 크기가 너무 큽니다. 50MB 이하의 파일로 다시 시도해 주세요.',
        });
        return;
      }
      res.status(typedErr?.status || 500).json({
        error:
          typedErr?.message || '요청 처리 중 서버 오류가 발생했습니다.',
      });
    }
  );

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`SGW Meeting Memo server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
