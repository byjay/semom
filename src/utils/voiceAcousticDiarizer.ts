import type {
  AcousticSpeakerProfile,
  AcousticTimelineTurn,
  FrequencyHistogramBin,
  SpeakerCluster,
  VoiceAcousticAnalysis,
} from '../types/meeting.ts';

const FFT_SIZE = 512;
const MEL_BANDS = 10;

interface FrameAcousticSample {
  timeSec: number;
  rms: number;
  pitchHz: number | null;
  periodicity: number;
  spectralCentroidHz: number;
  spectralRolloffHz: number;
  bandLow: number;
  bandWarmth: number;
  bandFormant: number;
  bandPresence: number;
  melShape: Float32Array;
  voiced: boolean;
}

interface SpeechWindowDescriptor {
  index: number;
  startSec: number;
  endSec: number;
  voicedSec: number;
  medianPitchHz: number;
  pitchMinHz: number;
  pitchMaxHz: number;
  logPitch: number;
  spectralCentroidHz: number;
  spectralRolloffHz: number;
  bandLow: number;
  bandWarmth: number;
  bandFormant: number;
  bandPresence: number;
  melShape: Float32Array;
  meanPeriodicity: number;
}

export interface AnalyzeAcousticOptions {
  sampleRate?: number;
  expectedSpeakerCount?: number | null;
  maxSpeakers?: number;
}

export interface RealtimeAcousticFrameResult {
  rms: number;
  pitchHz: number | null;
  periodicity: number;
  spectralCentroidHz: number;
  vocalRegister: string;
}

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + Math.max(0, hz) / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stdOf(values: number[], meanVal?: number): number {
  if (values.length <= 1) return 0;
  const mean =
    meanVal ?? values.reduce((acc, v) => acc + v, 0) / values.length;
  let sq = 0;
  for (let i = 0; i < values.length; i += 1) {
    const d = values[i] - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / values.length);
}

export function formatSecondsMmSs(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function classifyVocalRegister(
  medianPitchHz: number,
  spectralCentroidHz: number
): string {
  if (!Number.isFinite(medianPitchHz) || medianPitchHz <= 0) {
    return '음성 대역 미분류';
  }
  if (medianPitchHz < 118) {
    return '남성 저음역';
  }
  if (medianPitchHz < 155) {
    return spectralCentroidHz > 1450 ? '남성 중음역 (명료)' : '남성 중저음역';
  }
  if (medianPitchHz < 185) {
    return spectralCentroidHz < 1250 ? '남성 고음/중성 음역' : '중저음·혼합 음역';
  }
  if (medianPitchHz < 225) {
    return '여성 중음역';
  }
  return '여성 고음역';
}

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT.
 */
function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j += 1) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

interface SpectralContext {
  sampleRate: number;
  window: Float32Array;
  re: Float32Array;
  im: Float32Array;
  power: Float32Array;
  melCentersHz: number[];
  melBinRanges: Array<{ left: number; center: number; right: number }>;
}

function createSpectralContext(sampleRate: number): SpectralContext {
  const window = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i += 1) {
    window[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  }

  const maxFreq = Math.min(6500, sampleRate * 0.46);
  const minMel = hzToMel(80);
  const maxMel = hzToMel(Math.max(400, maxFreq));
  const melPoints: number[] = [];
  for (let i = 0; i < MEL_BANDS + 2; i += 1) {
    melPoints.push(
      melToHz(minMel + ((maxMel - minMel) * i) / (MEL_BANDS + 1))
    );
  }

  const binHz = sampleRate / FFT_SIZE;
  const maxBin = FFT_SIZE / 2 - 1;
  const melBinRanges: Array<{ left: number; center: number; right: number }> = [];
  for (let m = 1; m <= MEL_BANDS; m += 1) {
    const left = Math.max(1, Math.floor(melPoints[m - 1] / binHz));
    const center = Math.max(left + 1, Math.round(melPoints[m] / binHz));
    const right = Math.min(maxBin, Math.max(center + 1, Math.ceil(melPoints[m + 1] / binHz)));
    melBinRanges.push({ left, center, right });
  }

  return {
    sampleRate,
    window,
    re: new Float32Array(FFT_SIZE),
    im: new Float32Array(FFT_SIZE),
    power: new Float32Array(FFT_SIZE / 2),
    melCentersHz: melPoints.slice(1, -1),
    melBinRanges,
  };
}

function computeSpectralDescriptors(
  samples: Float32Array,
  startIdx: number,
  ctx: SpectralContext
): {
  spectralCentroidHz: number;
  spectralRolloffHz: number;
  bandLow: number;
  bandWarmth: number;
  bandFormant: number;
  bandPresence: number;
  melShape: Float32Array;
  speechBandRatio: number;
} {
  const { window, re, im, power, sampleRate, melBinRanges } = ctx;
  const len = samples.length;
  for (let i = 0; i < FFT_SIZE; i += 1) {
    const s = startIdx + i < len ? samples[startIdx + i] : 0;
    re[i] = s * window[i];
    im[i] = 0;
  }

  fftInPlace(re, im);

  const binHz = sampleRate / FFT_SIZE;
  const minBin = Math.max(1, Math.floor(80 / binHz));
  const maxBin = Math.min(FFT_SIZE / 2 - 1, Math.ceil(7500 / binHz));

  let totalEnergy = 0;
  let speechEnergy = 0;
  let weightedFreq = 0;

  let lowE = 0;
  let warmthE = 0;
  let formantE = 0;
  let presenceE = 0;

  for (let k = minBin; k <= maxBin; k += 1) {
    const p = re[k] * re[k] + im[k] * im[k];
    power[k] = p;
    const freq = k * binHz;
    totalEnergy += p;
    weightedFreq += freq * p;

    if (freq <= 3400) {
      speechEnergy += p;
    }
    if (freq < 300) {
      lowE += p;
    } else if (freq < 800) {
      warmthE += p;
    } else if (freq < 2500) {
      formantE += p;
    } else {
      presenceE += p;
    }
  }

  const safeTotal = totalEnergy > 1e-12 ? totalEnergy : 1;
  const spectralCentroidHz =
    totalEnergy > 1e-12 ? weightedFreq / safeTotal : 0;

  let cumulative = 0;
  let spectralRolloffHz = spectralCentroidHz;
  const rolloffTarget = safeTotal * 0.85;
  for (let k = minBin; k <= maxBin; k += 1) {
    cumulative += power[k];
    if (cumulative >= rolloffTarget) {
      spectralRolloffHz = k * binHz;
      break;
    }
  }

  const bandSum = lowE + warmthE + formantE + presenceE || 1;
  const melRaw = new Float32Array(MEL_BANDS);
  let melMean = 0;
  for (let m = 0; m < MEL_BANDS; m += 1) {
    const { left, center, right } = melBinRanges[m];
    let energy = 0;
    for (let k = left; k < center; k += 1) {
      energy += (power[k] * (k - left)) / Math.max(1, center - left);
    }
    for (let k = center; k <= right; k += 1) {
      energy += (power[k] * (right - k + 1)) / Math.max(1, right - center + 1);
    }
    const logVal = Math.log(1e-6 + energy);
    melRaw[m] = logVal;
    melMean += logVal;
  }
  melMean /= MEL_BANDS;

  const melShape = new Float32Array(MEL_BANDS);
  let normSq = 0;
  for (let m = 0; m < MEL_BANDS; m += 1) {
    const centered = melRaw[m] - melMean;
    melShape[m] = centered;
    normSq += centered * centered;
  }
  const norm = Math.sqrt(normSq) || 1;
  for (let m = 0; m < MEL_BANDS; m += 1) {
    melShape[m] /= norm;
  }

  return {
    spectralCentroidHz,
    spectralRolloffHz,
    bandLow: (lowE / bandSum) * 100,
    bandWarmth: (warmthE / bandSum) * 100,
    bandFormant: (formantE / bandSum) * 100,
    bandPresence: (presenceE / bandSum) * 100,
    melShape,
    speechBandRatio: speechEnergy / safeTotal,
  };
}

