import { AppState } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as Speech from 'expo-speech';
import { speechRequest, type SpeechEngine } from '@/src/data/speechConfig';
import { hasNativeDevice, offlineVoiceIds, requestAudioBase64 } from '@/src/platform';
import { getAppState } from '@/src/store';
import { resolveSpeechKey } from '@/src/translation';
import { toast } from '@/src/ui';

const noVoice = '没有可用的离线英语语音，请在系统设置中安装英语语音包，或在「语音设置」切换在线语音。';

let ticket = 0;
let speakingTts = false;
let activePlayer: AudioPlayer | null = null;
let audioModeReady = false;

function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length * 3) / 4 - padding);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = table.indexOf(clean[i]);
    const b = table.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : table.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : table.indexOf(clean[i + 3]);
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    out[pos++] = (triple >> 16) & 255;
    if (pos < out.length) out[pos++] = (triple >> 8) & 255;
    if (pos < out.length) out[pos++] = triple & 255;
  }
  return out;
}

function ttsCacheDir() {
  const dir = new Directory(Paths.cache, 'leafpick-tts');
  if (!dir.exists) dir.create({ idempotent: true });
  return dir;
}

export function speechCacheStats() {
  try {
    const dir = new Directory(Paths.cache, 'leafpick-tts');
    if (!dir.exists) return { count: 0, bytes: 0 };
    let count = 0;
    let bytes = 0;
    for (const entry of dir.list()) {
      if (entry instanceof File) {
        count += 1;
        bytes += entry.size ?? 0;
      }
    }
    return { count, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export function clearSpeechCache() {
  stopSpeaking();
  try {
    const dir = new Directory(Paths.cache, 'leafpick-tts');
    if (dir.exists) dir.delete();
  } catch {
    // Ignore already removed cache directories.
  }
}

async function interrupt() {
  if (activePlayer) {
    const player = activePlayer;
    activePlayer = null;
    try {
      player.pause();
      player.release();
    } catch {
      // Ignore already released players.
    }
  }
  if (speakingTts) {
    speakingTts = false;
    await Speech.stop().catch(() => {});
  }
}

export function stopSpeaking() {
  ticket++;
  void interrupt();
}

async function speakOffline(text: string, request: number) {
  let usable = (await Speech.getAvailableVoicesAsync()).filter((v) => /^en([-_]|$)/i.test(v.language));
  if (hasNativeDevice()) {
    const ids = new Set(await offlineVoiceIds());
    if (!ids.size) throw new Error(noVoice);
    if (request !== ticket) return;
    usable = usable.filter((v) => ids.has(v.identifier));
  }
  const voice = usable.find((v) => /^en[-_]US/i.test(v.language)) ?? usable[0];
  if (request !== ticket || AppState.currentState !== 'active') return;
  if (!voice) throw new Error(noVoice);
  if (text.length > Speech.maxSpeechInputLength) {
    throw new Error('朗读内容太长，无法发音。');
  }
  const done = () => {
    if (request === ticket) speakingTts = false;
  };
  speakingTts = true;
  Speech.speak(text, {
    language: voice.language,
    voice: voice.identifier,
    rate: 0.92,
    onDone: done,
    onStopped: done,
    onError: () => {
      done();
      if (request === ticket) toast(noVoice);
    },
  });
}

async function playFile(uri: string, request: number) {
  if (!audioModeReady) {
    await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false }).catch(() => {});
    audioModeReady = true;
  }
  if (request !== ticket || AppState.currentState !== 'active') return;
  const player = createAudioPlayer(uri);
  activePlayer = player;
  player.play();
}

export type SpeechTestConfig = {
  engine: SpeechEngine;
  baseUrl: string;
  voice: string;
  model: string;
  useTranslationKey: boolean;
  inputKey?: string;
};

async function runSpeech(config: SpeechTestConfig, text: string, request: number, useCache: boolean) {
  await interrupt();
  if (request !== ticket) return;
  if (config.engine === 'offline') {
    await speakOffline(text, request);
    return;
  }
  const req = speechRequest(
    {
      engine: config.engine,
      baseUrl: config.baseUrl,
      voice: config.voice,
      model: config.model,
    },
    text,
  );
  const hash = (
    await digestStringAsync(
      CryptoDigestAlgorithm.SHA256,
      JSON.stringify([config.engine, req.url, req.voice, config.model, text.trim().toLowerCase()]),
    )
  ).slice(0, 32);
  const file = new File(ttsCacheDir(), `${hash}.${req.ext}`);
  if (useCache && file.exists && (file.size ?? 0) > 0) {
    await playFile(file.uri, request);
    return;
  }
  const key = await resolveSpeechKey(req.baseUrl, config.useTranslationKey, config.inputKey);
  if (request !== ticket) return;
  const base64 = await requestAudioBase64(req.url, key, req.body);
  if (request !== ticket) return;
  await file.write(base64ToBytes(base64));
  await playFile(file.uri, request);
}

export async function speakWord(word: string) {
  const request = ++ticket;
  const { settings } = getAppState();
  try {
    await runSpeech(
      {
        engine: settings.speechEngine,
        baseUrl: settings.speechBaseUrl,
        voice: settings.speechVoice,
        model: settings.speechModel,
        useTranslationKey: settings.speechUseTranslationKey,
      },
      word,
      request,
      true,
    );
  } catch (error) {
    if (request === ticket) {
      speakingTts = false;
      toast(error instanceof Error && error.message ? error.message : noVoice);
    }
  }
}

export async function testSpeech(config: SpeechTestConfig, sample = 'Reading slowly makes the meaning clearer.') {
  const request = ++ticket;
  await runSpeech(config, sample, request, false);
}
