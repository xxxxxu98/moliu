/**
 * 短篇字数目标单测（短故事一期）：
 * - calculateShortStoryWordTarget：篇目标÷节数均摊、末节上浮、单节下限；
 * - resolveBatchChapterWordTarget 的 type='short' 分支：
 *   不再被 calculateDynamicWordCount 的"前 3 章恒 2600"钳死，
 *   plannedWordCount/plannedChapterCount（建书落的节数合同）是真源。
 */
import { describe, expect, it } from 'vitest';

import type { Project } from '@/types/project';
import { calculateShortStoryWordTarget } from '../shortStoryWordTarget';
import { resolveBatchChapterWordTarget } from '../batchChapterRunner';

function makeShortProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'short-p1',
    type: 'short',
    plotOutline: [
      { id: 'n1', type: 'chapter', orderIndex: 0, title: '第1章 胎记' },
      { id: 'n2', type: 'chapter', orderIndex: 1, title: '第2章 旧账' },
      { id: 'n3', type: 'chapter', orderIndex: 2, title: '第3章 对峙' },
    ] as Project['plotOutline'],
    metadata: {
      plannedChapterCount: 3,
      plannedWordCount: 12_500,
    },
    targetWordCount: 12_500,
    ...overrides,
  } as unknown as Project;
}

describe('calculateShortStoryWordTarget', () => {
  it('均摊篇目标，末节上浮 15%', () => {
    const input = { sectionCount: 3, targetWords: 12_000 };
    // 均摊 4000；末节 4000×1.15=4600
    expect(calculateShortStoryWordTarget({ ...input, chapterNumber: 1 })).toBe(4000);
    expect(calculateShortStoryWordTarget({ ...input, chapterNumber: 2 })).toBe(4000);
    expect(calculateShortStoryWordTarget({ ...input, chapterNumber: 3 })).toBe(4600);
  });

  it('篇目标过低时按单节下限撑起（保证节内合同可履行）', () => {
    // 3000 字 2 节 → 均摊 1500，高于 1200 下限不受影响
    expect(
      calculateShortStoryWordTarget({ chapterNumber: 1, sectionCount: 2, targetWords: 3000 })
    ).toBe(1500);
    // 异常低的输入被抬到下限
    expect(
      calculateShortStoryWordTarget({ chapterNumber: 1, sectionCount: 4, targetWords: 1000 })
    ).toBe(1200);
  });
});

describe('resolveBatchChapterWordTarget 短篇分支', () => {
  it('按 plannedWordCount/plannedChapterCount 计算而非黄金三章钳制', () => {
    const project = makeShortProject();
    // 长篇口径第 1 章恒 2600；短篇应为 12500÷3≈4167
    const first = resolveBatchChapterWordTarget(project, 1, 3000);
    expect(first).toBe(4167);
    // 末节上浮
    const final = resolveBatchChapterWordTarget(project, 3, 3000);
    expect(final).toBe(Math.round((12_500 / 3) * 1.15));
  });

  it('plannedWordCount 缺失时回退 targetWordCount，再回退节数×4000', () => {
    const noPlanned = makeShortProject({
      metadata: { plannedChapterCount: 3 },
      targetWordCount: 9000,
    } as Partial<Project>);
    expect(resolveBatchChapterWordTarget(noPlanned, 1, 3000)).toBe(3000);

    const bare = makeShortProject({
      metadata: undefined,
      targetWordCount: undefined,
    } as Partial<Project>);
    // 3 节 × 4000 兜底 → 均摊 4000
    expect(resolveBatchChapterWordTarget(bare, 1, 3000)).toBe(4000);
  });

  it('长篇（type 缺省）仍走 calculateDynamicWordCount，行为不变', () => {
    const project = makeShortProject({ type: undefined } as Partial<Project>);
    // 黄金三章：第 1 章恒 2600（与 batchChapterRunner.test 口径一致）
    expect(resolveBatchChapterWordTarget(project, 1, 800)).toBe(2600);
  });
});
