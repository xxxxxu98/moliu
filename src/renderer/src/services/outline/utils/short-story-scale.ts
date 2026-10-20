/**
 * 短篇规模换算（短故事一期）。
 *
 * 长篇的 buildWordCountBreakdown 带 60 章/3 卷硬下限（outline/utils.ts），
 * "1万-3万字"传进去会被顶爆成 60 章；短篇不走那条链，节数与每节基准字数
 * 由这里确定性给出，AI 只负责在固定节数内填内容，不把规模决策交给模型。
 */

/** 短篇目标字数缺省区间（番茄短故事主流完读区间） */
export const SHORT_STORY_DEFAULT_WORD_RANGE = '5000-2万字';

/**
 * 短篇字数档位（选题看板篇幅=短篇完结时显示）。每个档位的节数由
 * shortStorySectionCount(区间中点) 推导，与写作侧节数合同同源——
 * 档位 label 直接标出节数，用户选档位即知道会被切成几节。
 */
export const SHORT_STORY_WORD_COUNT_OPTIONS: { label: string; value: string }[] = [
  { label: '3000-8000字（约2节）', value: '3000-8000字' },
  { label: '5000-2万字（约3节）', value: SHORT_STORY_DEFAULT_WORD_RANGE },
  { label: '1.5万-3万字（约4节）', value: '1.5万-3万字' },
];

/** 短篇目标字数绝对边界：低于/高于该区间按边界钳制 */
export const SHORT_STORY_MIN_WORDS = 3000;
export const SHORT_STORY_MAX_WORDS = 30000;

export interface ShortStoryScale {
  minWords: number;
  maxWords: number;
  /** 规划目标字数：区间中点，钳在短篇边界内 */
  targetWords: number;
  /** 节数（2-4，确定性规则，AI 不可改） */
  sectionCount: 2 | 3 | 4;
  /** 每节基准字数：目标 ÷ 节数（写作侧末节允许上浮，这里只给均摊值） */
  wordsPerSection: number;
}

/**
 * 解析短篇字数区间标签。兼容三种形态：
 * "5000-2万字" / "1万-3万字"（WORD_COUNT_OPTIONS 的 value）/ "3000-30000字"。
 * 万级单位只认"万"，两端可独立带单位。解析失败返回 null，由调用方走缺省。
 */
export function parseShortStoryWordRange(
  wordCountRange: string | undefined | null,
): { min: number; max: number } | null {
  if (!wordCountRange) return null;
  const match = wordCountRange.match(
    /(\d+(?:\.\d+)?)\s*(万?)\s*[-–—~至到]\s*(\d+(?:\.\d+)?)\s*(万?)/u,
  );
  if (!match) return null;
  const toWords = (value: string, unit: string): number =>
    Math.round(Number(value) * (unit === '万' ? 10_000 : 1));
  const min = toWords(match[1], match[2]);
  const max = toWords(match[3], match[4]);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) return null;
  return { min, max };
}

/**
 * 节数规则：≤8000 字 2 节，≤20000 字 3 节，其余 4 节。
 * 短篇单节承担一个完整情绪段（压抑蓄力 / 升级对抗 / 反转宣泄），节太少每节
 * 过长失去节奏控制，节太多每节不足 3000 字撑不起单节合同。
 */
export function shortStorySectionCount(targetWords: number): 2 | 3 | 4 {
  if (targetWords <= 8000) return 2;
  if (targetWords <= 20000) return 3;
  return 4;
}

export function buildShortStoryScale(wordCountRange?: string | null): ShortStoryScale {
  const parsed = parseShortStoryWordRange(wordCountRange);
  // 两端都钳进短篇边界：长篇区间（如"20万-30万字"）误入短篇管线时按上边界收敛，
  // 不让 60 章规模的字数目标混进 2-4 节的合同
  const clampToShort = (value: number): number =>
    Math.min(Math.max(value, SHORT_STORY_MIN_WORDS), SHORT_STORY_MAX_WORDS);
  const minWords = clampToShort(parsed?.min ?? 5000);
  const maxWords = Math.max(clampToShort(parsed?.max ?? 20_000), minWords);
  const targetWords = Math.min(
    Math.max(Math.round((minWords + maxWords) / 2), SHORT_STORY_MIN_WORDS),
    SHORT_STORY_MAX_WORDS,
  );
  const sectionCount = shortStorySectionCount(targetWords);
  return {
    minWords,
    maxWords,
    targetWords,
    sectionCount,
    wordsPerSection: Math.round(targetWords / sectionCount),
  };
}
