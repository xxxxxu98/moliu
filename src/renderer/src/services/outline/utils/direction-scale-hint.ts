/**
 * 方向卡的规模提示。
 * 承载力档位只认模型自标注；缺档位时用推荐分分档，不扫描正文关键词。
 */
import type { OutlineDirection } from '@/services/outline/types/direction';
import { buildWordCountBreakdown } from '@/services/outline/utils';
import { buildShortStoryScale } from '@/services/outline/utils/short-story-scale';

export type DirectionCapacityTone = 'strong' | 'medium' | 'cautious';

export interface DirectionScaleHint {
  targetWordCountLabel: string;
  estimatedChapterCount: number;
  suggestedVolumeCount: number;
  estimatedChaptersPerVolume: number;
  startupPhaseRatio: string;
  longformCapacityScore: number;
  longformCapacityLabel: string;
  longformCapacityTone: DirectionCapacityTone;
  improvementSuggestions: string[];
  enhancementBrief: string;
}

const TONE_LABEL: Record<DirectionCapacityTone, string> = {
  strong: '长篇承载力强',
  medium: '长篇承载力稳',
  cautious: '长篇承载力待加强',
};

/** 短篇口径的档位文案：方向卡同一位置显示，语义换成完读力 */
const SHORT_TONE_LABEL: Record<DirectionCapacityTone, string> = {
  strong: '短篇完读力强',
  medium: '短篇完读力稳',
  cautious: '短篇节奏待收紧',
};

/** 模型没写档位时，用它已经给出的推荐分分档。0 分视为未标注。 */
function tierFromRecommendationScore(score: number): DirectionCapacityTone {
  if (score >= 88) return 'strong';
  if (score >= 76) return 'medium';
  return 'cautious';
}

/** 档位与评分推导（长/短篇共用）：自标注档位优先，缺省按推荐分分档 */
function resolveToneAndScore(direction: OutlineDirection): {
  tone: DirectionCapacityTone;
  score: number;
} {
  const tone = direction.longformCapacityTier ?? tierFromRecommendationScore(direction.recommendationScore);
  const score = direction.recommendationScore > 0
    ? Math.min(100, Math.round(direction.recommendationScore))
    : tone === 'strong'
      ? 90
      : tone === 'medium'
        ? 78
        : 62;
  return { tone, score };
}

/** 补强句只来自模型写的「长篇补强」，没有就不编。 */
function resolveImprovementSuggestions(direction: OutlineDirection): string[] {
  return (direction.longformGaps ?? []).slice(0, 3);
}

function buildEnhancementBrief(suggestions: string[], fallback: string): string {
  return suggestions.length
    ? `请在保持当前方向核心卖点不变的前提下，重点补强：${suggestions.join('；')}。`
    : fallback;
}

/**
 * 把方向卡和字数区间收成卡片上的规模提示。
 * 用模型自标注的档位和补强短语生成方向卡规模提示。
 * 没有档位时按推荐分分档，不扫描方向正文。
 */
export function buildDirectionScaleHint(
  wordCountRange: string,
  direction: OutlineDirection,
): DirectionScaleHint {
  const breakdown = buildWordCountBreakdown(wordCountRange);
  const { tone, score } = resolveToneAndScore(direction);
  const improvementSuggestions = resolveImprovementSuggestions(direction);

  return {
    targetWordCountLabel: wordCountRange,
    estimatedChapterCount: breakdown.estimatedChapterCount,
    suggestedVolumeCount: breakdown.suggestedVolumeCount,
    estimatedChaptersPerVolume: breakdown.estimatedChaptersPerVolume,
    startupPhaseRatio: breakdown.startupPhaseRatio,
    longformCapacityScore: score,
    longformCapacityLabel: TONE_LABEL[tone],
    longformCapacityTone: tone,
    improvementSuggestions,
    enhancementBrief: buildEnhancementBrief(
      improvementSuggestions,
      '请在保持当前方向核心卖点不变的前提下，进一步放大长线升级空间与冲突层次。',
    ),
  };
}

/**
 * 短篇方向卡的规模提示（短故事一期）：与长篇同构（DirectionPicker 模板直接
 * 消费该对象，不能是空串/undefined——`scaleHint?.improvementSuggestions.length`
 * 对空串会 TypeError，undefined 会连「增强方向」按钮一起隐藏）。
 * 规模字段换成节数合同：N 节、1 卷、开篇占比即第一节。
 */
export function buildShortStoryDirectionHint(
  wordCountRange: string,
  direction: OutlineDirection,
): DirectionScaleHint {
  const scale = buildShortStoryScale(wordCountRange);
  const { tone, score } = resolveToneAndScore(direction);
  const improvementSuggestions = resolveImprovementSuggestions(direction);

  return {
    targetWordCountLabel: wordCountRange,
    estimatedChapterCount: scale.sectionCount,
    suggestedVolumeCount: 1,
    estimatedChaptersPerVolume: scale.sectionCount,
    startupPhaseRatio: '第一节',
    longformCapacityScore: score,
    longformCapacityLabel: SHORT_TONE_LABEL[tone],
    longformCapacityTone: tone,
    improvementSuggestions,
    enhancementBrief: buildEnhancementBrief(
      improvementSuggestions,
      '请在保持当前方向核心卖点不变的前提下，重点强化开篇冲突强度、情绪钩子与反转落差。',
    ),
  };
}