/**
 * YIN fundamental frequency (F0) estimator on a single audio frame.
 * Avoids octave halving/doubling errors typical of raw autocorrelation.
 */
export function estimateFramePitchYIN(
  samples: Float32Array,
  startIdx: number,
  frameSize: number,
  sampleRate: number
): { pitchHz: number | null; periodicity: number } {
  const avail = Math.min(frameSize, samples.length - startIdx);
  const half = Math.floor(avail / 2);
  const lagMin = Math.max(4, Math.floor(sampleRate / 420));
  const lagMax = Math.min(half - 2, Math.ceil(sampleRate / 65));

  if (lagMax <= lagMin + 2) {
    return { pitchHz: null, periodicity: 0 };
  }

  const diff = new Float32Array(lagMax + 2);
  for (let tau = 1; tau <= lagMax + 1; tau += 1) {
    let sum = 0;
    for (let j = 0; j < half; j += 1) {
      const delta = samples[startIdx + j] - samples[startIdx + j + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float32Array(lagMax + 2);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= lagMax + 1; tau += 1) {
    runningSum += diff[tau];
    cmnd[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;
  }

  let bestTau = -1;
  for (let tau = lagMin; tau <= lagMax; tau += 1) {
    if (cmnd[tau] < 0.22) {
      while (tau + 1 <= lagMax && cmnd[tau + 1] < cmnd[tau]) {
        tau += 1;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    let minVal = 1;
    let minTau = -1;
    for (let tau = lagMin; tau <= lagMax; tau += 1) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        minTau = tau;
      }
    }
    if (minTau !== -1 && minVal < 0.42) {
      bestTau = minTau;
    }
  }

  if (bestTau <= 0) {
    return { pitchHz: null, periodicity: 0 };
  }

  let refinedTau = bestTau;
  if (bestTau > lagMin && bestTau < lagMax) {
    const s0 = cmnd[bestTau - 1];
    const s1 = cmnd[bestTau];
    const s2 = cmnd[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) < 1) {
        refinedTau = bestTau + shift;
      }
    }
  }

  const pitchHz = sampleRate / refinedTau;
  if (!Number.isFinite(pitchHz) || pitchHz < 65 || pitchHz > 420) {
    return { pitchHz: null, periodicity: 0 };
  }

  const periodicity = Math.max(0, Math.min(1, 1 - cmnd[bestTau]));
  return { pitchHz, periodicity };
}

/**
 * Evaluates a single live Web Audio microphone buffer for real-time Hz & vocal register readout.
 */
export function analyzeRealtimeAudioFrame(
  timeDomain: Float32Array,
  sampleRate = 16000
): RealtimeAcousticFrameResult {
  let sumSq = 0;
  for (let i = 0; i < timeDomain.length; i += 1) {
    sumSq += timeDomain[i] * timeDomain[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, timeDomain.length));
  if (rms < 0.008) {
    return {
      rms,
      pitchHz: null,
      periodicity: 0,
      spectralCentroidHz: 0,
      vocalRegister: '대기',
    };
  }

  const ctx = createSpectralContext(sampleRate);
  const spec = computeSpectralDescriptors(timeDomain, 0, ctx);
  const frameLen = Math.min(timeDomain.length, Math.round(sampleRate * 0.045));
  const { pitchHz, periodicity } = estimateFramePitchYIN(
    timeDomain,
    0,
    frameLen,
    sampleRate
  );
  const cleanPitch =
    pitchHz !== null && periodicity >= 0.5 ? Math.round(pitchHz) : null;
  const centroid = Math.round(spec.spectralCentroidHz);

  return {
    rms,
    pitchHz: cleanPitch,
    periodicity,
    spectralCentroidHz: centroid,
    vocalRegister: cleanPitch
      ? classifyVocalRegister(cleanPitch, centroid)
      : '무성음/자음',
  };
}

/**
 * Converts raw signed 16-bit little-endian PCM buffer into normalized [-1, 1] Float32Array.
 */
export function pcm16BufferToFloat32(pcmBytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  const view = new DataView(
    pcmBytes.buffer,
    pcmBytes.byteOffset,
    sampleCount * 2
  );
  for (let i = 0; i < sampleCount; i += 1) {
    const val = view.getInt16(i * 2, true);
    out[i] = val < 0 ? val / 32768 : val / 32767;
  }
  return out;
}

/**
 * Parses uncompressed 16-bit PCM WAV bytes into mono Float32 samples and sampleRate.
 */
export function decodeWavPcm16(wavBytes: Uint8Array): {
  samples: Float32Array;
  sampleRate: number;
} {
  if (wavBytes.byteLength < 44) {
    throw new Error('유효한 WAV 파일 헤더가 아닙니다.');
  }
  const view = new DataView(
    wavBytes.buffer,
    wavBytes.byteOffset,
    wavBytes.byteLength
  );
  const channels = Math.max(1, view.getUint16(22, true));
  const sampleRate = Math.max(4000, view.getUint32(24, true));
  const bitsPerSample = view.getUint16(34, true);
  if (bitsPerSample !== 16) {
    throw new Error(`지원하지 않는 WAV 비트 깊이(${bitsPerSample}bit)입니다.`);
  }

  let offset = 12;
  let dataStart = 44;
  let dataSize = wavBytes.byteLength - 44;
  while (offset + 8 <= wavBytes.byteLength) {
    const chunkId = String.fromCharCode(
      wavBytes[offset],
      wavBytes[offset + 1],
      wavBytes[offset + 2],
      wavBytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'data') {
      dataStart = offset + 8;
      dataSize = Math.min(chunkSize, wavBytes.byteLength - dataStart);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  const totalFrames = Math.floor(dataSize / (2 * channels));
  const mono = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i += 1) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      const sampleOffset = dataStart + (i * channels + ch) * 2;
      const val = view.getInt16(sampleOffset, true);
      sum += val < 0 ? val / 32768 : val / 32767;
    }
    mono[i] = sum / channels;
  }
  return { samples: mono, sampleRate };
}

