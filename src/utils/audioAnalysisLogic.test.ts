import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAcousticFallbackTranscriptFromAnalysis,
  buildLocalFallbackAnalysisFromTranscript,
  chooseSupportedRecorderMimeType,
  deduplicateSegmentBoundaryLines,
  detectLanguageFromTextSample,
  encodeWav16kMonoFromSamples,
  estimateBase64ByteLength,
  fetchApiJsonWithRetry,
  formatDetectedLanguageLabel,
  isSupportedAudioMime,
  normalizeAudioMimeType,
  normalizeDetectedLanguageCode,
  parseSpeakerDiarizedTranscript,
  reconcileFullTranscriptTurns,
  resolveStreamingAnalysisLanguage,
  safeParseJsonResponse,
  shiftTranscriptTimestamps,
  splitAudioSamplesIntoChunks,
  validateAudioPayloadSize,
  verifyTranscriptQuality,
} from './audioAnalysisLogic';

test('normalizeAudioMimeType maps non-standard browser and file extension MIME types cleanly', () => {
  assert.equal(normalizeAudioMimeType('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/x-wav'), 'audio/wav');
  assert.equal(normalizeAudioMimeType('audio/mpeg'), 'audio/mp3');
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('', 'meeting_recording.m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('', 'voice_note.WAV'), 'audio/wav');
  assert.equal(normalizeAudioMimeType('', 'call_record.ogg'), 'audio/ogg');
  assert.equal(isSupportedAudioMime('audio/x-m4a'), true);
  assert.equal(isSupportedAudioMime('audio/flac'), true);
});

test('validateAudioPayloadSize rejects empty/tiny buffers and oversized uploads', () => {
  const tiny = validateAudioPayloadSize('AAAA');
  assert.equal(tiny.valid, false);

  const validBytes = Buffer.alloc(1024, 7).toString('base64');
  const ok = validateAudioPayloadSize(validBytes);
  assert.equal(ok.valid, true);
  assert.equal(ok.byteLength, 1024);
  assert.equal(estimateBase64ByteLength(validBytes), 1024);

  const tooBig = validateAudioPayloadSize(validBytes, 512);
  assert.equal(tooBig.valid, false);
});

test('chooseSupportedRecorderMimeType selects first supported codec cleanly', () => {
  const webmChoice = chooseSupportedRecorderMimeType(
    (mime) => mime === 'audio/webm;codecs=opus'
  );
  assert.equal(webmChoice.recorderMime, 'audio/webm;codecs=opus');
  assert.equal(webmChoice.uploadMime, 'audio/webm');

  const safariChoice = chooseSupportedRecorderMimeType(
    (mime) => mime === 'audio/mp4'
  );
  assert.equal(safariChoice.recorderMime, 'audio/mp4');
  assert.equal(safariChoice.uploadMime, 'audio/mp4');
});

test('parseSpeakerDiarizedTranscript separates timestamps and speakers without dropping lines', () => {
  const sample = `[00:05] 화자 1 (차분한 톤): Sedms 도면 인터페이스 기준부터 먼저 확정하겠습니다.
[00:18] 화자 2 (명료한 어조): 네, 저희 측 API 스펙과 인증 방식은 내일까지 공유드리겠습니다.
추가로 배치 동기화 주기도 15분 단위로 검토했습니다.
[00:36] 화자 1 (차분한 톤): 좋습니다. 완료 기한은 이번 주 금요일로 정리하겠습니다.`;

  const turns = parseSpeakerDiarizedTranscript(sample);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].speakerId, 'SPK-1');
  assert.equal(turns[0].timestamp, '00:05');
  assert.equal(turns[1].speakerId, 'SPK-2');
  assert.match(turns[1].text, /15분 단위로 검토했습니다/);
  assert.equal(turns[2].speakerId, 'SPK-1');
});

