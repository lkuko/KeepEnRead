import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { read } from '@/src/api';
import { getSetting } from '@/src/data/database';
import { isModel, serviceUrl } from '@/src/cache';
import { requestJson } from '@/src/platform';

export type Credential = { baseUrl: string; key: string };
type ChatOptions = { baseUrl: string; model: string; system: string; message: string; temperature?: number };
type CredentialSlot = 'credential' | 'speechCredential';

const refPattern = /^leafpick\.(?:translation|speech)\.[a-f0-9-]{36}$/i;
const keyError = '密钥与当前服务或设备不匹配，请重新配置。';

function checkedKey(value: string) {
  const key = value.trim();
  if (!/^[!-~]{1,2048}$/.test(key)) throw new Error('请检查个人密钥，不能包含空白字符。');
  return key;
}

async function referenceFor(slot: CredentialSlot) {
  const ref = await read((cx) => getSetting<string | null>(cx, slot, null));
  return ref && refPattern.test(ref) ? ref : null;
}

export function credentialReference() {
  return referenceFor('credential');
}

export function speechCredentialReference() {
  return referenceFor('speechCredential');
}

export async function forgetCredential(ref: string) {
  if (refPattern.test(ref)) await SecureStore.deleteItemAsync(ref);
}

async function readSecret(slot: CredentialSlot, baseUrl: string) {
  const ref = await referenceFor(slot);
  if (!ref) return null;
  try {
    const raw = await SecureStore.getItemAsync(ref);
    if (raw) {
      const saved: Credential = JSON.parse(raw);
      if (saved.baseUrl === baseUrl && typeof saved.key === 'string') return checkedKey(saved.key);
    }
  } catch {
    // Never display the secure store exception or the saved value.
  }
  throw new Error(keyError);
}

async function secretFor(baseUrl: string, input?: string) {
  if (input?.trim()) return checkedKey(input);
  const found = await readSecret('credential', baseUrl);
  if (!found) throw new Error('尚未设置密钥，可继续离线阅读。');
  return found;
}

export async function resolveSpeechKey(
  baseUrl: string,
  useTranslationKey: boolean,
  input?: string,
) {
  if (input?.trim()) return checkedKey(input);
  if (useTranslationKey) {
    const found = await readSecret('credential', baseUrl);
    if (!found) throw new Error('尚未在「翻译设置」保存密钥，请先配置或关闭复用并输入语音密钥。');
    return found;
  }
  const found = await readSecret('speechCredential', baseUrl);
  if (!found) throw new Error('尚未设置语音服务密钥，请先在「语音设置」中配置。');
  return found;
}

// Store a new encrypted value before switching the SQLite reference. A rollback
// preserves the previous key. Restores clear this reference with the user data.
async function replaceSlotCredential(
  slot: CredentialSlot,
  prefix: 'translation' | 'speech',
  credential: Credential | null,
  commit: (ref: string | null) => Promise<void>,
) {
  const previous = await referenceFor(slot);
  let ref: string | null = null;
  if (credential) {
    const value = { baseUrl: serviceUrl(credential.baseUrl), key: checkedKey(credential.key) };
    ref = `leafpick.${prefix}.${randomUUID()}`;
    try {
      await SecureStore.setItemAsync(ref, JSON.stringify(value));
    } catch {
      throw new Error('设备未能保存密钥，请检查系统存储空间。');
    }
  }
  try {
    await commit(ref);
  } catch {
    // If a commit succeeded but its acknowledgement was lost, do not erase
    // the new key. If SQLite is unavailable, leave both secure items intact.
    const current = await referenceFor(slot).catch(() => undefined);
    if (current !== ref || previous === ref) {
      if (ref && current === previous) await forgetCredential(ref).catch(() => {});
      throw new Error('设置尚未保存，请重试。');
    }
  }
  if (previous) {
    try {
      await forgetCredential(previous);
    } catch {
      return false;
    }
  }
  return true;
}

export function changeCredential(
  credential: Credential | null,
  commit: (ref: string | null) => Promise<void>,
) {
  return replaceSlotCredential('credential', 'translation', credential, commit);
}

export function changeSpeechCredential(
  credential: Credential | null,
  commit: (ref: string | null) => Promise<void>,
) {
  return replaceSlotCredential('speechCredential', 'speech', credential, commit);
}

function hasSecret(text: string, key: string) {
  return text === key || (key.length >= 8 && text.includes(key));
}

export async function loadModels(address: string, input?: string) {
  const baseUrl = serviceUrl(address);
  const key = await secretFor(baseUrl, input);
  const response = (await requestJson(baseUrl + '/models', key)) as { data?: unknown } | null;
  const names = new Set<string>();
  if (Array.isArray(response?.data)) {
    for (const item of response.data) {
      const name: unknown = item?.id;
      if (typeof name === 'string' && isModel(name) && !hasSecret(name, key)) names.add(name);
      if (names.size >= 100) break;
    }
  }
  if (!names.size) throw new Error('未获取到可用模型，可以直接手动填写。');
  return Array.from(names);
}

export async function chat(options: ChatOptions, input?: string, current?: () => boolean) {
  const { model, system, message } = options;
  const baseUrl = serviceUrl(options.baseUrl);
  if (!isModel(model)) throw new Error('请先选择或填写有效的模型名称。');
  if (!message || message.length > 260000 || system.length > 4000)
    throw new Error('文字过长或为空，请检查后重试。');
  const key = await secretFor(baseUrl, input);
  if (current && !current()) throw new Error('已取消查词。');
  const response = (await requestJson(baseUrl + '/chat/completions', key, {
    model,
    temperature: options.temperature ?? 0.2,
    stream: false,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: message },
    ],
  })) as { choices?: { message?: { content?: unknown } }[] } | null;
  const value = response?.choices?.[0]?.message?.content;
  if (typeof value !== 'string' || !value.trim() || value.length > 100000 || hasSecret(value.trim(), key))
    throw new Error('服务没有返回可用的译文。');
  return value.trim();
}