function windowDistance(a: SpeechWindowDescriptor, b: SpeechWindowDescriptor): {
  total: number;
  pitchSemitones: number;
  timbre: number;
} {
  const pitchSemitones = 12 * Math.abs(a.logPitch - b.logPitch);
  let melDot = 0;
  for (let m = 0; m < MEL_BANDS; m += 1) {
    melDot += a.melShape[m] * b.melShape[m];
  }
  const melCosDist = Math.max(0, 1 - melDot);
  const centroidDiff = Math.abs(a.spectralCentroidHz - b.spectralCentroidHz) / 900;
  const bandDiff =
    (Math.abs(a.bandLow - b.bandLow) +
      Math.abs(a.bandFormant - b.bandFormant) +
      Math.abs(a.bandPresence - b.bandPresence)) /
    60;

  const timbre = 0.58 * (melCosDist / 0.22) + 0.26 * centroidDiff + 0.16 * bandDiff;
  const total = 0.56 * (pitchSemitones / 3.2) + 0.44 * timbre;
  return { total, pitchSemitones, timbre };
}

function computeClusterCentroids(
  windows: SpeechWindowDescriptor[],
  assignments: number[],
  k: number
): SpeechWindowDescriptor[] {
  const centroids: SpeechWindowDescriptor[] = [];
  for (let c = 0; c < k; c += 1) {
    const members = windows.filter((_, idx) => assignments[idx] === c);
    if (members.length === 0) continue;
    const melSum = new Float32Array(MEL_BANDS);
    let logPitchSum = 0;
    let centSum = 0;
    let rollSum = 0;
    let lowSum = 0;
    let warmSum = 0;
    let formSum = 0;
    let presSum = 0;
    for (const m of members) {
      logPitchSum += m.logPitch;
      centSum += m.spectralCentroidHz;
      rollSum += m.spectralRolloffHz;
      lowSum += m.bandLow;
      warmSum += m.bandWarmth;
      formSum += m.bandFormant;
      presSum += m.bandPresence;
      for (let b = 0; b < MEL_BANDS; b += 1) {
        melSum[b] += m.melShape[b];
      }
    }
    const n = members.length;
    let melNormSq = 0;
    for (let b = 0; b < MEL_BANDS; b += 1) {
      melSum[b] /= n;
      melNormSq += melSum[b] * melSum[b];
    }
    const melNorm = Math.sqrt(melNormSq) || 1;
    for (let b = 0; b < MEL_BANDS; b += 1) {
      melSum[b] /= melNorm;
    }

    const meanLogPitch = logPitchSum / n;
    centroids.push({
      index: c,
      startSec: members[0].startSec,
      endSec: members[members.length - 1].endSec,
      voicedSec: members.reduce((s, m) => s + m.voicedSec, 0),
      medianPitchHz: Math.pow(2, meanLogPitch),
      pitchMinHz: Math.min(...members.map((m) => m.pitchMinHz)),
      pitchMaxHz: Math.max(...members.map((m) => m.pitchMaxHz)),
      logPitch: meanLogPitch,
      spectralCentroidHz: centSum / n,
      spectralRolloffHz: rollSum / n,
      bandLow: lowSum / n,
      bandWarmth: warmSum / n,
      bandFormant: formSum / n,
      bandPresence: presSum / n,
      melShape: melSum,
      meanPeriodicity: 1,
    });
  }
  return centroids;
}

function evaluateSilhouette(
  distMatrix: number[][],
  assignments: number[],
  k: number
): number {
  const n = assignments.length;
  if (k <= 1 || n <= k) return 0;

  let totalSil = 0;
  for (let i = 0; i < n; i += 1) {
    const ci = assignments[i];
    let intraSum = 0;
    let intraCount = 0;
    const interSums = new Float64Array(k);
    const interCounts = new Int32Array(k);

    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const cj = assignments[j];
      if (cj === ci) {
        intraSum += distMatrix[i][j];
        intraCount += 1;
      } else {
        interSums[cj] += distMatrix[i][j];
        interCounts[cj] += 1;
      }
    }

    if (intraCount === 0) {
      continue;
    }
    const a = intraSum / intraCount;
    let b = Infinity;
    for (let c = 0; c < k; c += 1) {
      if (c === ci || interCounts[c] === 0) continue;
      const meanDist = interSums[c] / interCounts[c];
      if (meanDist < b) b = meanDist;
    }
    if (!Number.isFinite(b)) continue;
    const denom = Math.max(a, b, 1e-6);
    totalSil += (b - a) / denom;
  }

  return totalSil / n;
}

