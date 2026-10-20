/**
 * 短篇每节字数目标（短故事一期）。
 *
 * 不走 calculateDynamicWordCount：它的"前 3 章恒 2600 字"会让 2-4 节的短篇
 * 每节都被钳死，"每 25 章一个高潮章"的周期对短篇也毫无意义。
 * 短篇的规模真源是建书时落库的 plannedWordCount / plannedChapterCount
 * （节数合同），每节目标 = 篇目标 ÷ 节数，末节收束（反转+回收+结局）上浮。
 */

/** 短篇单节下限：低于该值单节合同（CBN→CPNs→CEN）撑不起完整情绪段 */
const MIN_WORDS_PER_SECTION = 1200;
/** 末节收束上浮系数：反转引爆 + 伏笔回收 + 结局收束同节发生 */
const FINAL_SECTION_BOOST = 1.15;

export interface ShortStoryWordTargetInput {
  /** 当前节号（1 起，节即章） */
  chapterNumber: number;
  /** 节数合同（建书时的 plannedChapterCount，2-4） */
  sectionCount: number;
  /** 篇目标字数（plannedWordCount 等真源） */
  targetWords: number;
}

export function calculateShortStoryWordTarget(input: ShortStoryWordTargetInput): number {
  const sectionCount = Math.max(1, input.sectionCount);
  const targetWords = Math.max(MIN_WORDS_PER_SECTION * sectionCount, input.targetWords);
  const base = targetWords / sectionCount;
  const isFinalSection = input.chapterNumber >= sectionCount;
  const words = Math.round(isFinalSection ? base * FINAL_SECTION_BOOST : base);
  return Math.max(MIN_WORDS_PER_SECTION, words);
}
