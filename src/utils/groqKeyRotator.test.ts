import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GroqHttpError,
  GroqKeyRotator,
  alignWhisperSegmentsWithAcoustics,
  alignWhisperSegmentsWithAcousticsDetailed,
  filterWhisperSegments,
  loadGroqKeysFromEnv,
  runWithConcurrency,
  sanitizeWhisperPromptHint,
} from './groqKeyRotator';
import type { VoiceAcousticAnalysis } from '../types/meeting';

test('loadGroqKeysFromEnv parses 5 individual slots and deduplicates GROQ_API_KEYS', () => {
  const slots = loadGroqKeysFromEnv({
    GROQ_API_KEY_1: 'gsk_key_one',
    GROQ_API_KEY_2: 'MY_GROQ_API_KEY',
    GROQ_API_KEY_3: 'gsk_key_three',
    GROQ_API_KEYS: 'gsk_key_one, gsk_key_four, gsk_key_five, gsk_key_six',
  });

  assert.equal(slots.length, 5);
  assert.equal(slots[0].apiKey, 'gsk_key_one');
  assert.equal(slots[1].apiKey, 'gsk_key_four');
  assert.equal(slots[2].apiKey, 'gsk_key_three');
  assert.equal(slots[3].apiKey, 'gsk_key_five');
  assert.equal(slots[4].apiKey, 'gsk_key_six');
});

test('GroqKeyRotator rotates round-robin across 5 configured keys and assigns distinct concurrent slots', () => {
  const rotator = new GroqKeyRotator({
    GROQ_API_KEY_1: 'gsk_1',
    GROQ_API_KEY_2: 'gsk_2',
    GROQ_API_KEY_3: 'gsk_3',
    GROQ_API_KEY_4: 'gsk_4',
    GROQ_API_KEY_5: 'gsk_5',
  });

  const sequence: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const slot = rotator.acquireSlot(1000);
    assert.ok(slot);
    sequence.push(slot.slotIndex);
  }
  assert.deepEqual(sequence, [1, 2, 3, 4, 5, 1, 2]);

  // Two back-to-back acquires for a 2-way parallel batch get distinct keys
  const batchA = rotator.acquireSlot(2000);
  const batchB = rotator.acquireSlot(2000);
  assert.ok(batchA && batchB);
  assert.notEqual(batchA.slotIndex, batchB.slotIndex);
  assert.equal(batchA.slotIndex, 3);
  assert.equal(batchB.slotIndex, 4);
});

test('GroqKeyRotator fails over on 429 rate-limit and 401 auth errors and recovers after cooldown', async () => {
  const rotator = new GroqKeyRotator({
    GROQ_API_KEY_1: 'gsk_alpha',
    GROQ_API_KEY_2: 'gsk_beta',
    GROQ_API_KEY_3: 'gsk_gamma',
  });

  const attempted: number[] = [];
  const res = await rotator.executeWithRotation(
    async (_apiKey, slot) => {
      attempted.push(slot.slotIndex);
      if (slot.slotIndex === 1) {
        throw new GroqHttpError('Rate limit exceeded', 429, 30);
      }
      if (slot.slotIndex === 2) {
        throw new GroqHttpError('Invalid API key', 401);
      }
      return `ok-from-slot-${slot.slotIndex}`;
    },
    { maxAttempts: 3, waitFn: async () => undefined }
  );

  assert.equal(res.slotIndex, 3);
  assert.equal(res.result, 'ok-from-slot-3');
  assert.deepEqual(attempted, [1, 2, 3]);

  const snapNow = rotator.getSnapshot(Date.now());
  assert.equal(snapNow.configuredCount, 3);
  assert.equal(snapNow.slots[0].status, 'cooldown');
  assert.equal(snapNow.slots[1].status, 'auth_error');
  assert.equal(snapNow.slots[2].status, 'ready');
  assert.equal(snapNow.activeHealthyCount, 1);

  // After 31 seconds, slot #1 cooldown expires back to ready
  const snapLater = rotator.getSnapshot(Date.now() + 31_000);
  assert.equal(snapLater.slots[0].status, 'ready');
  assert.equal(snapLater.activeHealthyCount, 2);
});