function agglomerativeClusterCut(
  windows: SpeechWindowDescriptor[],
  distMatrix: number[][],
  targetK: number
): number[] {
  const n = windows.length;
  const k = Math.max(1, Math.min(targetK, n));
  let groups: number[][] = windows.map((_, idx) => [idx]);

  while (groups.length > k) {
    let bestI = 0;
    let bestJ = 1;
    let bestDist = Infinity;

    for (let i = 0; i < groups.length; i += 1) {
      for (let j = i + 1; j < groups.length; j += 1) {
        // Average linkage (UPGMA) weighted gently by size balance (Ward-like)
        let sum = 0;
        for (const a of groups[i]) {
          for (const b of groups[j]) {
            sum += distMatrix[a][b];
          }
        }
        const avgDist = sum / (groups[i].length * groups[j].length);
        if (avgDist < bestDist) {
          bestDist = avgDist;
          bestI = i;
          bestJ = j;
        }
      }
    }

    const merged = [...groups[bestI], ...groups[bestJ]];
    groups = groups.filter((_, idx) => idx !== bestI && idx !== bestJ);
    groups.push(merged);
  }

  const assignments = new Array<number>(n).fill(0);
  groups.forEach((grp, clusterIdx) => {
    for (const memberIdx of grp) {
      assignments[memberIdx] = clusterIdx;
    }
  });
  return assignments;
}

function renumberAssignmentsCompact(assignments: number[]): {
  mapped: number[];
  k: number;
} {
  const order = new Map<number, number>();
  const mapped = assignments.map((c) => {
    if (!order.has(c)) {
      order.set(c, order.size);
    }
    return order.get(c)!;
  });
  return { mapped, k: order.size };
}

function selectOptimalSpeakerClustering(
  windows: SpeechWindowDescriptor[],
  expectedSpeakerCount?: number | null,
  maxSpeakers = 8
): { assignments: number[]; k: number; confidenceScore: number } {
  const n = windows.length;
  if (n === 0) {
    return { assignments: [], k: 0, confidenceScore: 0 };
  }
  if (n === 1) {
    return { assignments: [0], k: 1, confidenceScore: 0.72 };
  }

  const distMatrix: number[][] = Array.from({ length: n }, () =>
    new Array<number>(n).fill(0)
  );
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const d = windowDistance(windows[i], windows[j]).total;
      distMatrix[i][j] = d;
      distMatrix[j][i] = d;
    }
  }

  const clampedMaxK = Math.max(1, Math.min(maxSpeakers, n));

  if (
    typeof expectedSpeakerCount === 'number' &&
    Number.isFinite(expectedSpeakerCount) &&
    expectedSpeakerCount >= 1
  ) {
    const forcedK = Math.min(n, Math.max(1, Math.round(expectedSpeakerCount)));
    const forcedAssign = agglomerativeClusterCut(windows, distMatrix, forcedK);
    const compacted = renumberAssignmentsCompact(forcedAssign);
    const sil =
      compacted.k > 1 ? evaluateSilhouette(distMatrix, compacted.mapped, compacted.k) : 0.85;
    return {
      assignments: compacted.mapped,
      k: compacted.k,
      confidenceScore: Math.max(0.55, Math.min(0.98, 0.55 + Math.max(0, sil) * 0.45)),
    };
  }

  let bestK = 1;
  let bestScore = -Infinity;
  let bestAssignments = new Array<number>(n).fill(0);
  let bestRawSil = 0;

  for (let k = 2; k <= clampedMaxK; k += 1) {
    const rawAssign = agglomerativeClusterCut(windows, distMatrix, k);
    const { mapped } = renumberAssignmentsCompact(rawAssign);
    const sil = evaluateSilhouette(distMatrix, mapped, k);
    const centroids = computeClusterCentroids(windows, mapped, k);

    // Check cluster support & pairwise separation
    const counts = new Array<number>(k).fill(0);
    for (const c of mapped) counts[c] += 1;
    const minCount = Math.min(...counts);
    const hasTinyOutlier = n >= 6 && minCount === 1;

    let minCentroidPairDist = Infinity;
    for (let a = 0; a < centroids.length; a += 1) {
      for (let b = a + 1; b < centroids.length; b += 1) {
        const d = windowDistance(centroids[a], centroids[b]);
        if (d.total < minCentroidPairDist) {
          minCentroidPairDist = d.total;
        }
      }
    }

    // Penalize over-splitting tiny clusters or weak separations
    const outlierPenalty = hasTinyOutlier && minCentroidPairDist < 1.35 ? 0.14 : 0;
    const closePairPenalty = minCentroidPairDist < 0.78 ? 0.25 : 0;
    const complexityPenalty = (k - 2) * 0.015;
    const score = sil - outlierPenalty - closePairPenalty - complexityPenalty;

    if (score > bestScore) {
      bestScore = score;
      bestRawSil = sil;
      bestK = k;
      bestAssignments = mapped;
    }
  }

  // Single-speaker gate: prevent false splitting when all speech belongs to 1 voice
  if (bestK >= 2) {
    const k2Centroids = computeClusterCentroids(windows, bestAssignments, bestK);
    let maxPairDist = 0;
    let maxPitchSt = 0;
    let maxTimbre = 0;
    for (let a = 0; a < k2Centroids.length; a += 1) {
      for (let b = a + 1; b < k2Centroids.length; b += 1) {
        const d = windowDistance(k2Centroids[a], k2Centroids[b]);
        if (d.total > maxPairDist) maxPairDist = d.total;
        if (d.pitchSemitones > maxPitchSt) maxPitchSt = d.pitchSemitones;
        if (d.timbre > maxTimbre) maxTimbre = d.timbre;
      }
    }

    const collapseToOne =
      bestRawSil < 0.34 ||
      (maxPitchSt < 2.15 && maxTimbre < 0.72 && bestRawSil < 0.54) ||
      maxPairDist < 0.72;

    if (collapseToOne) {
      return {
        assignments: new Array<number>(n).fill(0),
        k: 1,
        confidenceScore: Math.max(0.68, Math.min(0.95, 0.92 - Math.max(0, bestRawSil) * 0.35)),
      };
    }
  }

  // Post-merge guard: merge any overly similar pair of clusters
  let currentAssignments = [...bestAssignments];
  let currentK = bestK;
  while (currentK > 1) {
    const centroids = computeClusterCentroids(windows, currentAssignments, currentK);
    let mergeA = -1;
    let mergeB = -1;
    let closestTotal = Infinity;
    for (let a = 0; a < centroids.length; a += 1) {
      for (let b = a + 1; b < centroids.length; b += 1) {
        const d = windowDistance(centroids[a], centroids[b]);
        if (
          d.pitchSemitones < 1.95 &&
          d.timbre < 0.68 &&
          d.total < 0.82 &&
          d.total < closestTotal
        ) {
          closestTotal = d.total;
          mergeA = a;
          mergeB = b;
        }
      }
    }
    if (mergeA === -1) break;
    currentAssignments = currentAssignments.map((c) => (c === mergeB ? mergeA : c));
    const compacted = renumberAssignmentsCompact(currentAssignments);
    currentAssignments = compacted.mapped;
    currentK = compacted.k;
  }

  const finalSil =
    currentK > 1 ? evaluateSilhouette(distMatrix, currentAssignments, currentK) : 0.85;
  const confidenceScore =
    currentK === 1
      ? 0.86
      : Math.max(0.48, Math.min(0.98, 0.45 + Math.max(0, finalSil) * 0.65));

  return {
    assignments: currentAssignments,
    k: currentK,
    confidenceScore,
  };
}

