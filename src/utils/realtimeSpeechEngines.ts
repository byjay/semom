import type { RealtimeVoiceEngineId } from '../types/meeting.ts';
import { analyzeRealtimeAudioFrame } from './voiceAcousticDiarizer.ts';

export interface RealtimeVoiceEngineReviewItem {
  id: RealtimeVoiceEngineId | 'vosk-wasm' | 'transformers-whisper';
  selectableEngineId?: RealtimeVoiceEngineId;
  name: string;
  license: string;
  architecture: string;
  mobileCompatibility: string;
  latencyProfile: string;
  koreanAccuracy: string;
  memoryFootprint: string;
  adoptionStatus: 'adopted' | 'evaluated';
  summary: string;
}

export const REALTIME_VOICE_ENGINE_REVIEWS: RealtimeVoiceEngineReviewItem[] = [
  {
    id: 'webspeech',
    selectableEngineId: 'webspeech',
    name: '1. W3C Web Speech API (브라우저 연속 STT)',
    license: 'W3C Open Web Standard',
    architecture: 'SpeechRecognition / webkitSpeechRecognition 스트림 + interimResults',
    mobileCompatibility: 'Chrome / Android / Safari iOS 14.5+ (HTTPS)',
    latencyProfile: '초저지연 (~120ms 실시간 글자 표시)',
    koreanAccuracy: '일상 한국어 우수 · 조선해양 영문 혼용 보통',
    memoryFootprint: '< 5 MB (다운로드 없음)',
    adoptionStatus: 'adopted',
    summary:
      '별도 모델 다운로드 없이 즉시 실시간 음성 타이핑을 제공합니다. 최종 녹음본은 서버 FFmpeg+Gemini 정밀 화자분리로 보완됩니다.',
  },
  {
    id: 'vad-chunk',
    selectableEngineId: 'vad-chunk',
    name: '2. Web Audio VAD + 롤링 청크 STT (Silero VAD 아키텍처)',
    license: 'MIT 패턴 (Web Audio Bandpass 300~3400Hz Gate)',
    architecture: 'AnalyserNode 음성 대역 에너지 탐지 → 무음 구간 자동 분할 → /api/ai/transcribe-chunk',
    mobileCompatibility: '전체 브라우저 호환 (Web Speech 미지원 환경 포함)',
    latencyProfile: '문장 종결 후 1~2.5초 단위 정밀 텍스트 출력',
    koreanAccuracy: '최상 (조선·설계 전문용어 및 주소록 컨텍스트 반영)',
    memoryFootprint: '< 10 MB (ONNX 대용량 모델 로딩 불필요)',
    adoptionStatus: 'adopted',
    summary:
      '@ricky0123/vad-web(Silero VAD)의 발화 경계 탐지 패턴을 경량 Web Audio 300~3400Hz 대역 필터로 구현하여 침묵 구간마다 자동으로 서버 청크 전사를 스트리밍합니다.',
  },
  {
    id: 'dual-hybrid',
    selectableEngineId: 'dual-hybrid',
    name: '3. 듀얼 하이브리드 (Web Speech 즉시 타이핑 + VAD 청크 전문용어 교정)',
    license: 'W3C Standard + MIT VAD Hybrid',
    architecture: '전면 Web Speech 실시간 자막 + 후면 VAD 6초 롤링 청크 서버 보정 병렬 구동',
    mobileCompatibility: '모바일 Chrome/Safari 및 데스크톱 최적 (미지원 시 VAD 자동 폴백)',
    latencyProfile: '즉시 초안(~120ms) + 6초마다 고품질 문단 교정',
    koreanAccuracy: '최상 (즉각성 + Sedms/WWDMS/인명·이메일 정밀도 동시 확보)',
    memoryFootprint: '< 12 MB',
    adoptionStatus: 'adopted',
    summary:
      '말하는 즉시 화면에 글자가 찍히면서도 백그라운드 VAD 청크가 전문 용어·고유명사를 서버에서 교정해 가장 높은 실무 완성도를 제공합니다.',
  },
  {
    id: 'vosk-wasm',
    name: '4. Vosk-Browser (alphacephei/vosk-browser Kaldi WASM)',
    license: 'Apache-2.0 (오픈소스 비교 검토)',
    architecture: '브라우저 IndexedDB 캐싱 + Kaldi WebAssembly 오프라인 디코딩',
    mobileCompatibility: '데스크톱 양호 · 모바일 LTE 대용량 모델 다운로드 부담',
    latencyProfile: '초기 로딩 5~20초 후 실시간(~200ms)',
    koreanAccuracy: '중상 (vosk-model-small-ko 약 50MB 기준)',
    memoryFootprint: '80 ~ 180 MB WASM Heap',
    adoptionStatus: 'evaluated',
    summary:
      '완전 오프라인에 강점이 있으나 모바일 초기 진입 시 50MB+ 모델 다운로드가 필요해 즉각 실행용 기본 엔진 대신 검토 결과로 반영했습니다.',
  },
  {
    id: 'transformers-whisper',
    name: '5. Transformers.js Whisper WASM/WebGPU (@huggingface/transformers)',
    license: 'Apache-2.0 (오픈소스 비교 검토)',
    architecture: 'ONNX Runtime Web + Whisper-tiny/base 로컬 추론',
    mobileCompatibility: '일부 iOS WebView 메모리 제한 위험',
    latencyProfile: '모델 다운로드 후 2~4초 청크 추론',
    koreanAccuracy: '상 (base 모델 이상 시 우수, 다국어 혼용 강점)',
    memoryFootprint: '150 ~ 350 MB',
    adoptionStatus: 'evaluated',
    summary:
      '높은 다국어 품질에도 불구하고 스마트폰 iframe 환경에서 메모리 OOM 위험이 있어, 동일 청크 파이프라인을 서버 FFmpeg + Gemini 정밀 전사로 오프로드했습니다.',
  },
];

