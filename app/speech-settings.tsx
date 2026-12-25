import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Volume2 } from 'lucide-react-native';
import { isModel, serviceUrl } from '@/src/cache';
import {
  DEEPSEEK_VOICES,
  OPENAI_VOICES,
  SPEECH_ENGINES,
  isVoiceId,
  type SpeechEngine,
} from '@/src/data/speechConfig';
import { clearSpeechCache, speechCacheStats, stopSpeaking, testSpeech } from '@/src/speech';
import { saveSettings, useApp } from '@/src/store';
import {
  changeSpeechCredential,
  credentialReference,
  speechCredentialReference,
} from '@/src/translation';
import { Button, Card, Hint, Page, confirmAction, toast } from '@/src/ui';
import { formatBytes } from '@/src/utils';

type Action = 'save' | 'test' | 'forget' | 'clear';

export default function SpeechSettings() {
  const { settings, colors } = useApp();
  const [engine, setEngine] = useState<SpeechEngine>(settings.speechEngine);
  const [autoPronounce, setAutoPronounce] = useState(settings.autoPronounce);
  const [address, setAddress] = useState(settings.speechBaseUrl);
  const [voice, setVoice] = useState(settings.speechVoice);
  const [model, setModel] = useState(settings.speechModel);
  const [useTransKey, setUseTransKey] = useState(settings.speechUseTranslationKey);
  const [key, setKey] = useState('');
  const [hasSpeechKey, setHasSpeechKey] = useState(false);
  const [hasTransKey, setHasTransKey] = useState(false);
  const [cacheInfo, setCacheInfo] = useState(() => speechCacheStats());
  const [reportText, setReportText] = useState('');
  const [busy, setBusy] = useState<Action | null>(null);
  const working = useRef(false);
  const alive = useRef(true);

  useFocusEffect(
    useCallback(() => {
      setCacheInfo(speechCacheStats());
      const sub = AppState.addEventListener('change', (state) => {
        if (state !== 'active') stopSpeaking();
      });
      return () => {
        sub.remove();
        stopSpeaking();
      };
    }, []),
  );

  useEffect(() => {
    alive.current = true;
    Promise.all([speechCredentialReference(), credentialReference()])
      .then(([speechRef, transRef]) => {
        if (alive.current) {
          setHasSpeechKey(!!speechRef);
          setHasTransKey(!!transRef);
        }
      })
      .catch(() => {
        if (alive.current) setReportText('暂时无法读取本机语音凭据状态。');
      });
    return () => {
      alive.current = false;
    };
  }, []);

  let sameSavedService = false;
  let sameAsTranslation = false;
  try {
    const normalized = serviceUrl(address);
    sameSavedService = normalized === settings.speechBaseUrl;
    sameAsTranslation = normalized === settings.baseUrl;
  } catch {
    // Editing partial URL.
  }

  function switchEngine(next: SpeechEngine) {
    setEngine(next);
    setReportText('');
    if (next === 'deepseek') {
      if (!DEEPSEEK_VOICES.some((v) => v.id === voice)) setVoice('stella');
      if (!address.trim()) setAddress('https://api.deepseek.com');
    } else if (next === 'openai') {
      if (DEEPSEEK_VOICES.some((v) => v.id === voice) || !voice.trim()) setVoice('alloy');
      if (!model.trim()) setModel('tts-1');
    }
  }

  async function act(action: Action) {
    if (working.current) return;
    working.current = true;
    setBusy(action);
    setReportText('');
    try {
      if (action === 'clear') {
        if (!(await confirmAction('清理语音缓存', '仅清理已下载的临时语音文件，不影响文字与单词本。', '清理'))) return;
        clearSpeechCache();
        setCacheInfo(speechCacheStats());
        toast('已清理语音缓存');
        return;
      }

      if (action === 'forget') {
        if (!(await confirmAction('移除语音密钥', '移除后使用独立语音密钥模式时需重新输入。', '移除'))) return;
        const removed = await changeSpeechCredential(null, (ref) => saveSettings({}, undefined, ref));
        setKey('');
        setHasSpeechKey(false);
        toast(removed ? '已移除语音密钥' : '已停用语音密钥，但设备未能清除旧凭据。');
        return;
      }

      const trimmedVoice = voice.trim() || (engine === 'deepseek' ? 'stella' : 'alloy');
      const trimmedModel = model.trim() || 'tts-1';
      const inputKey = key.trim();

      if (action === 'test') {
        await testSpeech({
          engine,
          baseUrl: address,
          voice: trimmedVoice,
          model: trimmedModel,
          useTranslationKey: useTransKey,
          inputKey: inputKey || undefined,
        });
        if (alive.current) {
          setReportText(
            engine === 'offline'
              ? '正在使用本机离线英语语音试听。'
              : `连接成功，正在播放 ${trimmedVoice} 试听语音。`,
          );
        }
        return;
      }

      let baseUrl = settings.speechBaseUrl;
      if (engine !== 'offline') {
        baseUrl = serviceUrl(address);
        if (!isVoiceId(trimmedVoice)) throw new Error('请填写有效的音色名称（仅限字母、数字及 . _ -）。');
        if (engine === 'openai' && !isModel(trimmedModel)) throw new Error('请填写有效的语音模型名称。');
      }

      if (
        engine !== 'offline' &&
        !useTransKey &&
        !sameSavedService &&
        hasSpeechKey &&
        !(await confirmAction('更换语音服务', '保存后会清除原语音服务的独立密钥，确定继续？', '更换'))
      ) {
        return;
      }

      const values = {
        autoPronounce,
        speechEngine: engine,
        speechBaseUrl: baseUrl,
        speechVoice: trimmedVoice,
        speechModel: trimmedModel,
        speechUseTranslationKey: useTransKey,
      };

      let removed = true;
      if (engine !== 'offline' && !useTransKey && (inputKey || !sameSavedService)) {
        const cred = inputKey ? { baseUrl, key: inputKey } : null;
        removed = await changeSpeechCredential(cred, (ref) => saveSettings(values, undefined, ref));
        setHasSpeechKey(!!cred);
      } else {
        await saveSettings(values);
      }

      setKey('');
      setAddress(baseUrl);
      setVoice(trimmedVoice);
      setModel(trimmedModel);
      toast(removed ? '已保存语音设置' : '已保存设置，但设备未能清除旧语音凭据。');
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : '操作未完成，请重试。';
      if (alive.current) {
        setReportText(msg);
        toast(msg);
      }
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  const activeInfo = SPEECH_ENGINES.find((item) => item.key === engine) ?? SPEECH_ENGINES[0];
  const inputStyle = [
    styles.input,
    { borderColor: colors.border, color: colors.text, backgroundColor: colors.bg },
  ];
  const commonInput = {
    editable: !busy,
    autoCorrect: false,
    autoCapitalize: 'none' as const,
    autoComplete: 'off' as const,
    placeholderTextColor: colors.muted,
    selectionColor: colors.accent,
  };

  return (
    <Page title="语音设置">
      <Card style={styles.stack}>
        <Text style={[styles.label, { color: colors.text }]}>语音引擎</Text>
        <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel="语音引擎">
          {SPEECH_ENGINES.map((item) => {
            const active = item.key === engine;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                disabled={!!busy}
                onPress={() => switchEngine(item.key)}
                style={[
                  styles.segment,
                  {
                    backgroundColor: active ? colors.accent : colors.bg,
                    borderColor: active ? colors.accent : colors.border,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? colors.onAccent : colors.text,
                    fontWeight: '600',
                    fontSize: 13,
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Hint>{activeInfo.caption}</Hint>

        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.text, flex: 1 }]}>点词自动发音</Text>
          <Switch
            value={autoPronounce}
            onValueChange={setAutoPronounce}
            disabled={!!busy}
            accessibilityLabel="点词自动发音"
            trackColor={{ true: colors.accent, false: colors.border }}
          />
        </View>
      </Card>

      {engine !== 'offline' && (
        <Card style={styles.stack}>
          <Text style={[styles.label, { color: colors.text }]}>服务地址</Text>
          <TextInput
            {...commonInput}
            style={inputStyle}
            accessibilityLabel="语音服务地址"
            keyboardType="url"
            maxLength={500}
            value={address}
            placeholder={engine === 'deepseek' ? 'https://api.deepseek.com' : 'https://api.openai.com/v1'}
            onChangeText={(value) => {
              if (key) toast('服务地址已变更，请重新输入语音密钥');
              setAddress(value);
              setKey('');
              setReportText('');
            }}
          />
          <Hint>
            {engine === 'deepseek'
              ? '填写 DeepSeek 基础地址，应用自动拼接 /v1/tools/tts（仅支持 HTTPS）。'
              : '填写 OpenAI 兼容 HTTPS 基础地址，应用自动拼接 /audio/speech。'}
          </Hint>

          <View style={styles.row}>
            <Text style={[styles.label, { color: colors.text, flex: 1 }]}>复用「翻译设置」密钥</Text>
            <Switch
              value={useTransKey}
              onValueChange={(value) => {
                setUseTransKey(value);
                setReportText('');
              }}
              disabled={!!busy}
              accessibilityLabel="复用翻译设置密钥"
              trackColor={{ true: colors.accent, false: colors.border }}
            />
          </View>

          {useTransKey ? (
            <Hint>
              {hasTransKey && sameAsTranslation
                ? '已匹配「翻译设置」中的密钥，无需重复填写。'
                : hasTransKey
                  ? '提示：当前语音服务地址与「翻译设置」地址不同，请改回相同地址或关闭复用后填写独立密钥。'
                  : '尚未在「翻译设置」保存密钥，请先前往配置或关闭复用后在此填写。'}
            </Hint>
          ) : (
            <>
              <Text style={[styles.label, { color: colors.text }]}>独立语音密钥</Text>
              <TextInput
                {...commonInput}
                style={inputStyle}
                accessibilityLabel="独立语音密钥"
                secureTextEntry
                importantForAutofill="no"
                maxLength={2048}
                value={key}
                placeholder={sameSavedService && hasSpeechKey ? '已保存，留空保持原密钥' : '输入 API Key'}
                onChangeText={(value) => {
                  setKey(value);
                  setReportText('');
                }}
              />
              <Hint>密钥由设备安全密钥库加密保护，仅绑定当前语音服务地址，备份时排除。</Hint>
              {hasSpeechKey && (
                <Button
                  label="移除已存语音密钥"
                  variant="danger"
                  disabled={!!busy}
                  onPress={() => void act('forget')}
                />
              )}
            </>
          )}

          {engine === 'openai' && (
            <>
              <Text style={[styles.label, { color: colors.text }]}>语音模型</Text>
              <TextInput
                {...commonInput}
                style={inputStyle}
                accessibilityLabel="语音模型"
                maxLength={150}
                value={model}
                placeholder="tts-1"
                onChangeText={(value) => {
                  setModel(value);
                  setReportText('');
                }}
              />
            </>
          )}

          <Text style={[styles.label, { color: colors.text }]}>音色</Text>
          <View style={styles.voiceChips}>
            {engine === 'deepseek'
              ? DEEPSEEK_VOICES.map((item) => {
                  const active = voice.trim() === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => setVoice(item.id)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? colors.tint : colors.bg,
                          borderColor: active ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: active ? '700' : '500',
                          color: active ? colors.accent : colors.text,
                        }}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })
              : OPENAI_VOICES.map((name) => {
                  const active = voice.trim() === name;
                  return (
                    <Pressable
                      key={name}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => setVoice(name)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? colors.tint : colors.bg,
                          borderColor: active ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: active ? '700' : '500',
                          color: active ? colors.accent : colors.text,
                        }}
                      >
                        {name}
                      </Text>
                    </Pressable>
                  );
                })}
          </View>
          <TextInput
            {...commonInput}
            style={inputStyle}
            accessibilityLabel="音色名称"
            maxLength={64}
            value={voice}
            placeholder={engine === 'deepseek' ? 'stella 或 tide' : 'alloy'}
            onChangeText={(value) => {
              setVoice(value);
              setReportText('');
            }}
          />
        </Card>
      )}

      <Card style={styles.stack}>
        <View style={styles.actionRow}>
          <Pressable
            accessibilityRole="button"
            disabled={!!busy}
            onPress={() => void act('test')}
            style={({ pressed }) => [
              styles.testBtn,
              {
                borderColor: colors.border,
                backgroundColor: colors.bg,
                opacity: busy ? 0.45 : pressed ? 0.72 : 1,
              },
            ]}
          >
            <Volume2 size={16} color={colors.accent} />
            <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 14 }}>
              {busy === 'test' ? '合成中…' : '试听语音'}
            </Text>
          </Pressable>
          <View style={{ flex: 1 }}>
            <Button
              label={busy === 'save' ? '保存中…' : '保存语音设置'}
              disabled={!!busy}
              onPress={() => void act('save')}
            />
          </View>
        </View>
        {!!reportText && (
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 20, color: colors.muted }}>
            {reportText}
          </Text>
        )}
      </Card>

      <Card style={styles.stack}>
        <Text style={[styles.label, { color: colors.text }]}>
          临时语音缓存 · {cacheInfo.count} 条（{formatBytes(cacheInfo.bytes)}）
        </Text>
        <Hint>在线合成的单词语音会自动缓存在本机，同一单词再次点击不重复消耗额度。</Hint>
        <Button
          label="清理语音缓存"
          variant="quiet"
          disabled={cacheInfo.count === 0 || !!busy}
          onPress={() => void act('clear')}
        />
      </Card>
    </Page>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 11 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  label: { fontSize: 14.5, fontWeight: '600' },
  segments: { flexDirection: 'row', gap: 7 },
  segment: {
    flex: 1,
    minHeight: 40,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 11,
    fontSize: 14.5,
  },
  voiceChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
  },
});