/**
 * Performs pure DSP acoustic frequency analysis (YIN F0 pitch, FFT spectral centroid/rolloff,
 * 4 voice frequency bands, 10-band log-mel shape, VAD, and UPGMA + Silhouette clustering)
 * on mono audio samples to accurately estimate speaker count and acoustic voiceprints.
 */
export function analyzeAcousticSpeakersFromSamples(
  samples: Float32Array,
  options: AnalyzeAcousticOptions = {}
): VoiceAcousticAnalysis {
  const sampleRate = Math.max(8000, Math.round(options.sampleRate || 16000));
  const totalDurationSeconds = Number(
    (samples.length / sampleRate).toFixed(1)
  );

  if (samples.length < sampleRate * 0.3) {
    return {
      sampleRate,
      totalDurationSeconds,
      voicedDurationSeconds: 0,
      estimatedSpeakerCount: 0,
      targetSpeakerCount: options.expectedSpeakerCount ?? null,
      confidence: 'low',
      confidenceScore: 0,
      overallPitchMinHz: 0,
      overallPitchMaxHz: 0,
      methodSummary:
        '오디오 길이가 너무 짧아 음성 주파수 화자 분석을 수행하지 못했습니다.',
      clusters: [],
      timeline: [],
      pitchHistogram: [],
    };
  }

  const hopSamples = Math.round(sampleRate * 0.02); // 20ms hop (50 fps)
  const yinFrameSamples = Math.round(sampleRate * 0.04); // 40ms pitch frame (>=2 cycles of 65Hz)
  const specCtx = createSpectralContext(sampleRate);

  const rawFrames: FrameAcousticSample[] = [];
  const rmsValues: number[] = [];

  for (let pos = 0; pos + FFT_SIZE <= samples.length; pos += hopSamples) {
    let sumSq = 0;
    const endPos = Math.min(samples.length, pos + hopSamples);
    for (let j = pos; j < endPos; j += 1) {
      sumSq += samples[j] * samples[j];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, endPos - pos));
    rmsValues.push(rms);

    const spec = computeSpectralDescriptors(samples, pos, specCtx);
    const { pitchHz, periodicity } = estimateFramePitchYIN(
      samples,
      pos,
      yinFrameSamples,
      sampleRate
    );

    rawFrames.push({
      timeSec: pos / sampleRate,
      rms,
      pitchHz,
      periodicity,
      spectralCentroidHz: spec.spectralCentroidHz,
      spectralRolloffHz: spec.spectralRolloffHz,
      bandLow: spec.bandLow,
      bandWarmth: spec.bandWarmth,
      bandFormant: spec.bandFormant,
      bandPresence: spec.bandPresence,
      melShape: spec.melShape,
      voiced: false, // determined right after noise-floor calibration
    });
  }

  if (rmsValues.length === 0) {
    return {
      sampleRate,
      totalDurationSeconds,
      voicedDurationSeconds: 0,
      estimatedSpeakerCount: 0,
      targetSpeakerCount: options.expectedSpeakerCount ?? null,
      confidence: 'low',
      confidenceScore: 0,
      overallPitchMinHz: 0,
      overallPitchMaxHz: 0,
      methodSummary: '유효한 오디오 프레임이 감지되지 않았습니다.',
      clusters: [],
      timeline: [],
      pitchHistogram: [],
    };
  }

  const sortedRms = [...rmsValues].sort((a, b) => a - b);
  const noiseFloor = sortedRms[Math.floor(sortedRms.length * 0.15)] || 0;
  const peakRms = sortedRms[Math.floor(sortedRms.length * 0.96)] || 0;
  const adaptiveThreshold = Math.max(
    0.006,
    noiseFloor * 2.1,
    peakRms * 0.08
  );

  for (let i = 0; i < rawFrames.length; i += 1) {
    const f = rawFrames[i];
    f.voiced =
      f.rms >= adaptiveThreshold &&
      f.pitchHz !== null &&
      f.periodicity >= 0.54;
  }

  // 5-frame median pitch smoothing inside voiced islands
  const smoothedPitches = rawFrames.map((f) => f.pitchHz);
  for (let i = 0; i < rawFrames.length; i += 1) {
    if (!rawFrames[i].voiced) continue;
    const neighborhood: number[] = [];
    for (let d = -2; d <= 2; d += 1) {
      const idx = i + d;
      if (idx >= 0 && idx < rawFrames.length && rawFrames[idx].voiced && rawFrames[idx].pitchHz) {
        neighborhood.push(rawFrames[idx].pitchHz!);
      }
    }
    if (neighborhood.length >= 2) {
      smoothedPitches[i] = medianOf(neighborhood);
    }
  }
  for (let i = 0; i < rawFrames.length; i += 1) {
    rawFrames[i].pitchHz = smoothedPitches[i];
  }

  // Group voiced frames into continuous speech islands (bridging <= 0.28s gaps)
  const maxGapFrames = 14; // 14 * 20ms = 280ms
  const islands: FrameAcousticSample[][] = [];
  let currentIsland: FrameAcousticSample[] = [];
  let unvoicedGap = 0;

  for (let i = 0; i < rawFrames.length; i += 1) {
    const f = rawFrames[i];
    if (f.voiced && f.pitchHz !== null) {
      currentIsland.push(f);
      unvoicedGap = 0;
    } else if (currentIsland.length > 0) {
      unvoicedGap += 1;
      if (unvoicedGap > maxGapFrames) {
        islands.push(currentIsland);
        currentIsland = [];
        unvoicedGap = 0;
      }
    }
  }
  if (currentIsland.length > 0) {
    islands.push(currentIsland);
  }

  // Octave-jump stabilization & 5-frame median smoothing within each voiced island
  for (const island of islands) {
    const islandPitches = island.map((f) => f.pitchHz!).filter((p) => p > 0);
    if (islandPitches.length >= 5) {
      const islandMed = medianOf(islandPitches);
      for (let i = 0; i < island.length; i += 1) {
        const p = island[i].pitchHz!;
        // Snap isolated 2x octave-up or 0.5x octave-down errors when periodicity isn't rock-solid
        if (p > islandMed * 1.88 && p < islandMed * 2.15 && island[i].periodicity < 0.78) {
          island[i].pitchHz = p / 2;
        } else if (p < islandMed * 0.54 && p > islandMed * 0.46 && island[i].periodicity < 0.78) {
          island[i].pitchHz = p * 2;
        }
      }
    }
    const smoothed = island.map((f) => f.pitchHz!);
    for (let i = 0; i < island.length; i += 1) {
      const neighborhood: number[] = [];
      for (let d = -2; d <= 2; d += 1) {
        const idx = i + d;
        if (idx >= 0 && idx < island.length && island[idx].pitchHz) {
          neighborhood.push(island[idx].pitchHz!);
        }
      }
      if (neighborhood.length >= 2) {
        smoothed[i] = medianOf(neighborhood);
      }
    }
    for (let i = 0; i < island.length; i += 1) {
      island[i].pitchHz = smoothed[i];
    }
  }

  // Split islands at rapid speaker change points (>= 3.0 semitones F0 shift or strong spectral shift)
  const splitIslandAtChangePoints = (
    island: FrameAcousticSample[]
  ): FrameAcousticSample[][] => {
    const probeLen = 18; // 0.36s sub-blocks
    if (island.length < probeLen * 2 + 4) return [island];

    const calcBlockStats = (startIdx: number, endIdx: number) => {
      const sub = island.slice(startIdx, endIdx);
      const medF0 = medianOf(sub.map((f) => f.pitchHz!));
      const melAvg = new Float32Array(MEL_BANDS);
      for (const f of sub) {
        for (let b = 0; b < MEL_BANDS; b += 1) melAvg[b] += f.melShape[b];
      }
      let normSq = 0;
      for (let b = 0; b < MEL_BANDS; b += 1) {
        melAvg[b] /= sub.length;
        normSq += melAvg[b] * melAvg[b];
      }
      const norm = Math.sqrt(normSq) || 1;
      for (let b = 0; b < MEL_BANDS; b += 1) melAvg[b] /= norm;
      return { medF0, melAvg };
    };

    const chunks: FrameAcousticSample[][] = [];
    let chunkStart = 0;
    let cursor = probeLen;
    while (cursor + probeLen <= island.length) {
      if (cursor - chunkStart >= probeLen) {
        const left = calcBlockStats(Math.max(chunkStart, cursor - probeLen), cursor);
        const right = calcBlockStats(cursor, Math.min(island.length, cursor + probeLen));
        const semitoneDiff = Math.abs(Math.log2(right.medF0 / Math.max(50, left.medF0)) * 12);
        let melCos = 0;
        for (let b = 0; b < MEL_BANDS; b += 1) {
          melCos += left.melAvg[b] * right.melAvg[b];
        }
        const melDist = 1 - Math.max(-1, Math.min(1, melCos));
        if (semitoneDiff >= 3.0 || (semitoneDiff >= 1.9 && melDist >= 0.42)) {
          chunks.push(island.slice(chunkStart, cursor));
          chunkStart = cursor;
          cursor += probeLen;
          continue;
        }
      }
      cursor += 6; // step 120ms
    }
    if (chunkStart < island.length) {
      const tail = island.slice(chunkStart);
      if (tail.length < 8 && chunks.length > 0) {
        chunks[chunks.length - 1].push(...tail);
      } else {
        chunks.push(tail);
      }
    }
    return chunks;
  };

  const segmentedIslands: FrameAcousticSample[][] = [];
  for (const island of islands) {
    if (island.length < 10) continue; // < 0.20s voiced
    segmentedIslands.push(...splitIslandAtChangePoints(island));
  }

  // Break long islands into <= 1.6s sub-windows and filter out tiny < 0.16s blips
  const maxFramesPerWindow = 80; // 1.6s of voiced frames
  const windows: SpeechWindowDescriptor[] = [];

  for (const island of segmentedIslands) {
    if (island.length < 8) continue;
    for (let start = 0; start < island.length; start += maxFramesPerWindow) {
      const slice = island.slice(start, start + maxFramesPerWindow);
      if (slice.length < 8 && island.length > maxFramesPerWindow && windows.length > 0) {
        // Merge short tail into previous slice
        const prev = windows[windows.length - 1];
        const mergedEnd = slice[slice.length - 1].timeSec + 0.04;
        prev.endSec = Number(mergedEnd.toFixed(2));
        prev.voicedSec = Number((prev.voicedSec + slice.length * 0.02).toFixed(2));
        continue;
      }
      if (slice.length < 8) continue;

      const pitches = slice.map((f) => f.pitchHz!).filter((p) => p > 0);
      const medPitch = medianOf(pitches);
      const sortedPitch = [...pitches].sort((a, b) => a - b);
      const p10 = sortedPitch[Math.floor(sortedPitch.length * 0.1)] || medPitch;
      const p90 = sortedPitch[Math.floor(sortedPitch.length * 0.9)] || medPitch;

      const melSum = new Float32Array(MEL_BANDS);
      let centSum = 0;
      let rollSum = 0;
      let lowSum = 0;
      let warmSum = 0;
      let formSum = 0;
      let presSum = 0;
      let perSum = 0;

      for (const f of slice) {
        centSum += f.spectralCentroidHz;
        rollSum += f.spectralRolloffHz;
        lowSum += f.bandLow;
        warmSum += f.bandWarmth;
        formSum += f.bandFormant;
        presSum += f.bandPresence;
        perSum += f.periodicity;
        for (let b = 0; b < MEL_BANDS; b += 1) {
          melSum[b] += f.melShape[b];
        }
      }
      const len = slice.length;
      let melNormSq = 0;
      for (let b = 0; b < MEL_BANDS; b += 1) {
        melSum[b] /= len;
        melNormSq += melSum[b] * melSum[b];
      }
      const melNorm = Math.sqrt(melNormSq) || 1;
      for (let b = 0; b < MEL_BANDS; b += 1) {
        melSum[b] /= melNorm;
      }

      windows.push({
        index: windows.length,
        startSec: Number(slice[0].timeSec.toFixed(2)),
        endSec: Number((slice[slice.length - 1].timeSec + 0.04).toFixed(2)),
        voicedSec: Number((slice.length * 0.02).toFixed(2)),
        medianPitchHz: medPitch,
        pitchMinHz: p10,
        pitchMaxHz: p90,
        logPitch: Math.log2(Math.max(65, medPitch)),
        spectralCentroidHz: centSum / len,
        spectralRolloffHz: rollSum / len,
        bandLow: lowSum / len,
        bandWarmth: warmSum / len,
        bandFormant: formSum / len,
        bandPresence: presSum / len,
        melShape: melSum,
        meanPeriodicity: perSum / len,
      });
    }
  }

  if (windows.length === 0) {
    return {
      sampleRate,
      totalDurationSeconds,
      voicedDurationSeconds: 0,
      estimatedSpeakerCount: 0,
      targetSpeakerCount: options.expectedSpeakerCount ?? null,
      confidence: 'low',
      confidenceScore: 0,
      overallPitchMinHz: 0,
      overallPitchMaxHz: 0,
      methodSummary:
        '유효한 유성음(기본 주파수 65~420Hz) 발화 구간이 감지되지 않았습니다.',
      clusters: [],
      timeline: [],
      pitchHistogram: [],
    };
  }

  const { assignments, k, confidenceScore } = selectOptimalSpeakerClustering(
    windows,
    options.expectedSpeakerCount,
    options.maxSpeakers ?? 8
  );

  // Order clusters chronologically by first appearance and assign SPK-1, SPK-2, ...
  const firstIdxByCluster = new Map<number, number>();
  assignments.forEach((cid, wIdx) => {
    if (!firstIdxByCluster.has(cid)) {
      firstIdxByCluster.set(cid, wIdx);
    }
  });
  const sortedClusterOrder = Array.from(firstIdxByCluster.entries())
    .sort((a, b) => a[1] - b[1])
    .map(([cid]) => cid);
  const clusterToSpeakerId = new Map<number, string>();
  sortedClusterOrder.forEach((cid, idx) => {
    clusterToSpeakerId.set(cid, `SPK-${idx + 1}`);
  });

  const totalVoicedSec = windows.reduce((s, w) => s + w.voicedSec, 0) || 1;
  const profiles: AcousticSpeakerProfile[] = [];

  for (let i = 0; i < sortedClusterOrder.length; i += 1) {
    const cid = sortedClusterOrder[i];
    const speakerId = clusterToSpeakerId.get(cid)!;
    const members = windows.filter((_, idx) => assignments[idx] === cid);

    const pitches = members.map((m) => m.medianPitchHz);
    const medPitch = Math.round(medianOf(pitches));
    const minPitch = Math.round(Math.min(...members.map((m) => m.pitchMinHz)));
    const maxPitch = Math.round(Math.max(...members.map((m) => m.pitchMaxHz)));
    const pitchStd = Math.round(stdOf(pitches));
    const centroid = Math.round(
      medianOf(members.map((m) => m.spectralCentroidHz))
    );
    const rolloff = Math.round(
      medianOf(members.map((m) => m.spectralRolloffHz))
    );

    const speakingSeconds = Number(
      members.reduce((s, m) => s + m.voicedSec, 0).toFixed(1)
    );
    const speakingSharePercent = Math.max(
      1,
      Math.round((speakingSeconds / totalVoicedSec) * 100)
    );

    const bandLow = Math.round(
      members.reduce((s, m) => s + m.bandLow, 0) / members.length
    );
    const bandWarmth = Math.round(
      members.reduce((s, m) => s + m.bandWarmth, 0) / members.length
    );
    const bandFormant = Math.round(
      members.reduce((s, m) => s + m.bandFormant, 0) / members.length
    );
    const bandPresence = Math.max(
      0,
      100 - bandLow - bandWarmth - bandFormant
    );

    const vocalRegister = classifyVocalRegister(medPitch, centroid);
    const sampleTimestamps = members
      .slice(0, 3)
      .map((m) => formatSecondsMmSs(m.startSec));

    profiles.push({
      speakerId,
      label: `화자 ${i + 1} (${vocalRegister} · F0 ${medPitch}Hz)`,
      vocalRegister,
      medianPitchHz: medPitch,
      pitchMinHz: minPitch,
      pitchMaxHz: maxPitch,
      pitchStdHz: pitchStd,
      spectralCentroidHz: centroid,
      spectralRolloffHz: rolloff,
      bandEnergyRatios: {
        lowHz80to300: bandLow,
        warmthHz300to800: bandWarmth,
        formantHz800to2500: bandFormant,
        presenceHz2500to6000: bandPresence,
      },
      speakingSeconds,
      speakingSharePercent,
      segmentCount: members.length,
      firstTimestampSec: members[0].startSec,
      sampleTimestamps,
    });
  }

  // Merge adjacent timeline turns with the same speaker when pause <= 0.9s
  const timeline: AcousticTimelineTurn[] = [];
  windows.forEach((w, idx) => {
    const spkId = clusterToSpeakerId.get(assignments[idx]) || 'SPK-1';
    const prev = timeline[timeline.length - 1];
    if (prev && prev.speakerId === spkId && w.startSec - prev.endSec <= 0.9) {
      prev.endSec = w.endSec;
      prev.medianPitchHz = Math.round((prev.medianPitchHz + w.medianPitchHz) / 2);
      prev.spectralCentroidHz = Math.round(
        (prev.spectralCentroidHz + w.spectralCentroidHz) / 2
      );
    } else {
      timeline.push({
        speakerId: spkId,
        startSec: w.startSec,
        endSec: w.endSec,
        medianPitchHz: Math.round(w.medianPitchHz),
        spectralCentroidHz: Math.round(w.spectralCentroidHz),
        confidence: Number(w.meanPeriodicity.toFixed(2)),
      });
    }
  });

  // Build pitch histogram (75Hz .. 350Hz in 25Hz bins)
  const binSpecs: Array<{ min: number; max: number; label: string }> = [];
  for (let lo = 75; lo < 350; lo += 25) {
    binSpecs.push({ min: lo, max: lo + 25, label: `${lo}-${lo + 25}Hz` });
  }
  const pitchHistogram: FrequencyHistogramBin[] = binSpecs
    .map((spec) => {
      let voicedSec = 0;
      const speakerSec = new Map<string, number>();
      windows.forEach((w, idx) => {
        if (w.medianPitchHz >= spec.min && w.medianPitchHz < spec.max) {
          voicedSec += w.voicedSec;
          const spk = clusterToSpeakerId.get(assignments[idx]) || 'SPK-1';
          speakerSec.set(spk, (speakerSec.get(spk) || 0) + w.voicedSec);
        }
      });
      let dominantSpeakerId: string | undefined;
      let maxSpkSec = 0;
      for (const [spk, sec] of speakerSec.entries()) {
        if (sec > maxSpkSec) {
          maxSpkSec = sec;
          dominantSpeakerId = spk;
        }
      }
      return {
        hzRangeLabel: spec.label,
        centerHz: Math.round((spec.min + spec.max) / 2),
        voicedSeconds: Number(voicedSec.toFixed(1)),
        dominantSpeakerId,
      };
    })
    .filter((b) => b.voicedSeconds > 0);

  const allPitches = windows.map((w) => w.medianPitchHz);
  const overallPitchMinHz = Math.round(Math.min(...allPitches));
  const overallPitchMaxHz = Math.round(Math.max(...allPitches));
  const confidence: 'high' | 'medium' | 'low' =
    confidenceScore >= 0.72 && windows.length >= 3
      ? 'high'
      : confidenceScore >= 0.52
        ? 'medium'
        : 'low';

  return {
    sampleRate,
    totalDurationSeconds,
    voicedDurationSeconds: Number(totalVoicedSec.toFixed(1)),
    estimatedSpeakerCount: k,
    targetSpeakerCount: options.expectedSpeakerCount ?? null,
    confidence,
    confidenceScore: Number(confidenceScore.toFixed(2)),
    overallPitchMinHz,
    overallPitchMaxHz,
    methodSummary: `YIN 기본주파수(F0 ${overallPitchMinHz}~${overallPitchMaxHz}Hz) · 512pt FFT 스펙트럼 중심 · 10대역 로그멜 음색 클러스터링`,
    clusters: profiles,
    timeline,
    pitchHistogram,
  };
}

