/**
 * 方向卡规模提示：档位只认模型自标注，正文关键词不能抬分。
 */
import { describe, expect, it } from 'vitest';

import type { OutlineDirection } from '@/services/outline/types/direction';
import {
  buildDirectionScaleHint,
  buildShortStoryDirectionHint,
} from '@/services/outline/utils/direction-scale-hint';

function direction(overrides: Partial<OutlineDirection> = {}): OutlineDirection {
  return {
    id: 'direction-1',
    title: '测试方向',
    oneLiner: '一句话',
    premise: '前提',
    protagonistArc: '成长',
    coreConflict: '冲突',
    coolPointStyle: [],
    targetEmotions: [],
    riskNotes: [],
    recommendationScore: 0,
    recommendedReason: '',
    ...overrides,
  };
}

describe('buildDirectionScaleHint', () => {
  it('正文里的地图、反派、升级不会抬高承载力分', () => {
    const keywordHeavy = buildDirectionScaleHint(
      '100万-300万',
      direction({
        premise: '地图持续扩张',
        coreConflict: '反派势力争夺',
        protagonistArc: '境界升级',
        oneLiner: '悬念与关系',
      }),
    );
    const plain = buildDirectionScaleHint('100万-300万', direction());

    expect(keywordHeavy.longformCapacityScore).toBe(plain.longformCapacityScore);
    expect(keywordHeavy.longformCapacityTone).toBe('cautious');
    expect(keywordHeavy.longformCapacityScore).toBe(62);
    expect(keywordHeavy.improvementSuggestions).toEqual([]);
  });

  it('显式档位优先于推荐分', () => {
    const hint = buildDirectionScaleHint(
      '100万-300万',
      direction({
        recommendationScore: 40,
        longformCapacityTier: 'strong',
        longformGaps: ['补势力梯度'],
      }),
    );

    expect(hint.longformCapacityTone).toBe('strong');
    expect(hint.longformCapacityScore).toBe(40);
    expect(hint.improvementSuggestions).toEqual(['补势力梯度']);
    expect(hint.enhancementBrief).toContain('补势力梯度');
  });

  it('缺档位时按推荐分分档，0 分回落到待加强', () => {
    const strong = buildDirectionScaleHint(
      '100万-300万',
      direction({ recommendationScore: 90 }),
    );
    const missing = buildDirectionScaleHint('100万-300万', direction({ recommendationScore: 0 }));

    expect(strong.longformCapacityTone).toBe('strong');
    expect(strong.longformCapacityScore).toBe(90);
    expect(missing.longformCapacityTone).toBe('cautious');
    expect(missing.longformCapacityScore).toBe(62);
    expect(missing.startupPhaseRatio.endsWith('%')).toBe(true);
  });
});

describe('buildShortStoryDirectionHint', () => {
  it('返回满足 DirectionScaleHint 对象契约的短篇口径提示（空串会让 DirectionPicker 渲染崩溃）', () => {
    const hint = buildShortStoryDirectionHint('5000-2万字', direction({ recommendationScore: 90 }));

    // DirectionPicker 模板直接消费：scaleHint?.improvementSuggestions.length 对非对象值
    // （空串/数字）会 TypeError——这里钉死数组与其他字段类型
    expect(Array.isArray(hint.improvementSuggestions)).toBe(true);
    expect(typeof hint.enhancementBrief).toBe('string');
    expect(hint.enhancementBrief.length).toBeGreaterThan(0);
    expect(typeof hint.longformCapacityLabel).toBe('string');
    expect(['strong', 'medium', 'cautious']).toContain(hint.longformCapacityTone);
  });

  it('规模字段是节数合同：3 节、1 卷、开篇占比即第一节，档位文案换短篇语义', () => {
    const hint = buildShortStoryDirectionHint('5000-2万字', direction({ recommendationScore: 90 }));

    expect(hint.estimatedChapterCount).toBe(3);
    expect(hint.suggestedVolumeCount).toBe(1);
    expect(hint.estimatedChaptersPerVolume).toBe(3);
    expect(hint.startupPhaseRatio).toBe('第一节');
    expect(hint.longformCapacityLabel).toBe('短篇完读力强');
    // 补强句仍只来自模型自标注，短篇卡无补强字段时不编造
    expect(hint.improvementSuggestions).toEqual([]);
    expect(hint.enhancementBrief).toContain('开篇冲突强度');
  });

  it('长篇分支不受影响：buildDirectionScaleHint 仍是 60 章/3 卷下限口径', () => {
    const longform = buildDirectionScaleHint('100万-300万', direction());
    expect(longform.estimatedChapterCount).toBeGreaterThanOrEqual(60);
    expect(longform.suggestedVolumeCount).toBeGreaterThanOrEqual(3);
    expect(longform.longformCapacityLabel).toBe('长篇承载力待加强');
  });
});
