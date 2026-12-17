import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWav16kMonoFromSamples } from './audioAnalysisLogic.ts';
import {
  analyzeAcousticSpeakersFromSamples,
  analyzeRealtimeAudioFrame,
  attachAcousticMetricsToSpeakers,
  decodeWavPcm16,
  formatAcousticPromptContext,
} from './voiceAcousticDiarizer.ts';

function appendSyntheticVoiceTurn(
  target: Float32Array,
  startSec: number,
  durationSec: number,
  sampleRate: number,
  f0Hz: number,
  harmonicProfile: number[],
  vibratoHz = 4.5,
  vibratoDepthHz = 3
): void {
  const startIdx = Math.floor(startSec * sampleRate);
  const totalSamples = Math.floor(durationSec * sampleRate);
  const fadeSamples = Math.floor(0.03 * sampleRate);

  let phase = 0;
  for (let i = 0; i < totalSamples && startIdx + i < target.length; i += 1) {
    const t = i / sampleRate;
    const instantF0 = f0Hz + vibratoDepthHz * Math.sin(2 * Math.PI * vibratoHz * t);
    phase += (2 * Math.PI * instantF0) / sampleRate;
    let sample = 0;
    for (let h = 0; h < harmonicProfile.length; h += 1) {
      const harmonicNum = h + 1;
      sample += harmonicProfile[h] * Math.sin(phase * harmonicNum);
    }
    let env = 0.55;
    if (i < fadeSamples) env *= i / fadeSamples;
    if (i > totalSamples - fadeSamples) env *= (totalSamples - i) / fadeSamples;
    target[startIdx + i] += sample * env;
  }
}

test('analyzeAcousticSpeakersFromSamples returns 0 speakers on silence', () => {
  const sr = 16000;
  const silent = new Float32Array(sr * 3);
  const res = analyzeAcousticSpeakersFromSamples(silent, { sampleRate: sr });
  assert.equal(res.estimatedSpeakerCount, 0);
  assert.equal(res.clusters.length, 0);
  assert.equal(res.timeline.length, 0);
});

test('detects single speaker accurately across multiple utterance pauses', () => {
  const sr = 16000;
  const buf = new Float32Array(sr * 9);
  const maleProfile = [0.6, 0.45, 0.25, 0.14, 0.08, 0.04];

  appendSyntheticVoiceTurn(buf, 0.2, 2.0, sr, 120, maleProfile, 4, 4);
  appendSyntheticVoiceTurn(buf, 3.0, 2.2, sr, 124, maleProfile, 4.5, 4);
  appendSyntheticVoiceTurn(buf, 6.0, 2.3, sr, 118, maleProfile, 3.8, 3);

  const res = analyzeAcousticSpeakersFromSamples(buf, { sampleRate: sr });
  assert.equal(res.estimatedSpeakerCount, 1);
  assert.equal(res.clusters.length, 1);
  assert.ok(
    res.clusters[0].medianPitchHz >= 110 && res.clusters[0].medianPitchHz <= 135,
    `Expected ~120Hz pitch, got ${res.clusters[0].medianPitchHz}`
  );
  assert.equal(res.clusters[0].speakingSharePercent, 100);
});

test('accurately separates 2 distinct speakers (male 112Hz vs female 228Hz)', () => {
  const sr = 16000;
  const buf = new Float32Array(sr * 14);
  const maleWarm = [0.7, 0.42, 0.2, 0.09, 0.04];
  const femaleBright = [0.35, 0.55, 0.48, 0.35, 0.22, 0.14, 0.08];

  appendSyntheticVoiceTurn(buf, 0.2, 2.4, sr, 112, maleWarm);
  appendSyntheticVoiceTurn(buf, 3.2, 2.5, sr, 228, femaleBright);
  appendSyntheticVoiceTurn(buf, 6.4, 2.4, sr, 115, maleWarm);
  appendSyntheticVoiceTurn(buf, 9.5, 2.8, sr, 232, femaleBright);

  const res = analyzeAcousticSpeakersFromSamples(buf, { sampleRate: sr });
  assert.equal(res.estimatedSpeakerCount, 2);
  assert.equal(res.clusters.length, 2);

  const pitches = res.clusters.map((c) => c.medianPitchHz).sort((a, b) => a - b);
  assert.ok(pitches[0] >= 102 && pitches[0] <= 125, `Low speaker pitch=${pitches[0]}`);
  assert.ok(pitches[1] >= 210 && pitches[1] <= 245, `High speaker pitch=${pitches[1]}`);
  assert.ok(res.clusters[1].spectralCentroidHz !== res.clusters[0].spectralCentroidHz);
  assert.ok(res.timeline.length >= 4);
  assert.ok(res.pitchHistogram.length >= 2);
});