/**
 * Formats acoustic frequency findings into concise prompt priors for Gemini transcription & diarization.
 */
export function formatAcousticPromptContext(
  analysis?: VoiceAcousticAnalysis | null,
  segmentStartSec?: number,
  segmentEndSec?: number
): string {
  if (!analysis || analysis.estimatedSpeakerCount <= 0 || analysis.clusters.length === 0) {
    return '';
  }

  const lines: string[] = [
    `[실측 음성 주파수·스펙트럼 기반 화자 수 분석 결과 (반드시 반영)]`,
    `- 전체 오디오 주파수 클러스터링 결과 감지된 총 화자 수: **${analysis.estimatedSpeakerCount}명** (신뢰도 ${Math.round(
      analysis.confidenceScore * 100
    )}%, 유성음 ${analysis.voicedDurationSeconds}초, 전체 음역 ${analysis.overallPitchMinHz}~${analysis.overallPitchMaxHz}Hz)`,
    `- 아래 SPK-1 ~ SPK-${analysis.clusters.length} 화자 번호를 절대 병합하거나 임의로 줄이지 말고 음역 특징에 맞춰 정확히 매핑하세요:`,
  ];

  for (const c of analysis.clusters) {
    lines.push(
      `  * ${c.speakerId.replace('SPK-', '화자 ')}: ${c.vocalRegister}, 기본주파수(F0) 중앙 ${c.medianPitchHz}Hz (${c.pitchMinHz}~${c.pitchMaxHz}Hz), 스펙트럼 중심 ${c.spectralCentroidHz}Hz, 발화 비중 ${c.speakingSharePercent}% (주요 등장 ${c.sampleTimestamps.join(', ')})`
    );
  }

  if (
    typeof segmentStartSec === 'number' &&
    typeof segmentEndSec === 'number' &&
    segmentEndSec > segmentStartSec
  ) {
    const segTurns = analysis.timeline.filter(
      (t) => t.endSec >= segmentStartSec && t.startSec <= segmentEndSec
    );
    if (segTurns.length > 0) {
      lines.push(`- 이번 오디오 구간 내 실측 음성 전환 타임라인(참고 시각은 구간 내 상대 시각):`);
      for (const turn of segTurns.slice(0, 14)) {
        const relStart = Math.max(0, turn.startSec - segmentStartSec);
        const relEnd = Math.max(relStart, Math.min(segmentEndSec, turn.endSec) - segmentStartSec);
        lines.push(
          `  * [${formatSecondsMmSs(relStart)}~${formatSecondsMmSs(relEnd)}] ${turn.speakerId.replace(
            'SPK-',
            '화자 '
          )} (실측 F0 ${turn.medianPitchHz}Hz · 중심주파수 ${turn.spectralCentroidHz}Hz)`
        );
      }
    }
  }

  return lines.join('\n');
}

