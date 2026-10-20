/**
 * 短篇大纲设定自洽 AI 核查（r25 机制修复）。
 *
 * 背景：r25 书审的 S1/S2 全部根因在大纲层——时间线物理断裂（十年前调包的活婴
 * 被写成二十天新生儿）、人物知情链零交代（反派如何知道主角过去）、有意埋的
 * 口径矛盾无回收点。读者大纲评审两轮都点破了同类风险但输出 non-blocking，
 * 驱动不了修复；长篇的确定性 outline-reviewer 校验词面形态，测不出这类语义
 * 矛盾。本核查是短篇管线的语义防线：单次结构化调用，blocking 级 issue 由
 * 生成器带反馈重展开（短篇没有修复 agent，整体重生成即修复）。
 *
 * 可靠性口径：解析失败/调用异常 best-effort（记 warning 不阻断）——新器官
 * 单点故障不应拖死全部短篇生成；但解析成功的 blocking issue 严格执行
 * fail-closed 语义（生成器重试耗尽即弃稿）。
 */
import { robustJsonParse } from '@/utils/json-parser';
import { isTransientError } from '@/utils/ai-error-classify';
import type { ExecutableOutline } from '../types/executable-outline';
import type { ShortStoryCallText } from '../generators/short-story-generator';

export type ShortCoherenceAspect = 'timeline' | 'knowledge-chain' | 'contradiction-recycle' | 'other';

export interface ShortCoherenceIssue {
  aspect: ShortCoherenceAspect;
  severity: 'blocking' | 'major';
  description: string;
  evidence: string;
  /** 一句话可执行的修正方向（驱动定向修复：改哪个字段、怎么改） */
  suggestedFix: string;
}

export interface ShortCoherenceResult {
  issues: ShortCoherenceIssue[];
  /** 调用/解析失败时 true：issues 为空、调用方记 warning 跳过（best-effort） */
  skipped: boolean;
  rawText: string;
}

const SYSTEM_PROMPT = `你是短篇故事的设定自洽审查员。给定一份短篇大纲（JSON），只做三类语义核查，不做文笔或卖点评价：

1. timeline（时间线物理一致）：大纲内部的时间跨度、人物年龄、出生/死亡年份、事件先后是否物理可能。典型硬伤：「十年前被调包的婴儿」被设定为眼前的「新生儿」；「十年前见过的人」与「初次相识」矛盾；事件跨度与人物年龄加不上。
2. knowledge-chain（知情链闭合）：每个角色「知道的关键信息」必须有合理来源。典型硬伤：反派无交代地知道主角的秘密；两个设定为陌生人的角色却有历史交集的暗示。
3. contradiction-recycle（矛盾回收）：大纲有意埋的口径矛盾（不同角色对同一事实说法不一、证件与口供不符等）必须有明确的回收节点——哪个节、由什么动作揭穿或解释。

输出要求：
- 只输出一个 JSON 对象，禁止 markdown 代码块、禁止解释文字
- 确认自洽的维度不要输出，只报有问题的
- evidence 必须引用大纲里的原文片段（不是你的推断）
- severity：blocking=读者能一眼看穿的事实/逻辑硬伤；major=细读可察觉但可用后文补救的悬空
- suggestedFix 必须是可执行的修正方向，指明改哪个字段怎么改（如「把 premise 与分节里的『一年前』统一改为『一个月前』」），禁止写「需要修改」这类空话
- 三类都自洽时输出 {"issues": []}`;

function buildUserPrompt(outline: ExecutableOutline): string {
  const sections = (outline.chapterBlueprints ?? []).map(section => ({
    index: section.orderIndex,
    title: section.title,
    summary: section.summary,
    CBN: section.CBN,
    CPNs: section.CPNs,
    CEN: section.CEN,
    mustCover: section.mustCover,
    sceneBeats: section.sceneBeats,
  }));
  return `请核查以下短篇大纲的设定自洽性（${sections.length} 节完结）：

【故事引擎】
${JSON.stringify(outline.storyEngine, null, 2)}

【核心反转】
${JSON.stringify(outline.volumePlan[0] ? { reversal: outline.volumePlan[0].reversal, climax: outline.volumePlan[0].climax, endingHook: outline.volumePlan[0].endingHook } : {}, null, 2)}

【角色】
${JSON.stringify(outline.keyCharacters.map(c => ({ name: c.name, role: c.role, arcStart: c.arcStart, secret: c.secret, hiddenNeed: c.hiddenNeed })), null, 2)}

【伏笔】
${JSON.stringify(outline.foreshadowPlan.map(f => ({ hint: f.hint, setupChapter: f.setupChapter, payoffChapter: f.payoffChapter, payoffValue: f.payoffValue })), null, 2)}

【分节】
${JSON.stringify(sections, null, 2)}

请输出 {"issues": [{"aspect": "timeline|knowledge-chain|contradiction-recycle|other", "severity": "blocking|major", "description": "...", "evidence": "大纲原文片段", "suggestedFix": "可执行的修正方向"}]}`;
}

export async function runShortStoryCoherenceCheck(input: {
  outline: ExecutableOutline;
  callStructuredText: ShortStoryCallText;
}): Promise<ShortCoherenceResult> {
  const rawText = await input.callStructuredText(SYSTEM_PROMPT, buildUserPrompt(input.outline));
  const parsed = robustJsonParse<{ issues?: unknown }>(rawText, { expectedType: 'object' });
  if (!parsed.success || !parsed.data) {
    return { issues: [], skipped: true, rawText };
  }
  const issues: ShortCoherenceIssue[] = [];
  if (Array.isArray(parsed.data.issues)) {
    for (const item of parsed.data.issues) {
      if (typeof item !== 'object' || item === null) continue;
      const record = item as Record<string, unknown>;
      const aspect = String(record.aspect ?? 'other');
      const severity = String(record.severity ?? '');
      const description = String(record.description ?? '').trim();
      const evidence = String(record.evidence ?? '').trim();
      const suggestedFix = String(record.suggestedFix ?? '').trim();
      if (!description) continue;
      issues.push({
        aspect: (['timeline', 'knowledge-chain', 'contradiction-recycle'].includes(aspect)
          ? aspect
          : 'other') as ShortCoherenceAspect,
        severity: severity === 'blocking' ? 'blocking' : 'major',
        description,
        evidence,
        suggestedFix,
      });
    }
  }
  return { issues, skipped: false, rawText };
}

/** 瞬态错误判定透传（生成器重试策略共用） */
export function isCoherenceTransientError(error: unknown): boolean {
  return isTransientError(error);
}