test('accurately separates 3 distinct speakers (104Hz, 162Hz, 245Hz)', () => {
  const sr = 16000;
  const buf = new Float32Array(sr * 18);
  const spk1Bass = [0.75, 0.38, 0.14, 0.06, 0.02];
  const spk2Mid = [0.48, 0.52, 0.35, 0.22, 0.12];
  const spk3High = [0.28, 0.48, 0.52, 0.42, 0.3, 0.2];

  appendSyntheticVoiceTurn(buf, 0.2, 2.2, sr, 104, spk1Bass);
  appendSyntheticVoiceTurn(buf, 3.0, 2.2, sr, 162, spk2Mid);
  appendSyntheticVoiceTurn(buf, 6.0, 2.2, sr, 245, spk3High);
  appendSyntheticVoiceTurn(buf, 9.0, 2.2, sr, 106, spk1Bass);
  appendSyntheticVoiceTurn(buf, 12.0, 2.2, sr, 165, spk2Mid);
  appendSyntheticVoiceTurn(buf, 15.0, 2.2, sr, 242, spk3High);

  const res = analyzeAcousticSpeakersFromSamples(buf, { sampleRate: sr });
  assert.equal(res.estimatedSpeakerCount, 3);
  const sortedPitch = res.clusters.map((c) => c.medianPitchHz).sort((a, b) => a - b);
  assert.ok(sortedPitch[0] >= 95 && sortedPitch[0] <= 118);
  assert.ok(sortedPitch[1] >= 148 && sortedPitch[1] <= 178);
  assert.ok(sortedPitch[2] >= 225 && sortedPitch[2] <= 262);
});

test('supports expectedSpeakerCount calibration override and WAV PCM16 round-trip', () => {
  const sr = 16000;
  const buf = new Float32Array(sr * 8);
  const voiceA = [0.65, 0.4, 0.2, 0.1];
  const voiceB = [0.35, 0.55, 0.45, 0.3];

  appendSyntheticVoiceTurn(buf, 0.2, 2.5, sr, 118, voiceA);
  appendSyntheticVoiceTurn(buf, 3.8, 2.5, sr, 224, voiceB);

  const wavAb = encodeWav16kMonoFromSamples(buf, sr, 16000);
  const decoded = decodeWavPcm16(new Uint8Array(wavAb));
  assert.equal(decoded.sampleRate, 16000);

  const forcedOne = analyzeAcousticSpeakersFromSamples(decoded.samples, {
    sampleRate: decoded.sampleRate,
    expectedSpeakerCount: 1,
  });
  assert.equal(forcedOne.estimatedSpeakerCount, 1);

  const forcedTwo = analyzeAcousticSpeakersFromSamples(decoded.samples, {
    sampleRate: decoded.sampleRate,
    expectedSpeakerCount: 2,
  });
  assert.equal(forcedTwo.estimatedSpeakerCount, 2);

  const promptText = formatAcousticPromptContext(forcedTwo, 0, 8);
  assert.match(promptText, /총 화자 수:\s*\*\*2명\*\*/);
  assert.match(promptText, /화자 1:/);
  assert.match(promptText, /화자 2:/);

  const enriched = attachAcousticMetricsToSpeakers(
    [
      {
        speakerId: 'SPK-1',
        detectedLabel: '화자 1',
        assignedName: '홍길동',
        assignedTitle: '부장',
        assignedCompany: 'SEASTAR',
        sampleQuote: '네 시작하겠습니다',
        utteranceCount: 1,
      },
    ],
    forcedTwo
  );
  assert.ok(typeof enriched[0].medianPitchHz === 'number' && enriched[0].medianPitchHz > 80);
  assert.ok(enriched[0].vocalRegister);
});

test('analyzeRealtimeAudioFrame measures live F0 pitch on microphone frame', () => {
  const sr = 16000;
  const frame = new Float32Array(1024);
  appendSyntheticVoiceTurn(frame, 0, 1024 / sr, sr, 185, [0.5, 0.4, 0.25, 0.15], 0, 0);
  const live = analyzeRealtimeAudioFrame(frame, sr);
  assert.ok(live.pitchHz !== null);
  assert.ok(live.pitchHz! >= 175 && live.pitchHz! <= 195, `Live F0=${live.pitchHz}`);
  assert.ok(live.spectralCentroidHz > 150);
});

test('change-point splitting separates rapid zero-pause speaker transition within one voiced island', () => {
  const sr = 16000;
  const buf = new Float32Array(sr * 6);
  const maleWarm = [0.7, 0.42, 0.2, 0.09, 0.04];
  const femaleBright = [0.35, 0.55, 0.48, 0.35, 0.22, 0.14, 0.08];

  // Zero silence gap (< 50ms) between Speaker 1 (112Hz) and Speaker 2 (226Hz)
  appendSyntheticVoiceTurn(buf, 0.1, 2.5, sr, 112, maleWarm);
  appendSyntheticVoiceTurn(buf, 2.6, 2.5, sr, 226, femaleBright);

  const res = analyzeAcousticSpeakersFromSamples(buf, { sampleRate: sr });
  assert.equal(res.estimatedSpeakerCount, 2);
  assert.equal(res.clusters.length, 2);
  assert.ok(res.timeline.length >= 2);
});