/**
 * Attaches acoustic frequency metadata (pitch Hz, spectral centroid, vocal register, share %)
 * onto SpeakerCluster objects produced by Gemini analysis.
 */
export function attachAcousticMetricsToSpeakers(
  speakers: SpeakerCluster[],
  analysis?: VoiceAcousticAnalysis | null
): SpeakerCluster[] {
  if (!analysis || analysis.clusters.length === 0) {
    return speakers;
  }

  const byId = new Map<string, AcousticSpeakerProfile>();
  for (const c of analysis.clusters) {
    byId.set(c.speakerId.toUpperCase(), c);
  }

  return speakers.map((spk, idx) => {
    const numMatch = /(\d+)/.exec(spk.speakerId || '') || /(\d+)/.exec(spk.detectedLabel || '');
    const spkKey = numMatch ? `SPK-${numMatch[1]}` : `SPK-${idx + 1}`;
    const matched = byId.get(spkKey) || analysis.clusters[idx];
    if (!matched) return spk;
    return {
      ...spk,
      medianPitchHz: matched.medianPitchHz,
      pitchRangeLabel: `${matched.pitchMinHz}~${matched.pitchMaxHz}Hz`,
      spectralCentroidHz: matched.spectralCentroidHz,
      vocalRegister: matched.vocalRegister,
      speakingSharePercent: matched.speakingSharePercent,
    };
  });
}
