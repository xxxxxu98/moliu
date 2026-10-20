/**
 * 正文确定性去重：落库前的最后一道质量兜底。
 *
 * 原则（与 stripDraftLeakage 一致）：只删「确定性重复」，不改写叙述正文。
 * 不做语义近似删除，避免误伤排比、反复、回环等合法修辞手法。
 *
 * 处理三类模型高频重复（实测 case）：
 * 1. 相邻段落完全相同（模型把同一段写两遍）
 * 2. 段内连续相同句（同一句话挨着重复）
 * 3. 章末段含与上文完全相同的整句（章末回扣开篇钩子句，如「你签也得签」）
 */
import { normalizeWebnovelParagraphs } from '@/services/writing/typesetting';

/** 中文句末标点：用于切句 */
const SENTENCE_END_RE = /([。！？!?…]+)/u;

/**
 * 把一段文本按句切分，保留分隔符（句末标点跟随其前一句）。
 * 「他笑了。她哭了。」→ ['他笑了。', '她哭了。']
 */
function splitSentences(paragraph: string): string[] {
  if (!paragraph) return [];
  const sentences: string[] = [];
  let buffer = '';
  for (const char of paragraph) {
    buffer += char;
    if (SENTENCE_END_RE.test(char)) {
      sentences.push(buffer);
      buffer = '';
    }
  }
  if (buffer.trim()) sentences.push(buffer);
  return sentences;
}