test('runWithConcurrency enforces concurrency=2 peak and preserves exact item order', async () => {
  let active = 0;
  let peakActive = 0;
  const delays = [35, 10, 25, 5, 15];

  const outputs = await runWithConcurrency(delays, 2, async (delayMs, idx) => {
    active += 1;
    if (active > peakActive) peakActive = active;
    await new Promise((r) => setTimeout(r, delayMs));
    active -= 1;
    return `item-${idx}`;
  });

  assert.equal(peakActive, 2);
  assert.deepEqual(outputs, ['item-0', 'item-1', 'item-2', 'item-3', 'item-4']);
});

test('alignWhisperSegmentsWithAcoustics maps Whisper segment spans onto acoustic F0 speakers', () => {
  const acoustic: VoiceAcousticAnalysis = {
    sampleRate: 16000,
    totalDurationSeconds: 12,
    voicedDurationSeconds: 10,
    estimatedSpeakerCount: 2,
    confidence: 'high',
    confidenceScore: 0.9,
    overallPitchMinHz: 105,
    overallPitchMaxHz: 240,
    methodSummary: 'test',
    clusters: [
      {
        speakerId: 'SPK-1',
        label: '화자 1',
        vocalRegister: '남성 저·중음',
        medianPitchHz: 115,
        pitchMinHz: 105,
        pitchMaxHz: 130,
        pitchStdHz: 7,
        spectralCentroidHz: 950,
        spectralRolloffHz: 2400,
        bandEnergyRatios: {
          lowHz80to300: 0.4,
          warmthHz300to800: 0.3,
          formantHz800to2500: 0.2,
          presenceHz2500to6000: 0.1,
        },
        speakingSeconds: 5,
        speakingSharePercent: 50,
        segmentCount: 1,
        firstTimestampSec: 0,
        sampleTimestamps: ['00:00'],
      },
      {
        speakerId: 'SPK-2',
        label: '화자 2',
        vocalRegister: '여성 중고음',
        medianPitchHz: 225,
        pitchMinHz: 210,
        pitchMaxHz: 240,
        pitchStdHz: 9,
        spectralCentroidHz: 1750,
        spectralRolloffHz: 3400,
        bandEnergyRatios: {
          lowHz80to300: 0.2,
          warmthHz300to800: 0.3,
          formantHz800to2500: 0.35,
          presenceHz2500to6000: 0.15,
        },
        speakingSeconds: 5,
        speakingSharePercent: 50,
        segmentCount: 1,
        firstTimestampSec: 5,
        sampleTimestamps: ['00:05'],
      },
    ],
    timeline: [
      {
        speakerId: 'SPK-1',
        startSec: 0,
        endSec: 4.5,
        medianPitchHz: 115,
        spectralCentroidHz: 950,
        confidence: 0.9,
      },
      {
        speakerId: 'SPK-2',
        startSec: 5,
        endSec: 10,
        medianPitchHz: 225,
        spectralCentroidHz: 1750,
        confidence: 0.9,
      },
    ],
    pitchHistogram: [],
  };

  const formatted = alignWhisperSegmentsWithAcoustics({
    offsetSeconds: 60,
    acousticAnalysis: {
      ...acoustic,
      timeline: [
        { ...acoustic.timeline[0], startSec: 60, endSec: 64.5 },
        { ...acoustic.timeline[1], startSec: 65, endSec: 70 },
      ],
    },
    segments: [
      { start: 0.5, end: 3.5, text: '네 일정 먼저 확인하겠습니다.' },
      { start: 5.2, end: 8.8, text: '도면 검토 결과는 금요일까지 공유합니다.' },
    ],
  });

  const lines = formatted.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\[01:01\] 화자 1 \(남성 저·중음 · F0 115Hz\): 네 일정 먼저 확인하겠습니다\./);
  assert.match(lines[1], /^\[01:05\] 화자 2 \(여성 중고음 · F0 225Hz\): 도면 검토 결과는 금요일까지 공유합니다\./);
});

test('sanitizeWhisperPromptHint strips bracket timestamps and speaker prefixes cleanly', () => {
  const dirty = `[00:12] 화자 1 (남성 저음 · F0 115Hz): Sedms 도면 일정 확인했습니다.
**[00:25]** Speaker 2: 내일까지 송부하겠습니다.`;
  const sanitized = sanitizeWhisperPromptHint(dirty);
  assert.equal(sanitized, 'Sedms 도면 일정 확인했습니다. 내일까지 송부하겠습니다.');
  assert.doesNotMatch(sanitized, /\[00:12\]|화자 1|Speaker 2/);
});

