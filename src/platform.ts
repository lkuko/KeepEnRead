import { requireOptionalNativeModule } from 'expo';

interface Device {
  openDocument(): Promise<string | null>;
  saveDocument(name: string, content: string): Promise<boolean>;
  request(url: string, key: string, body: string | null): Promise<string>;
  requestAudio(url: string, key: string, body: string): Promise<string>;
  offlineVoiceIds(): Promise<string[]>;
}

const device = requireOptionalNativeModule<Device>('LeafDevice');
const REPLY_LIMIT = 2 * 1024 * 1024;
const AUDIO_LIMIT = 10 * 1024 * 1024;

function native() {
  if (!device) throw new Error('此功能需要安装拾叶阅读的 Android 客户端。');
  return device;
}

export const hasNativeDevice = () => !!device;

export async function pickJson() {
  return native().openDocument();
}

export async function saveJson(name: string, content: string) {
  return native().saveDocument(name, content);
}

export async function offlineVoiceIds() {
  return native().offlineVoiceIds();
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? alphabet[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? alphabet[triple & 63] : '=';
  }
  return out;
}

function checkHttpsEndpoint(url: string, suffixes: readonly string[], label: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`请检查${label} HTTPS 服务地址。`);
  }
  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !suffixes.some((suffix) => parsed.pathname.endsWith(suffix))
  ) {
    throw new Error(`请检查${label} HTTPS 服务地址。`);
  }
}

async function devFallbackRequest(url: string, key: string, body: string | null): Promise<string> {
  checkHttpsEndpoint(url, [body === null ? '/models' : '/chat/completions'], '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const res = await fetch(url, {
      method: body === null ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${key}`,
        ...(body !== null ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      },
      body: body ?? undefined,
      redirect: 'error',
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error('服务发生重定向，已停止请求。请填写最终地址。');
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('服务拒绝了授权，请检查密钥和模型权限。');
    }
    if (res.status === 429) {
      throw new Error('请求过多或额度不足，请稍后再试。');
    }
    if (!res.ok) {
      throw new Error(`翻译服务返回 HTTP ${res.status}，请检查地址与模型。`);
    }
    const text = await res.text();
    if (text.length > REPLY_LIMIT) throw new Error('服务响应过大。');
    if (key.length >= 8 && text.includes(key)) throw new Error('响应异常，已忽略。');
    return text;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('请求超时，可稍后再试。');
    }
    if (error instanceof Error && /服务|请求|地址|响应|超时/.test(error.message)) throw error;
    throw new Error('无法连接服务，请检查网络和地址。仍可离线阅读。');
  } finally {
    clearTimeout(timer);
  }
}

async function devFallbackAudio(url: string, key: string, body: string): Promise<string> {
  checkHttpsEndpoint(url, ['/tools/tts', '/audio/speech'], '语音');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'audio/*',
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body,
      redirect: 'error',
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error('语音服务发生重定向，已停止请求。请填写最终地址。');
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('语音服务拒绝了授权，请检查密钥与权限。');
    }
    if (res.status === 429) {
      throw new Error('语音请求过多或额度不足，请稍后再试。');
    }
    if (!res.ok) {
      throw new Error(`语音服务返回 HTTP ${res.status}，请检查地址与音色。`);
    }
    const buffer = await res.arrayBuffer();
    if (!buffer.byteLength) throw new Error('语音服务未返回音频数据。');
    if (buffer.byteLength > AUDIO_LIMIT) throw new Error('语音响应过大。');
    return bytesToBase64(new Uint8Array(buffer));
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('语音请求超时，可稍后再试。');
    }
    if (error instanceof Error && /语音|服务|请求|地址|响应|超时/.test(error.message)) throw error;
    throw new Error('无法连接语音服务，请检查网络和地址。');
  } finally {
    clearTimeout(timer);
  }
}

export async function requestJson(url: string, key: string, body?: unknown): Promise<unknown> {
  const payload = body === undefined ? null : JSON.stringify(body);
  const result = device
    ? await device.request(url, key, payload)
    : __DEV__
      ? await devFallbackRequest(url, key, payload)
      : await native().request(url, key, payload);
  try {
    return JSON.parse(result) as unknown;
  } catch {
    throw new Error('服务返回的内容无法解析，请检查服务地址和模型。');
  }
}

export async function requestAudioBase64(url: string, key: string, body: unknown): Promise<string> {
  const payload = JSON.stringify(body);
  if (device) return device.requestAudio(url, key, payload);
  if (__DEV__) return devFallbackAudio(url, key, payload);
  return native().requestAudio(url, key, payload);
}
