import { parseArticleBlocks, wordCount, type Level } from '../utils';

export type ArticleGenre = 'story' | 'essay' | 'science' | 'dialogue';

export type GenerateSpec = {
  topic?: string;
  level: Level;
  categoryName?: string | null;
  genre: ArticleGenre;
  customPrompt?: string;
};

export type GeneratedArticle = {
  title: string;
  summary: string;
  content: string;
  words: number;
};

export const ARTICLE_GENRES: readonly { key: ArticleGenre; label: string; prompt: string }[] = [
  { key: 'story', label: '故事', prompt: '一段有画面感、节奏轻快、结尾温暖的微型英文故事' },
  { key: 'essay', label: '随笔', prompt: '一篇贴近生活、真实自然、读起来放松的英文短随笔' },
  { key: 'science', label: '科普', prompt: '一篇清晰有趣、带具体生活例子的微型英文科普短文' },
  { key: 'dialogue', label: '对话', prompt: '一段包含少量旁白与自然日常对话的英文情景短篇' },
];

export const DEFAULT_ARTICLE_PROMPTS: Record<Level, string> = {
  A1: '你是一名小学英语分级读物作者。请用 CEFR A1 基础高频词写一篇极简英文短篇，每句 6 到 10 个词，以一般现在时和简单过去时为主，分 3 至 4 个短段，总词数严格控制在 110 到 160 词之间（绝不超过 200 词），内容温暖易懂，避免生僻词和复杂从句。',
  A2: '你是一名初中英语分级读物作者。请用 CEFR A2 常用生活词汇与基础短语写一篇流畅的英文短篇，可适当使用简单并列句或时间状语从句，分 3 至 4 段，总词数严格控制在 120 到 175 词之间（绝不超过 200 词），情节清晰并有一点温馨细节。',
  B1: '你是一名高中英语分级阅读作者。请用 CEFR B1 水平写一篇自然生动的英文短篇，适当运用常见短语搭配、连接词与定语从句，分 3 至 5 段，总词数严格控制在 140 到 185 词之间（绝不超过 200 词），读起来像真实短文而非教科书例句。',
  B2: '你是一名大学英语精读作者。请用 CEFR B2 中高级地道表达写一篇有层次感的英文短篇，注重准确搭配、自然过渡与细腻语气，分 3 至 5 段，总词数严格控制在 150 到 190 词之间（绝不超过 200 词），克制凝练、不堆砌生僻词。',
  C1: '你是一名专业英文专栏与短篇作者。请用 CEFR C1 高阶地道英文写一篇精致短篇，善用精准动词、隐喻与流畅长短句交替，视角独特且留有余味，分 3 至 5 段，总词数严格控制在 155 到 195 词之间（绝不超过 200 词）。',
  C2: '你是一名资深英文文学与评论作者。请用 CEFR C2 精通级英文写一篇凝练考究的微型短章，遣词精准克制、富有文学质感或思辨张力，分 3 至 5 段，总词数严格控制在 160 到 195 词之间（绝不超过 200 词）。',
};

const FORMAT_CONTRACT = [
  '硬性输出要求：',
  '1. 全文必须为英文短篇，总英文词数严格不超过 200 词（不含标题）。',
  '2. 只输出一个合法的 JSON 对象，包含且仅包含三个字符串字段："title"、"summary"、"content"。',
  '3. "title" 为简洁自然的英文标题（不带引号或 Markdown 标记）；"summary" 为一句 18–50 字的简体中文简介；"content" 为英文正文，段落间用 "\\n\\n" 分隔，正文中不要重复标题，不要夹杂中文解释。',
  '4. 不要使用 Markdown 代码块，也不要在 JSON 前后输出额外说明。',
].join('\n');

export function articlePromptFor(
  level: Level,
  customPrompts?: Partial<Record<Level, string>> | null,
): string {
  const custom = customPrompts?.[level]?.trim();
  return custom || DEFAULT_ARTICLE_PROMPTS[level];
}

export function buildArticlePrompt(spec: GenerateSpec) {
  const genreInfo = ARTICLE_GENRES.find((item) => item.key === spec.genre) ?? ARTICLE_GENRES[0];
  const topic = spec.topic?.trim();
  const category = spec.categoryName?.trim();
  const basePrompt = spec.customPrompt?.trim() || DEFAULT_ARTICLE_PROMPTS[spec.level];
  const system = `${basePrompt}\n\n${FORMAT_CONTRACT}`;

  const lines = [
    `目标等级：CEFR ${spec.level}`,
    `篇幅要求：短篇，正文严格控制在 200 个英文单词以内`,
    `体裁方向：${genreInfo.prompt}`,
    category ? `所属分类：${category}` : '',
    topic
      ? `读者指定主题/灵感：${topic}`
      : '主题：请结合等级与分类自由构思一个新颖、有记忆点的小场景。',
    '请直接返回严格 JSON（title / summary / content）。',
  ].filter(Boolean);

  return { system, message: lines.join('\n') };
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('模型返回格式不是有效文章 JSON，请重试。');
  }
  return candidate.slice(start, end + 1);
}

export function parseGeneratedArticle(raw: string): GeneratedArticle {
  const jsonText = extractJsonObject(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('无法解析 AI 生成的文章内容，请重试。');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AI 返回的文章结构无效，请重试。');
  }
  const obj = parsed as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.replace(/^#+\s*/, '').trim() : '';
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  const content = typeof obj.content === 'string' ? obj.content.replace(/\r\n?/g, '\n').trim() : '';
  const words = wordCount(content);
  if (!title || title.length > 240) throw new Error('AI 生成的文章标题无效，请重试。');
  if (!content || !parseArticleBlocks(content).length || words < 20) {
    throw new Error('AI 生成的英文正文过短或为空，请重试。');
  }
  return {
    title,
    summary: summary.slice(0, 2000),
    content: content.slice(0, 250000),
    words,
  };
}