export const SELECTABLE_REALTIME_ENGINES = REALTIME_VOICE_ENGINE_REVIEWS.filter(
  (item): item is RealtimeVoiceEngineReviewItem & { selectableEngineId: RealtimeVoiceEngineId } =>
    Boolean(item.selectableEngineId)
);

export interface LiveAcousticSample {
  pitchHz: number | null;
  spectralCentroidHz: number;
  vocalRegister: string;
  estimatedLiveVoices: number;
}

export interface WebAudioVadMonitorOptions {
  stream: MediaStream;
  speechThreshold?: number; // 0..100 normalized RMS scale (default 9)
  silenceMsToFlush?: number; // default 750ms
  maxUtteranceMs?: number; // default 6500ms
  onEnergyLevel?: (level0to100: number, isSpeaking: boolean) => void;
  onAcousticSample?: (sample: LiveAcousticSample) => void;
  onSpeechSegmentFlush?: () => void;
}

export interface WebAudioVadController {
  stop: () => void;
}

/**
 * Lightweight voice-band (300Hz–3400Hz) Web Audio VAD + live pitch (F0 Hz) controller.
 * Detects speech onset, silence pauses, and live vocal frequency shifts without WASM downloads.
 */
export function createWebAudioVadMonitor(
  options: WebAudioVadMonitorOptions
): WebAudioVadController {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return { stop: () => undefined };
  }

  let closed = false;
  let intervalId: number | null = null;
  let ctx: AudioContext | null = null;

  try {
    ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(options.stream);
    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = 1200;
    bandpass.Q.value = 0.7;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.25;

    const rawAnalyser = ctx.createAnalyser();
    rawAnalyser.fftSize = 1024;
    rawAnalyser.smoothingTimeConstant = 0.15;

    source.connect(bandpass);
    bandpass.connect(analyser);
    source.connect(rawAnalyser);

    const data = new Uint8Array(analyser.fftSize);
    const floatTime = new Float32Array(rawAnalyser.fftSize);
    const baseThreshold = options.speechThreshold ?? 9;
    const silenceMsToFlush = options.silenceMsToFlush ?? 750;
    const maxUtteranceMs = options.maxUtteranceMs ?? 6500;

    let ambientFloor = Math.max(1, baseThreshold - 5);
    let speakingActive = false;
    let lastSpeechAt = 0;
    let segmentStartAt = 0;
    const liveVoiceCenters: Array<{ logPitch: number; hits: number }> = [];

    intervalId = window.setInterval(() => {
      if (closed) return;
      analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i += 1) {
        const centered = (data[i] - 128) / 128;
        sumSq += centered * centered;
      }
      const rms = Math.sqrt(sumSq / data.length);
      const level = Math.min(100, Math.round(rms * 380));
      const now = Date.now();
      const dynamicThreshold = Math.min(
        42,
        Math.max(baseThreshold, Math.round(ambientFloor + 4.5))
      );
      const aboveThreshold = level >= dynamicThreshold;

      if (!aboveThreshold && !speakingActive) {
        ambientFloor = ambientFloor * 0.9 + level * 0.1;
      }

      if (aboveThreshold) {
        if (!speakingActive) {
          speakingActive = true;
          segmentStartAt = now;
        }
        lastSpeechAt = now;
      }

      options.onEnergyLevel?.(level, speakingActive);

      if (options.onAcousticSample && speakingActive) {
        rawAnalyser.getFloatTimeDomainData(floatTime);
        const acoustic = analyzeRealtimeAudioFrame(
          floatTime,
          ctx?.sampleRate || 16000
        );
        if (acoustic.pitchHz && acoustic.periodicity >= 0.54) {
          const lp = Math.log2(acoustic.pitchHz);
          let matched = false;
          for (const vc of liveVoiceCenters) {
            if (Math.abs(lp - vc.logPitch) * 12 <= 2.6) {
              vc.logPitch = (vc.logPitch * vc.hits + lp) / (vc.hits + 1);
              vc.hits += 1;
              matched = true;
              break;
            }
          }
          if (!matched && liveVoiceCenters.length < 8) {
            liveVoiceCenters.push({ logPitch: lp, hits: 1 });
          }
        }
        const confirmedVoices = liveVoiceCenters.filter((v) => v.hits >= 2).length;
        options.onAcousticSample({
          pitchHz: acoustic.pitchHz,
          spectralCentroidHz: acoustic.spectralCentroidHz,
          vocalRegister: acoustic.vocalRegister,
          estimatedLiveVoices: Math.max(
            confirmedVoices,
            liveVoiceCenters.length > 0 ? 1 : 0
          ),
        });
      }

      if (speakingActive) {
        const silentElapsed = now - lastSpeechAt;
        const segmentElapsed = now - segmentStartAt;
        if (silentElapsed >= silenceMsToFlush || segmentElapsed >= maxUtteranceMs) {
          speakingActive = false;
          segmentStartAt = now;
          options.onSpeechSegmentFlush?.();
        }
      }
    }, 110);
  } catch {
    return { stop: () => undefined };
  }

  return {
    stop: () => {
      closed = true;
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
      if (ctx) {
        void ctx.close().catch(() => undefined);
        ctx = null;
      }
    },
  };
}
