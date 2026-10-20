/**
 * 短篇大纲轻量校验（短故事一期）。
 *
 * 长篇的 inspectOutlineCompleteness 把 50 章蓝图 / 10 角色 / 10 伏笔写进策略
 * （outlineCompleteness.ts），短篇走这里：校验节数合同、反转与伏笔闭环。
 * blocker 判定 fail-closed：任何一条不过，outline 不得进入应用链路。
 */
import type { ExecutableOutline } from '../types/executable-outline';

export interface ShortStoryCompleteness {
  canApply: boolean;
  blockers: string[];
  warnings: string[];
}

function nonEmpty(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 中文 2-gram 集合（伏笔回收证据句的词面对应检测用） */
function bigrams(text: string): Set<string> {
  const chars = [...text.matchAll(/[\u4e00-\u9fff]/gu)].map(match => match[0]).join('');
  const terms = new Set<string>();
  for (let i = 0; i < chars.length - 1; i += 1) {
    terms.add(chars.slice(i, i + 2));
  }
  return terms;
}

export function inspectShortStoryOutline(
  outline: ExecutableOutline,
  expectedSections: number,
): ShortStoryCompleteness {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const blueprints = outline.chapterBlueprints ?? [];

  if (!nonEmpty(outline.title)) blockers.push('missing-title: 故事标题缺失');
  if (!nonEmpty(outline.oneLiner)) blockers.push('missing-one-liner: 一句话卖点缺失');
  if (!nonEmpty(outline.premise)) blockers.push('missing-premise: 故事前提缺失');
  if (!nonEmpty(outline.storyEngine.coreConflict)) {
    blockers.push('missing-core-conflict: 核心冲突缺失');
  }

  if (blueprints.length !== expectedSections) {
    blockers.push(
      `section-count: 节数 ${blueprints.length} 与规划 ${expectedSections} 不一致（节数由目标字数锁定，AI 不可增删）`,
    );
  }

  blueprints.forEach((section, i) => {
    const label = `第${section.orderIndex ?? i + 1}节`;
    if (!nonEmpty(section.CBN)) blockers.push(`${label} CBN 缺失（开篇冲突场面对短篇是硬要求）`);
    if (!nonEmpty(section.CEN)) blockers.push(`${label} CEN 缺失（节尾钩子收口）`);
    if (!nonEmpty(section.title)) blockers.push(`${label} 标题缺失`);
    if (!section.mustCover || section.mustCover.length < 2) {
      blockers.push(`${label} mustCover 少于 2 条（节合同无履约清单）`);
    }
    if (!section.CPNs || section.CPNs.length < 1) {
      blockers.push(`${label} CPNs 为空（节内无过程节点）`);
    }
    // r25 实证：收束节 CPNs 塞 6 条大事件 → 正文 4900 字写不完 → 概叙快进、
    // 读者分崩到 66。每节事件密度是短篇节奏的硬约束（末节收束事件必须有场面）。
    if (section.CPNs && section.CPNs.length > 4) {
      blockers.push(
        `${label} CPNs 超过 4 条（${section.CPNs.length} 条）——单节写不完会退化成概叙快进，必须并场或拆节`,
      );
    }
    if (!nonEmpty(section.hookType)) warnings.push(`${label} hookType 缺失，将退回默认钩子`);
    // r25 实证：节拍密度不足的节正文必是流水账，升为 blocker
    if (!section.sceneBeats || section.sceneBeats.length < 3) {
      blockers.push(`${label} sceneBeats 少于 3 个（节拍密度是短篇命门，建议 4-6 个）`);
    }
    if (!nonEmpty(section.hookText)) warnings.push(`${label} hookText 缺失（节尾钩子文案）`);
  });

  // 反转是短篇的签约命门：卷级 reversal 必须有，且不能只是套话
  const volume = outline.volumePlan[0];
  if (!volume || !nonEmpty(volume.reversal)) {
    blockers.push('missing-reversal: 核心反转缺失（短篇必须有显式反转设计）');
  }

  // 伏笔闭环：至少 1 条有 setup/payoff 章号且 payoff 落在节数范围内的伏笔
  const sectionCount = blueprints.length;
  const validForeshadows = outline.foreshadowPlan.filter(
    foreshadow =>
      nonEmpty(foreshadow.hint) &&
      foreshadow.payoffChapter !== null &&
      foreshadow.payoffChapter !== undefined &&
      foreshadow.payoffChapter >= 1 &&
      (sectionCount === 0 || foreshadow.payoffChapter <= sectionCount),
  );
  if (validForeshadows.length < 1) {
    blockers.push('missing-foreshadow: 反转伏笔缺失或 payoff 节号越界（反转必须有可回查的铺垫）');
  } else if (validForeshadows.some(foreshadow => foreshadow.setupChapter === null || foreshadow.setupChapter === undefined)) {
    warnings.push('foreshadow-setup: 部分伏笔缺 setup 节号，铺垫位置将由写作侧按节推断');
  }

  // 伏笔回收证据句（r25 实证：唯一的判官未认定回收——payoff 节 mustCover 只写
  // "真相大白"类泛句，与伏笔细节无词面对应）：payoff 节 mustCover 与 hint 的
  // 2-gram 共现 ≥2 才算有可指认的回收动作。warning 级（模型换措辞是合法的），
  // 语义兜底归 runShortStoryCoherenceCheck。
  for (const foreshadow of validForeshadows) {
    const payoffSection = blueprints.find(
      section => section.orderIndex === foreshadow.payoffChapter,
    );
    if (!payoffSection?.mustCover?.length) continue;
    const hintTerms = bigrams(foreshadow.hint);
    const payoffText = payoffSection.mustCover.join('；');
    const overlap = [...hintTerms].filter(term => payoffText.includes(term)).length;
    if (overlap < 2) {
      warnings.push(
        `foreshadow-evidence: 伏笔「${foreshadow.hint.slice(0, 14)}…」的 payoff 节 mustCover 缺少与伏笔细节对应的回收动作（2-gram 共现 ${overlap} < 2）`,
      );
    }
  }

  // 角色底线：主角 + 至少一个对手/张力来源
  const roles = new Set(outline.keyCharacters.map(character => character.role));
  if (!roles.has('protagonist') || outline.keyCharacters.length < 2) {
    blockers.push('characters: 角色少于 2 个或缺主角（短篇至少主角+对手）');
  }

  return { canApply: blockers.length === 0, blockers, warnings };
}