test('filterWhisperSegments removes silence hallucinations and boilerplate while preserving real short replies', () => {
  const { kept, filteredCount } = filterWhisperSegments([
    { start: 0, end: 1.5, text: '시청해 주셔서 감사합니다.', no_speech_prob: 0.2, avg_logprob: -0.3 },
    { start: 2, end: 3, text: '음...', no_speech_prob: 0.85, avg_logprob: -1.1 },
    { start: 3.5, end: 6, text: '네, 금요일까지 반영하겠습니다.', no_speech_prob: 0.12, avg_logprob: -0.25 },
    { start: 6.5, end: 9, text: 'Thank you for watching!', no_speech_prob: 0.4, avg_logprob: -0.4 },
    { start: 9.2, end: 12, text: '반복 반복 반복 반복 반복 반복 반복 반복', compression_ratio: 3.2 },
  ]);

  assert.equal(filteredCount, 4);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].text, '네, 금요일까지 반영하겠습니다.');
});

test('alignWhisperSegmentsWithAcousticsDetailed uses proportional overlap and smooths isolated micro-flip-flops', () => {
  const acoustic: VoiceAcousticAnalysis = {
    sampleRate: 16000,
    totalDurationSeconds: 12,
    voicedDurationSeconds: 11,
    estimatedSpeakerCount: 2,
    confidence: 'high',
    confidenceScore: 0.9,
    overallPitchMinHz: 110,
    overallPitchMaxHz: 230,
    methodSummary: 'test',
    clusters: [
      {
        speakerId: 'SPK-1',
        label: '화자 1',
        vocalRegister: '남성 저음',
        medianPitchHz: 115,
        pitchMinHz: 108,
        pitchMaxHz: 125,
        pitchStdHz: 5,
        spectralCentroidHz: 920,
        spectralRolloffHz: 2300,
        bandEnergyRatios: {
          lowHz80to300: 0.4,
          warmthHz300to800: 0.3,
          formantHz800to2500: 0.2,
          presenceHz2500to6000: 0.1,
        },
        speakingSeconds: 10,
        speakingSharePercent: 90,
        segmentCount: 2,
        firstTimestampSec: 0,
        sampleTimestamps: ['00:00'],
      },
      {
        speakerId: 'SPK-2',
        label: '화자 2',
        vocalRegister: '여성 중고음',
        medianPitchHz: 225,
        pitchMinHz: 210,
        pitchMaxHz: 235,
        pitchStdHz: 6,
        spectralCentroidHz: 1800,
        spectralRolloffHz: 3500,
        bandEnergyRatios: {
          lowHz80to300: 0.2,
          warmthHz300to800: 0.3,
          formantHz800to2500: 0.35,
          presenceHz2500to6000: 0.15,
        },
        speakingSeconds: 1,
        speakingSharePercent: 10,
        segmentCount: 1,
        firstTimestampSec: 4,
        sampleTimestamps: ['00:04'],
      },
    ],
    timeline: [
      { speakerId: 'SPK-1', startSec: 0, endSec: 3.9, medianPitchHz: 115, spectralCentroidHz: 920, confidence: 0.9 },
      { speakerId: 'SPK-2', startSec: 4.0, endSec: 4.6, medianPitchHz: 225, spectralCentroidHz: 1800, confidence: 0.8 },
      { speakerId: 'SPK-1', startSec: 4.7, endSec: 10.0, medianPitchHz: 115, spectralCentroidHz: 920, confidence: 0.9 },
    ],
    pitchHistogram: [],
  };

  const detailed = alignWhisperSegmentsWithAcousticsDetailed({
    offsetSeconds: 0,
    acousticAnalysis: acoustic,
    segments: [
      { start: 0.2, end: 3.8, text: '첫 번째 안건 설명드립니다.' },
      // Short <= 1.0s & <= 14 chars isolated flip between two SPK-1 turns -> smoothed to SPK-1
      { start: 4.0, end: 4.6, text: '확인했습니다' },
      { start: 4.8, end: 9.0, text: '다음 공정 일정도 바로 보겠습니다.' },
      // Hallucination should be stripped and counted
      { start: 9.5, end: 11.0, text: '구독과 좋아요' },
    ],
  });

  assert.equal(detailed.filteredCount, 1);
  const outLines = detailed.text.split('\n');
  assert.equal(outLines.length, 3);
  assert.match(outLines[0], /화자 1/);
  assert.match(outLines[1], /화자 1.*확인했습니다/);
  assert.match(outLines[2], /화자 1/);
});

