import { isModel, serviceUrl } from '../cache';

export type SpeechEngine = 'offline' | 'deepseek' | 'openai';

export const SPEECH_ENGINES: readonly { key: SpeechEngine; label: string; caption: string }[] = [
  { key: 'offline', label: '本机离线', caption: '使用手机系统已安装的离线英语语音包，无需联网' },
  { key: 'deepseek', label: 'DeepSeek 语音', caption: '调用 DeepSeek /v1/tools/tts 接口，自然清晰，支持 stella / tide 音色' },
  { key: 'openai', label: 'OpenAI 兼容', caption: '调用标准 OpenAI 兼容 /audio/speech 接口，可自定义模型与音色' },
];

export const DEEPSEEK_VOICES: readonly { id: string; label: string }[] = [
  { id: 'stella', label: 'Stella（女声 · 默认）' },
  { id: 'tide', label: 'Tide（男声）' },
];

export const OPENAI_VOICES: readonly string[] = ['alloy', 'nova', 'shimmer', 'echo', 'onyx'];

export function isSpeechEngine(value: unknown): value is SpeechEngine {
  return value === 'offline' || value === 'deepseek' || value === 'openai';
}

export function isVoiceId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
}

export type SpeechRequestConfig = {
  engine: Exclude<SpeechEngine, 'offline'>;
  baseUrl: string;
  voice: string;
  model?: string;
};

export function speechRequest(config: SpeechRequestConfig, rawText: string) {
  const text = rawText.trim();
  if (!text || text.length > 4000) throw new Error('朗读内容为空或过长。');
  const baseUrl = serviceUrl(config.baseUrl);
  const voice = config.voice.trim() || (config.engine === 'deepseek' ? 'stella' : 'alloy');
  if (!isVoiceId(voice)) throw new Error('请填写有效的音色名称（仅限字母、数字及 . _ -）。');

  if (config.engine === 'deepseek') {
    const url = baseUrl.endsWith('/v1') ? `${baseUrl}/tools/tts` : `${baseUrl}/v1/tools/tts`;
    return {
      url,
      baseUrl,
      voice,
      ext: 'wav' as const,
      body: {
        text,
        voice_id: voice,
        format: 'wav',
        filter_markdown: true,
      },
    };
  }

  const model = config.model?.trim() || 'tts-1';
  if (!isModel(model)) throw new Error('请填写有效的语音模型名称。');
  return {
    url: `${baseUrl}/audio/speech`,
    baseUrl,
    voice,
    ext: 'mp3' as const,
    body: {
      model,
      input: text,
      voice,
      response_format: 'mp3',
    },
  };
}

export function speechSummary(engine: SpeechEngine, voice: string) {
  if (engine === 'deepseek') return `DeepSeek · ${voice || 'stella'}`;
  if (engine === 'openai') return `OpenAI · ${voice || 'alloy'}`;
  return '本机离线';
}