test('reconcileFullTranscriptTurns preserves all raw turns when AI tries to compress them', () => {
  const raw = `[00:02] 화자 1: 첫 번째 안건인 Sedms 설계 표준 검토를 시작하겠습니다.
[00:15] 화자 2: 알겠습니다. 도면 레이어 규칙과 파일명 규칙을 설명드리겠습니다.
[00:29] 화자 1: 네, 특히 리비전 번호 체계가 그룹웨어와 일치해야 합니다.
[00:44] 화자 2: 확인했습니다. 오늘 오후 5시까지 수정안을 보내드리겠습니다.`;

  const reconciled = reconcileFullTranscriptTurns({
    rawTranscribedText: raw,
    aiTurns: [
      {
        speakerId: 'SPK-1',
        speakerName: '홍길동',
        company: '발주사',
        timestamp: '00:02',
        text: '요약된 한 줄',
      },
    ],
    aiSpeakers: [
      {
        speakerId: 'SPK-1',
        detectedLabel: '화자 1 (중저음 · 진행자)',
        assignedName: '홍길동',
        assignedTitle: '팀장',
        assignedCompany: '가나다엔지니어링',
        email: 'hong@example.com',
        utteranceCount: 1,
      },
      {
        speakerId: 'SPK-2',
        detectedLabel: '화자 2 (명료한 어조)',
        assignedName: '김철수',
        assignedTitle: '과장',
        assignedCompany: '협력테크',
        email: 'kim@example.com',
        utteranceCount: 1,
      },
    ],
    knownDirectory: [],
  });

  assert.equal(reconciled.transcript.length, 4);
  assert.equal(reconciled.transcript[0].speakerName, '홍길동');
  assert.equal(reconciled.transcript[1].company, '협력테크');
  assert.equal(reconciled.speakers[0].utteranceCount, 2);
  assert.equal(reconciled.speakers[1].utteranceCount, 2);
});

test('safeParseJsonResponse handles HTML 413 and HTML 200 proxy responses cleanly', async () => {
  const html413 = new Response('<html><body>Payload Too Large</body></html>', {
    status: 413,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(
    () => safeParseJsonResponse(html413),
    /최대|크기가 너무 큽니다/
  );

  const html200 = new Response('<!doctype html><html><body>Proxy</body></html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(
    () => safeParseJsonResponse(html200),
    /HTML.*응답|새로고침/
  );

  const validJson = new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const parsed = await safeParseJsonResponse<{ ok: boolean }>(validJson);
  assert.equal(parsed.ok, true);
});

test('encodeWav16kMonoFromSamples, splitAudioSamplesIntoChunks, and shiftTranscriptTimestamps work accurately', () => {
  // 25 seconds at 32kHz -> split into 10s chunks = 3 chunks (0s, 10s, 20s)
  const sampleRate = 32000;
  const totalSamples = sampleRate * 25;
  const samples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i += 1) {
    samples[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
  }

  const singleWav = encodeWav16kMonoFromSamples(samples.subarray(0, sampleRate), sampleRate, 16000);
  const view = new DataView(singleWav);
  assert.equal(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)), 'RIFF');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(singleWav.byteLength, 44 + 16000 * 2);

  const chunks = splitAudioSamplesIntoChunks(samples, sampleRate, 10, 16000);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].offsetSeconds, 0);
  assert.equal(chunks[1].offsetSeconds, 10);
  assert.equal(chunks[2].offsetSeconds, 20);

  const shifted = shiftTranscriptTimestamps(
    '[00:05] 화자 1: 안녕하세요\n**[01:02]** 화자1: 확인했습니다',
    60
  );
  assert.match(shifted, /\[01:05\] 화자 1: 안녕하세요/);
  assert.match(shifted, /\*\*\[02:02\]\*\* 화자1: 확인했습니다/);
});

test('speaker space normalization and deduplicateSegmentBoundaryLines prevent duplicate speakers and echoed lines', () => {
  const turns = parseSpeakerDiarizedTranscript(
    '[00:05] 화자1 (저음): 회의 시작합니다.\n[01:05] 화자 1 (차분함): 다음 안건으로 넘어갑니다.'
  );
  assert.equal(turns.length, 2);
  assert.equal(turns[0].speakerId, 'SPK-1');
  assert.equal(turns[1].speakerId, 'SPK-1');

  const prev = '[00:50] 화자 1: 이번 주 금요일까지 도면 송부하겠습니다.';
  const next =
    '[01:00] 화자 1: 이번 주 금요일까지 도면 송부하겠습니다.\n[01:06] 화자 2: 네, 확인 후 회신드리겠습니다.';
  const deduped = deduplicateSegmentBoundaryLines(prev, next);
  assert.equal(deduped, '[01:06] 화자 2: 네, 확인 후 회신드리겠습니다.');
});

