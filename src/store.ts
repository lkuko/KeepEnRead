import { useSyncExternalStore } from 'react';
import { read, write } from './api';
import type { Category } from './data/content';
import { getSetting, setSetting } from './data/database';
import type { SpeechEngine } from './data/speechConfig';
import type { Level } from './utils';

export const FONT_SIZES = [15, 16, 18, 20];
export const READER_BACKGROUNDS = [
  { key: 'default', label: '默认', color: undefined, text: undefined },
  { key: 'bean', label: '豆沙绿', color: '#cfdcc7', text: '#2b3a2a' },
  { key: 'cream', label: '浅米黄', color: '#f7efd8', text: '#3b3325' },
  { key: 'slate', label: '深灰蓝', color: '#2c3843', text: '#e2eaf1' },
  { key: 'mist', label: '浅灰白', color: '#eef1f2', text: '#2a3035' },
];

export interface Settings {
  themeMode: 'light' | 'dark' | 'auto';
  fontSize: number;
  readerBg: string;
  autoPronounce: boolean;
  translationEnabled: boolean;
  aiModel: string;
  baseUrl: string;
  wordPrompt: string;
  sentencePrompt: string;
  articlePrompts: Partial<Record<Level, string>>;
  speechEngine: SpeechEngine;
  speechBaseUrl: string;
  speechVoice: string;
  speechModel: string;
  speechUseTranslationKey: boolean;
  questionCount: number;
  durationMin: number;
}

const defaults: Settings = {
  themeMode: 'auto',
  fontSize: 16,
  readerBg: 'default',
  autoPronounce: false,
  translationEnabled: true,
  aiModel: '',
  baseUrl: 'https://api.deepseek.com',
  wordPrompt: '',
  sentencePrompt: '',
  articlePrompts: {},
  speechEngine: 'offline',
  speechBaseUrl: 'https://api.deepseek.com',
  speechVoice: 'stella',
  speechModel: 'tts-1',
  speechUseTranslationKey: true,
  questionCount: 24,
  durationMin: 30,
};

const light = {
  bg: '#f6f7f2',
  card: '#ffffff',
  text: '#20352c',
  muted: '#586b61',
  accent: '#235f48',
  onAccent: '#ffffff',
  tint: '#e8f0e6',
  border: '#dce5dc',
  danger: '#af3624',
};
const night = {
  bg: '#191f22',
  card: '#222b30',
  text: '#ebeeee',
  muted: '#a7b8b9',
  accent: '#b5d3a7',
  onAccent: '#193926',
  tint: '#314134',
  border: '#354146',
  danger: '#ffae99',
};
export type Colors = typeof light;

function appearance(settings: Settings) {
  const hour = new Date().getHours();
  const dark = settings.themeMode === 'dark' || (settings.themeMode === 'auto' && (hour >= 23 || hour < 7));
  return { dark, colors: dark ? night : light };
}

const listeners = new Set<() => void>();
let state = {
  settings: defaults,
  categories: [] as Category[],
  generation: 0,
  reloadCategories,
  ...appearance(defaults),
};

function update(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const useApp = () => useSyncExternalStore(subscribe, () => state);
export const getAppState = () => state;

export function refreshTheme() {
  const appearanceNow = appearance(state.settings);
  if (state.dark !== appearanceNow.dark) update(appearanceNow);
}

export async function reloadCategories() {
  const categories = await read((cx) => cx.all<Category>('SELECT * FROM categories ORDER BY sort_order,id'));
  update({ categories });
}

export async function reloadSettings() {
  const { settings, categories } = await read(async (cx) => ({
    settings: { ...defaults, ...(await getSetting<Partial<Settings>>(cx, 'user', {})) },
    categories: await cx.all<Category>('SELECT * FROM categories ORDER BY sort_order,id'),
  }));
  update({ settings, categories, generation: state.generation + 1, ...appearance(settings) });
}

// Only random SecureStore references may be written to the database.
export async function saveSettings(
  changes: Partial<Settings>,
  credential?: string | null,
  speechCredential?: string | null,
) {
  const saved = await write(async (cx) => {
    const prefs = { ...(await getSetting<Partial<Settings>>(cx, 'user', {})), ...changes };
    await setSetting(cx, 'user', prefs);
    if (credential !== undefined) {
      if (credential) await setSetting(cx, 'credential', credential);
      else await cx.run("DELETE FROM settings WHERE key='credential'");
    }
    if (speechCredential !== undefined) {
      if (speechCredential) await setSetting(cx, 'speechCredential', speechCredential);
      else await cx.run("DELETE FROM settings WHERE key='speechCredential'");
    }
    return { ...defaults, ...prefs };
  });
  update({ settings: saved, ...appearance(saved) });
}
