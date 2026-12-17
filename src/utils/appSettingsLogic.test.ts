import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_SETTINGS_STORAGE_KEY,
  DEFAULT_APP_SETTINGS,
  applySpeedModePreset,
  loadAppSettings,
  normalizeAppSettings,
  resetAppSettings,
  saveAppSettings,
  type StorageLike,
} from './appSettingsLogic.ts';

function createMemoryStorage(): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

test('applySpeedModePreset switches coherently between fast, balanced, and precision', () => {
  const fast = applySpeedModePreset(DEFAULT_APP_SETTINGS, 'fast');
  assert.equal(fast.speedMode, 'fast');
  assert.equal(fast.parallelConcurrency, 4);
  assert.equal(fast.enableDualAsr, false);
  assert.equal(fast.enableTripleAnalysis, false);
  assert.equal(fast.audioChunkSeconds, 90);
  assert.equal(fast.autoDetectLanguage, false);

  const precision = applySpeedModePreset(fast, 'precision');
  assert.equal(precision.speedMode, 'precision');
  assert.equal(precision.parallelConcurrency, 2);
  assert.equal(precision.enableDualAsr, true);
  assert.equal(precision.enableTripleAnalysis, true);
  assert.equal(precision.audioChunkSeconds, 45);
  assert.equal(precision.autoDetectLanguage, true);
});

test('normalizeAppSettings clamps invalid concurrency, chunk length, and speaker count safely', () => {
  const normalized = normalizeAppSettings({
    parallelConcurrency: 99,
    audioChunkSeconds: 88 as unknown as 90,
    defaultExpectedSpeakerCount: 0,
    defaultOrganizationName: '   ',
  });
  assert.equal(normalized.parallelConcurrency, 5);
  assert.equal(normalized.audioChunkSeconds, 90);
  assert.equal(normalized.defaultExpectedSpeakerCount, null);
  assert.equal(normalized.defaultOrganizationName, 'SEASTAR');
});

test('saveAppSettings, loadAppSettings, and resetAppSettings roundtrip cleanly', () => {
  const mem = createMemoryStorage();
  const customized = normalizeAppSettings({
    ...DEFAULT_APP_SETTINGS,
    speedMode: 'fast',
    parallelConcurrency: 5,
    autoOpenMomAfterAnalysis: true,
    showMomAgendaToc: false,
    defaultAuthor: '김수석',
  });

  saveAppSettings(customized, mem);
  assert.ok(mem.data[APP_SETTINGS_STORAGE_KEY]);

  const reloaded = loadAppSettings(mem);
  assert.equal(reloaded.speedMode, 'fast');
  assert.equal(reloaded.parallelConcurrency, 5);
  assert.equal(reloaded.autoOpenMomAfterAnalysis, true);
  assert.equal(reloaded.showMomAgendaToc, false);
  assert.equal(reloaded.defaultAuthor, '김수석');

  const reset = resetAppSettings(mem);
  assert.equal(reset.speedMode, 'balanced');
  assert.equal(reset.showMomAgendaToc, true);
  assert.equal(loadAppSettings(mem).autoOpenMomAfterAnalysis, false);
});
