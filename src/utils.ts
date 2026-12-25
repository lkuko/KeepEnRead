export type Token =
  | { word: true; value: string; start: number; sentence: string }
  | { word: false; value: string };
export type Block = { type: 'paragraph' | 'heading' | 'quote'; text: string; index: number };

export function formatDate(value: string | number | Date | null | undefined, { time = false } = {}) {
  if (!value) return '';
  if (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}([ T]|$)/.test(value) &&
    !/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)
  ) {
    return time ? value.slice(0, 16) : value.slice(0, 10);
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return time ? `${base} ${pad(date.getHours())}:${pad(date.getMinutes())}` : base;
}

export function formatDuration(seconds: number | null | undefined) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

export function formatBytes(bytes: number) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

export function wordCount(text: string) {
  const matches = String(text || '').match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g);
  return matches ? matches.length : 0;
}

/**
 * Split a paragraph into word tokens and plain text tokens, keeping order.
 */
export function splitTokens(text: string): Token[] {
  const tokens: Token[] = [];
  const ends = /[.!?](?=\s|$)/g;
  let start = 0,
    end = 0,
    sentence = '';
  const regex = /([A-Za-z]+(?:['’-][A-Za-z]+)*)|([^A-Za-z]+)/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match[1]) {
      // Slice each sentence once, even in large multi-sentence paragraphs.
      while (end <= match.index) {
        const boundary = ends.exec(text);
        start = end;
        end = boundary ? boundary.index + 1 : text.length;
        sentence = text.slice(start, end).trim();
      }
      tokens.push({ word: true, value: match[1], start: match.index, sentence });
    } else if (match[2]) tokens.push({ word: false, value: match[2] });
  }
  return tokens;
}

export function parseArticleBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  const chunks = String(content || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^#\s+.*(?:\n|$)/gm, '')
    .replace(/^(##[ \t]+[^\n]+)\n(?!\n)/gm, '$1\n\n')
    .split(/\n(?:[ \t]*\n)+/);
  let index = 0;
  for (const chunk of chunks) {
    const text = chunk.trim();
    if (!text) continue;
    if (text.startsWith('# ')) continue;
    if (text.startsWith('## ')) {
      blocks.push({ type: 'heading', text: text.slice(3).trim(), index });
    } else if (text.startsWith('> ')) {
      blocks.push({ type: 'quote', text: text.replace(/^>\s?/gm, '').trim(), index });
    } else {
      blocks.push({ type: 'paragraph', text, index });
    }
    index += 1;
  }
  return blocks;
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

export const LEVEL_LABELS = {
  A1: '小学',
  A2: '初中',
  B1: '高中',
  B2: '大学',
  C1: '专业',
  C2: '专业',
};

export function levelLabel(level: string | null | undefined) {
  const key = String(level || '').toUpperCase();
  return isLevel(key) ? LEVEL_LABELS[key] : String(level || '');
}

export const LEVELS: Level[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export type Level = keyof typeof LEVEL_LABELS;
export function isLevel(level: string): level is Level {
  return Object.prototype.hasOwnProperty.call(LEVEL_LABELS, level);
}

export function levelValue(level: string) {
  const key = String(level || '').toUpperCase();
  return isLevel(key) ? LEVELS.indexOf(key) + 1 : 1;
}

export function levelFromScore(score: number): Level {
  const value = Number(score);
  if (!Number.isFinite(value)) return 'A1';
  if (value < 1.5) return 'A1';
  if (value < 2.5) return 'A2';
  if (value < 3.5) return 'B1';
  if (value < 4.5) return 'B2';
  if (value < 5.5) return 'C1';
  return 'C2';
}

export function round2(value: number) {
  return Math.round(Number(value) * 100) / 100;
}

export function nowIso() {
  return new Date().toISOString();
}