/** 归一化比对键：去除首尾空白与引号差异，用于判定「同一句」 */
function sentenceKey(sentence: string): string {
  return sentence
    .trim()
    .replace(/["“”'‘’`]+/gu, '')
    .replace(/\s+/gu, '')
    .trim();
}

/**
 * 判断 b 是否为 a 的「纯尾部台词重复」：
 * a 以 b 结尾，且 b 是有意义的台词片段（长度 ≥ 4，去掉 a 尾部 b 后 a 仍有实质内容）。
 * 用于折叠「…师爷冷笑：你签也得签，不签也得签！你签也得签，不签也得签！」类章末回扣。
 */
function isTailEcho(a: string, b: string): boolean {
  const ka = sentenceKey(a);
  const kb = sentenceKey(b);
  if (!kb || kb.length < 4) return false;
  // 完全相同已由上层处理
  if (ka === kb) return false;
  // a 必须以 b 结尾，且去掉 b 后仍剩实质内容（避免把整句当 echo）
  if (!ka.endsWith(kb)) return false;
  const remaining = ka.slice(0, ka.length - kb.length);
  return remaining.replace(/[：:，,。！？!?…\s]/gu, '').length >= 4;
}

/**
 * 段内连续重复句折叠：
 * 1. 同一段内相邻的相同句子只保留一句。「他走了。他走了。」→「他走了。」
 * 2. 相邻两句中后句是前句的尾部台词重复（isTailEcho）→ 折叠后句。
 * 仅处理「完全相同 / 尾部包含」且相邻的，排比/间隔重复不动。
 */
function collapseConsecutiveDuplicateSentences(paragraph: string): string {
  const sentences = splitSentences(paragraph);
  if (sentences.length <= 1) return paragraph;

  const kept: string[] = [];
  let lastKey = '';
  let lastRaw = '';
  for (const sentence of sentences) {
    const key = sentenceKey(sentence);
    // 连续完全相同且该句非空（避免空句误折叠）
    if (key && key === lastKey && sentence.trim()) {
      continue;
    }
    // 尾部台词重复：后句是前句结尾的台词片段重复 → 折叠后句
    if (lastRaw && sentence.trim() && isTailEcho(lastRaw, sentence)) {
      continue;
    }
    kept.push(sentence);
    lastKey = key;
    lastRaw = sentence;
  }
  return kept.join('');
}

/**
 * 章末段去重：最后一段里若整段等于前面某一段（首尾呼应除外），删除该重复段。
 * 治「正文已写过某段，章末又原样重复一遍整段」。
 *
 * 设计取舍（保守，避免误伤）：
 * - 只处理「整段完全相同」（归一化后），不处理「段内某句与上文某句相同」——
 *   后者会误伤大量合法写法（如人物反复念叨同一句台词、回环结构）。
 * - 首尾呼应保护：若章末段 == 首段，视为修辞呼应，保留不删。
 * - 实测的「签也得签」重复是「段内连续句重复」，由 collapseConsecutiveDuplicateSentences 处理；
 *   章末与上文「整段」完全相同的情况才在此处理。
 */
function dedupEndingParagraphAgainstEarlier(
  paragraphs: string[]
): string[] {
  if (paragraphs.length <= 2) return paragraphs;

  const endingKey = sentenceKey(paragraphs[paragraphs.length - 1]);
  if (!endingKey) return paragraphs;

  // 首尾呼应保护：章末段 == 首段，保留
  if (sentenceKey(paragraphs[0]) === endingKey) return paragraphs;

  // 章末段与中间任意段完全相同 → 删除章末段
  for (let i = 1; i < paragraphs.length - 1; i += 1) {
    if (sentenceKey(paragraphs[i]) === endingKey) {
      return paragraphs.slice(0, -1);
    }
  }
  return paragraphs;
}

/**
 * 最长公共子序列长度（段落级短串用，O(n·m) 足够）。
 */
function lcsLength(a: string, b: string): number {
  if (!a || !b) return 0;
  const dp = new Array<Uint32Array>(a.length + 1);
  for (let i = 0; i <= a.length; i += 1) dp[i] = new Uint32Array(b.length + 1);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  return dp[0][0];
}

/**
 * 比对键：在 sentenceKey 基础上再剥全部标点（中英文），只留字母数字与 CJK 字符。
 * 近邻重复的变体常只换标点（「最上层，」vs「最上层。」），带标点比对会漏判。
 */
function plainKey(sentence: string): string {
  return sentenceKey(sentence).replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * ④ 段首回声剥离（2026-10-18 r27-S2-01 实证）：扩写/改稿把上一段（或其末句）的
 * 近邻变体（增删几个字）当作新段首句重新发出——
 * 「孩子跑出门去上学，鞋底在门厅磕出两声脆响。」后跟
 * 「孩子跑出门，鞋底在门厅磕出两声脆响。她回身收拾房间……」。
 * 判据（确定性收窄，避免误伤排比/复沓）：后段首句键与前段（整段或末句）键的
 * LCS 相似度 ≥ 0.8，且两键末 6 字完全相同。命中则剥掉后段首句保留其余；
 * 剥后剩余不足 10 个实义字符则整段丢弃。
 */
function stripLeadingEchoParagraphs(paragraphs: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    const current = paragraphs[i];
    const previous = out[out.length - 1];
    if (!previous) {
      out.push(current);
      continue;
    }
    const sentences = splitSentences(current);
    const first = sentences[0] ?? '';
    const firstKey = plainKey(first);
    if (firstKey.length >= 8) {
      const prevSentences = splitSentences(previous);
      const ref = plainKey(prevSentences[prevSentences.length - 1] ?? previous) || plainKey(previous);
      const sim = ref ? lcsLength(firstKey, ref) / Math.max(firstKey.length, ref.length) : 0;
      const tail = (k: string) => k.slice(-6);
      if (sim >= 0.8 && ref.length >= 8 && tail(firstKey) === tail(ref)) {
        if (sentences.length === 1) {
          // 整段就是一句回声 → 丢弃
          continue;
        }
        const remainder = sentences.slice(1).join('');
        const remainderMeaningful = plainKey(remainder).length;
        if (remainderMeaningful >= 10) {
          out.push(remainder);
          continue;
        }
        // 剥完只剩空壳 → 整段是回声，丢弃
        continue;
      }
    }
    out.push(current);
  }
  return out;
}

/** 短窗复述判定的窗口：向前看几段 */
const REPRISE_WINDOW = 3;
/** 复述段句数上限 */
const REPRISE_MAX_SENTENCES = 3;

/**
 * ⑤ 短窗复述删除（2026-10-18 r27-S2-01 实证）：扩写/改稿把前文段落的压缩变体
 * 整段重发——「红领巾要折三折，压在书包最上层。这是她给自己立下的规矩：……」
 * 两句都被 3 段之内的原段完整包含。判据：短段（≤3 句）的每一句（键 ≥ 6 字）
 * 都被窗口内某段的键包含（子串）→ 整段删除。首段呼应保护：候选等于首段时保留。
 */
function dropShortWindowReprise(paragraphs: string[]): string[] {
  if (paragraphs.length <= 2) return paragraphs;
  const keys = paragraphs.map(p => plainKey(p));
  const out: string[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    const current = paragraphs[i];
    if (i === 0 || keys[i].length < 12) {
      out.push(current);
      continue;
    }
    const sentences = splitSentences(current);
    if (sentences.length === 0 || sentences.length > REPRISE_MAX_SENTENCES) {
      out.push(current);
      continue;
    }
    const sentenceKeys = sentences.map(plainKey).filter(k => k.length >= 6);
    if (sentenceKeys.length === 0) {
      out.push(current);
      continue;
    }
    const allContained = sentenceKeys.every(k => {
      for (let j = Math.max(0, i - REPRISE_WINDOW); j < i; j += 1) {
        if (keys[j].includes(k)) return true;
      }
      return false;
    });
    if (allContained) continue; // 复述段：整段删除
    out.push(current);
  }
  return out;
}

/**
 * 正文去重主入口。输入是已拼接的整篇正文（段落以空行分隔）。
 * 顺序：归一化分段 → 相邻段去重 → 段内连续句折叠 → 章末段对前文去重
 * → 段首回声剥离 → 短窗复述删除。
 */
export function dedupProse(prose: string): string {
  if (!prose || !prose.trim()) return '';

  // 先归一化分段，保证段落切分稳定（与落库前 normalizeWebnovelParagraphs 一致口径）
  const normalized = normalizeWebnovelParagraphs(prose);
  if (!normalized || !normalized.trim()) return '';

  const rawParagraphs = normalized
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/u)
    .map(p => p.trim())
    .filter(Boolean);

  if (rawParagraphs.length === 0) return '';

  // ① 相邻段落完全相同 → 删除
  const dedupedAdjacent: string[] = [];
  let prevKey = '';
  for (const para of rawParagraphs) {
    const key = sentenceKey(para);
    if (key && key === prevKey) continue;
    dedupedAdjacent.push(para);
    prevKey = key;
  }

  // ② 段内连续重复句折叠
  const collapsed = dedupedAdjacent.map(collapseConsecutiveDuplicateSentences);

  // ③ 章末段对前文去重
  const dedupedEnding = dedupEndingParagraphAgainstEarlier(collapsed);

  // ④ 段首回声剥离 + ⑤ 短窗复述删除（r27-S2-01 近邻重复两形态）
  const finalParagraphs = dropShortWindowReprise(stripLeadingEchoParagraphs(dedupedEnding));

  return finalParagraphs.join('\n\n');
}