test('universal media container MIME normalization supports wma, amr, 3gp, mkv, mov, caf', () => {
  assert.equal(normalizeAudioMimeType('', 'memo.wma'), 'audio/mp3');
  assert.equal(normalizeAudioMimeType('', 'voice.amr'), 'audio/mp3');
  assert.equal(normalizeAudioMimeType('', 'phone_rec.3gp'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('', 'screen_rec.mkv'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('', 'iphone_clip.mov'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('video/mp4', 'meeting.mp4'), 'audio/mp4');
  assert.equal(isSupportedAudioMime('video/quicktime'), true);
});

test('verifyTranscriptQuality classifies empty, clean pass, and hallucination loop warning accurately', () => {
  const emptyRes = verifyTranscriptQuality('   ');
  assert.equal(emptyRes.status, 'empty');

  const passRes = verifyTranscriptQuality(
    '[00:05] 화자 1: 오늘 Sedms 도면 일정 확인하겠습니다.\n[00:14] 화자 2: 네, 금요일 오후 3시까지 송부하겠습니다.'
  );
  assert.equal(passRes.status, 'pass');
  assert.equal(passRes.timestampedLineCount, 2);
  assert.equal(passRes.hasRepetitionLoop, false);

  const loopRes = verifyTranscriptQuality(
    '[00:01] 화자 1: 감사합니다.\n[00:02] 화자 1: 감사합니다.\n[00:03] 화자 1: 감사합니다.\n[00:04] 화자 1: 감사합니다.'
  );
  assert.equal(loopRes.status, 'warning');
  assert.equal(loopRes.hasRepetitionLoop, true);
});

test('parseSpeakerDiarizedTranscript preserves explicit speaker numbers even when 화자 2 appears first', () => {
  const raw = `[00:02] 화자 2 (여성 중고음): 제가 먼저 안건 공유드리겠습니다.
[00:10] 화자 1 (남성 저음): 네, 확인 후 답변하겠습니다.
[00:18] 화자 2 (여성 중고음): 일정은 금요일로 잡겠습니다.`;
  const turns = parseSpeakerDiarizedTranscript(raw);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].speakerId, 'SPK-2');
  assert.equal(turns[1].speakerId, 'SPK-1');
  assert.equal(turns[2].speakerId, 'SPK-2');
});

test('fetchApiJsonWithRetry retries on HTML-200 proxy interstitials and recovers with valid JSON', async () => {
  let calls = 0;
  const mockFetch: typeof fetch = async () => {
    calls += 1;
    if (calls < 3) {
      return new Response('<!doctype html><html><body>Interstitial</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    return new Response(JSON.stringify({ ok: true, transcriptText: '정상 응답' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const result = await fetchApiJsonWithRetry<{ ok: boolean; transcriptText: string }>(
    '/api/ai/audio-session/transcribe-segment',
    { method: 'POST', body: '{}' },
    { maxAttempts: 3, backoffMs: 10, fetchImpl: mockFetch }
  );

  assert.equal(calls, 3);
  assert.equal(result.retryCount, 2);
  assert.equal(result.data.ok, true);
  assert.equal(result.data.transcriptText, '정상 응답');
});

test('buildLocalFallbackAnalysisFromTranscript structures real speech text without fabricating dialogue', () => {
  const fallback = buildLocalFallbackAnalysisFromTranscript({
    transcriptText: `[00:03] 화자 1: Sedms 인터페이스 도면을 금요일까지 송부하겠습니다.
[00:12] 화자 2: 긴급 납기 리스크 검토 후 최종 승인 확정하겠습니다.`,
    topicHint: 'Sedms 인터페이스 점검',
    author: '홍길동',
  }) as {
    topic: string;
    transcript: Array<{ speakerId: string; text: string }>;
    actionItems: Array<{ priority: string; task: string }>;
    discussions: Array<{ status: string; isCritical: boolean }>;
    keyTakeaways: string[];
  };

  assert.equal(fallback.topic, 'Sedms 인터페이스 점검');
  assert.equal(fallback.transcript.length, 2);
  assert.equal(fallback.transcript[0].speakerId, 'SPK-1');
  assert.equal(fallback.transcript[1].speakerId, 'SPK-2');
  assert.ok(fallback.actionItems.length >= 2);
  assert.equal(fallback.actionItems[1].priority, '긴급');
  assert.equal(fallback.discussions[1].status, 'CLOSE');
  assert.equal(fallback.discussions[1].isCritical, true);
  assert.equal(fallback.keyTakeaways.length, 2);
});

test('normalizeDetectedLanguageCode normalizes Whisper names, BCP-47 tags, and ISO codes', () => {
  assert.equal(normalizeDetectedLanguageCode('Korean'), 'ko');
  assert.equal(normalizeDetectedLanguageCode('ko-KR'), 'ko');
  assert.equal(normalizeDetectedLanguageCode('english'), 'en');
  assert.equal(normalizeDetectedLanguageCode('en-US'), 'en');
  assert.equal(normalizeDetectedLanguageCode('Japanese'), 'ja');
  assert.equal(normalizeDetectedLanguageCode('auto'), 'auto');
  assert.equal(normalizeDetectedLanguageCode(''), 'auto');
  assert.equal(normalizeDetectedLanguageCode(null), 'auto');
});

test('detectLanguageFromTextSample strips Korean speaker labels before classifying speech language', () => {
  assert.equal(
    detectLanguageFromTextSample('[00:05] 화자 1 (중저음): Let us review the Sedms drawing schedule by Friday.'),
    'en'
  );
  assert.equal(
    detectLanguageFromTextSample('[00:05] 화자 1 (중저음): 오늘 Sedms 공정 회의 일정을 확정하겠습니다.'),
    'ko'
  );
  assert.equal(
    detectLanguageFromTextSample('[00:05] Speaker 2: 本日の設計会議を始めましょう。'),
    'ja'
  );
  assert.equal(detectLanguageFromTextSample('   '), 'auto');
});

test('resolveStreamingAnalysisLanguage prioritizes manual selection, then audio probe, then transcript hint', () => {
  const manual = resolveStreamingAnalysisLanguage({
    requestedLanguage: 'ko',
    probeLanguage: 'english',
    probeSource: 'audio-probe',
  });
  assert.equal(manual.effectiveLanguage, 'ko');
  assert.equal(manual.detection.source, 'manual');

  const probedEnglish = resolveStreamingAnalysisLanguage({
    requestedLanguage: 'auto',
    probeLanguage: 'english',
    probeRawLanguage: 'English',
    probeSource: 'audio-probe',
    probeSeconds: 10,
    sampleText: 'Good morning everyone, thanks for joining the engineering sync.',
  });
  assert.equal(probedEnglish.effectiveLanguage, 'en');
  assert.equal(probedEnglish.detection.code, 'en');
  assert.equal(probedEnglish.detection.source, 'audio-probe');
  assert.equal(probedEnglish.detection.probeSeconds, 10);

  const hintFallback = resolveStreamingAnalysisLanguage({
    requestedLanguage: undefined,
    probeLanguage: 'auto',
    liveTranscriptHint: '오늘 도면 승인 일정과 발주서 확인하겠습니다.',
  });
  assert.equal(hintFallback.effectiveLanguage, 'ko');
  assert.equal(hintFallback.detection.source, 'transcript-hint');

  const unresolved = resolveStreamingAnalysisLanguage({
    requestedLanguage: 'auto',
    probeLanguage: 'auto',
  });
  assert.equal(unresolved.effectiveLanguage, 'auto');
  assert.equal(unresolved.detection.source, 'fallback');

  assert.equal(formatDetectedLanguageLabel('en', 'English'), 'English (en)');
  assert.equal(formatDetectedLanguageLabel('ko'), '한국어 (ko)');

  const enLocal = buildLocalFallbackAnalysisFromTranscript({
    transcriptText: '[00:02] Speaker 1: Please send the updated schedule by tomorrow.',
    language: 'en',
  }) as { detectedLanguage?: string; executiveSummary: string };
  assert.equal(enLocal.detectedLanguage, 'en');
  assert.match(enLocal.executiveSummary, /verbatim utterances captured/);
});

test('buildAcousticFallbackTranscriptFromAnalysis preserves live captions or builds real F0 speaker timeline turns', () => {
  const withHint = buildAcousticFallbackTranscriptFromAnalysis({
    liveTranscriptHint: '오늘 설계 회의 시작하겠습니다.',
    fileName: 'meeting.wav',
  });
  assert.equal(withHint, '오늘 설계 회의 시작하겠습니다.');

  const fromAcoustic = buildAcousticFallbackTranscriptFromAnalysis({
    fileName: 'meeting.wav',
    acousticAnalysis: {
      sampleRate: 16000,
      totalDurationSeconds: 18,
      voicedDurationSeconds: 14,
      estimatedSpeakerCount: 2,
      confidence: 'high',
      confidenceScore: 0.9,
      overallPitchMinHz: 110,
      overallPitchMaxHz: 225,
      methodSummary: 'YIN F0',
      clusters: [
        {
          speakerId: 'SPK-1',
          label: '화자 1',
          vocalRegister: '남성 중저음역',
          medianPitchHz: 122,
          pitchMinHz: 108,
          pitchMaxHz: 138,
          pitchStdHz: 8,
          spectralCentroidHz: 1180,
          spectralRolloffHz: 2900,
          bandEnergyRatios: { lowHz80to300: 35, warmthHz300to800: 35, formantHz800to2500: 20, presenceHz2500to6000: 10 },
          speakingSeconds: 8,
          speakingSharePercent: 57,
          segmentCount: 1,
          firstTimestampSec: 1,
          sampleTimestamps: ['00:01'],
        },
        {
          speakerId: 'SPK-2',
          label: '화자 2',
          vocalRegister: '여성 중음역',
          medianPitchHz: 210,
          pitchMinHz: 192,
          pitchMaxHz: 230,
          pitchStdHz: 10,
          spectralCentroidHz: 1720,
          spectralRolloffHz: 3800,
          bandEnergyRatios: { lowHz80to300: 15, warmthHz300to800: 30, formantHz800to2500: 38, presenceHz2500to6000: 17 },
          speakingSeconds: 6,
          speakingSharePercent: 43,
          segmentCount: 1,
          firstTimestampSec: 9,
          sampleTimestamps: ['00:09'],
        },
      ],
      timeline: [
        { speakerId: 'SPK-1', startSec: 1, endSec: 8, medianPitchHz: 122, spectralCentroidHz: 1180, confidence: 0.9 },
        { speakerId: 'SPK-2', startSec: 9, endSec: 15, medianPitchHz: 210, spectralCentroidHz: 1720, confidence: 0.9 },
      ],
      pitchHistogram: [],
    },
  });

  const parsed = parseSpeakerDiarizedTranscript(fromAcoustic);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].speakerId, 'SPK-1');
  assert.equal(parsed[1].speakerId, 'SPK-2');
  assert.match(fromAcoustic, /122Hz/);
  assert.match(fromAcoustic, /210Hz/);

  const structured = buildLocalFallbackAnalysisFromTranscript({
    transcriptText: fromAcoustic,
    acousticAnalysis: {
      sampleRate: 16000,
      totalDurationSeconds: 18,
      voicedDurationSeconds: 14,
      estimatedSpeakerCount: 2,
      confidence: 'high',
      confidenceScore: 0.9,
      overallPitchMinHz: 110,
      overallPitchMaxHz: 225,
      methodSummary: 'YIN F0',
      clusters: [],
      timeline: [],
      pitchHistogram: [],
    },
  }) as { topic: string; discussions: Array<{ text: string }> };

  assert.match(structured.topic, /성문 화자분리 회의 \(2명 감지\)/);
  assert.equal(structured.discussions.length, 2);
  assert.match(structured.discussions[0].text, /^구간 1 · /);
  assert.doesNotMatch(structured.discussions[0].text, /클라우드 ASR 키 등록 시/);
});


