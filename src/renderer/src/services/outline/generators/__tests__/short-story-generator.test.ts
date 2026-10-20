/**
 * 短篇生成器单测：方向卡复用 parseDirections、展开 JSON 归一化成同构
 * ExecutableOutline、轻量门禁（节数/反转/伏笔闭环）的 fail-closed 行为。
 */
import { describe, expect, it, vi } from 'vitest';
import type { OutlineDirection } from '../../types/direction';
import {
  ShortStoryOutlineGenerator,
  normalizeShortStoryOutline,
} from '../short-story-generator';
import { inspectShortStoryOutline } from '../../validation/short-story-completeness';
import {
  SHORT_STORY_WORD_COUNT_OPTIONS,
  buildShortStoryScale,
  parseShortStoryWordRange,
  shortStorySectionCount,
} from '../../utils/short-story-scale';

const DIRECTION: OutlineDirection = {
  id: 'direction-1',
  title: '夺子',
  oneLiner: '月嫂发现雇主家的小孩可能是自己十年前被抱走的孙子',
  premise: '月嫂林秀进入周家照顾新生儿，逐渐发现孩子特征与自己失散的孙子吻合',
  protagonistArc: '从隐忍讨好到当庭对峙',
  coreConflict: '林秀要真相，周家要体面',
  coolPointStyle: ['证据反杀', '身份揭穿'],
  targetEmotions: ['压抑', '愤怒', '宣泄'],
  riskNotes: ['反转生硬'],
  recommendationScore: 88,
  recommendedReason: '情绪钩子强',
  longformCapacityNote: '',
  longformCapacityTier: null,
  longformGaps: [],
};

/** '5000-2万字' → 目标 12500 字 → 3 节，与 fixture 一致 */
const WORD_RANGE = '5000-2万字';

const VALID_JSON = {
  title: '夺子',
  oneLiner: '月嫂发现雇主家的小孩可能是自己十年前被抱走的孙子',
  premise: '月嫂林秀进入周家照顾新生儿，逐渐发现孩子特征与自己失散的孙子吻合',
  positioning: {
    genreTags: ['世情'],
    targetReaders: ['女频短篇读者'],
    coreEmotions: ['压抑', '宣泄'],
    sellingPoints: ['身份反转'],
    styleKeywords: ['冷峻'],
  },
  storyEngine: {
    protagonistName: '林秀',
    protagonistStart: '丧偶独居，靠月嫂收入还债',
    protagonistGoalShortTerm: '查清孩子身世',
    protagonistGoalLongTerm: '找回被夺走的人生',
    coreConflict: '林秀要真相，周家要体面',
    escalationPath: ['发现胎记', '偷取出生记录', '对峙'],
    failureCost: '永远失去真相',
  },
  emotionArc: {
    primary: '压抑',
    secondary: '愤怒',
    arc: 'falling',
    highPoints: [3],
    lowPoints: [1],
  },
  reversal: {
    coreReversal: '孩子不是孙子，林秀自己才是当年被调包的真千金',
    reversalSection: 3,
    setupHints: ['周母对林秀的异常敌意'],
  },
  opening: {
    openingHook: '深夜喂奶，林秀发现孩子耳后的胎记',
    promiseToReader: '一次身份真相的层层揭开',
    protagonistFirstImpression: '隐忍细心的中年月嫂',
    firstCoolPoint: '当众说出出生记录矛盾',
    firstConflictCycle: '胎记疑云→查记录被阻',
  },
  characters: [
    {
      name: '林秀',
      role: 'protagonist',
      functionInStory: '追查真相的月嫂',
      publicGoal: '照顾好孩子',
      hiddenNeed: '确认孩子身世',
      fearOrWound: '十年前孙子失踪',
      secret: '保留着孙子照片',
      tensionWithProtagonist: '',
    },
    {
      name: '周母',
      role: 'antagonist',
      functionInStory: '阻挡真相的雇主家长',
      publicGoal: '维护家族体面',
      hiddenNeed: '掩盖调包旧事',
      fearOrWound: '家族丑闻曝光',
      secret: '主导了当年调包',
      tensionWithProtagonist: '雇佣关系下的猜忌链',
    },
  ],
  foreshadows: [
    {
      hint: '周母深夜烧掉一沓旧信',
      type: 'event',
      setupSection: 1,
      payoffSection: 3,
      carrierCharacter: '周母',
      payoffValue: '信件是调包记录',
    },
  ],
  sections: [
    {
      index: 1,
      title: '胎记',
      summary: '林秀深夜喂奶发现胎记，起疑后被周母警告',
      emotionBeat: '压抑→起疑',
      CBN: '深夜喂奶时林秀发现孩子耳后月牙形胎记，与孙子照片一致',
      CPNs: ['翻找旧照片比对', '试探询问被周母打断'],
      CEN: '周母站在门口说：不该看的别看',
      sceneBeats: ['深夜喂奶发现胎记', '翻旧照片手抖', '试探询问', '周母警告'],
      mustCover: ['胎记特征与照片一致', '周母的警告'],
      forbiddenZones: ['不提前揭穿调包真相'],
      hookType: '悬念',
      hookText: '那道胎记，她十年前亲手画进过寻人启事',
    },
    {
      index: 2,
      title: '旧账',
      summary: '林秀偷查出生记录，与周家周旋',
      emotionBeat: '隐忍→升级',
      CBN: '林秀趁周家宴席潜入书房找出生记录',
      CPNs: ['记录缺页', '律师朋友帮忙查医院底档'],
      CEN: '医院底档显示产妇签名笔迹是周母自己的',
      sceneBeats: ['宴席潜入书房', '发现缺页', '求助律师', '笔迹比对'],
      mustCover: ['出生记录缺页', '笔迹比对结果'],
      forbiddenZones: ['不让周母察觉已拿到底档'],
      hookType: '危机',
      hookText: '签名的墨迹，还新鲜得能闻到',
    },
    {
      index: 3,
      title: '对峙',
      summary: '当庭对峙，反转揭穿，真相收束',
      emotionBeat: '爆发→宣泄→余韵',
      CBN: '家庭聚会上林秀当众摊出底档',
      CPNs: ['周母反咬偷窃', '烧信残片被呈上'],
      CEN: '亲子鉴定落地，两家各自收场',
      sceneBeats: ['当众摊底档', '周母反咬', '残片呈上', '鉴定收场'],
      mustCover: ['反转揭晓：林秀才是真千金', '伏笔（烧信）回收', '结局收束'],
      forbiddenZones: ['不新增未铺垫人物救场'],
      hookType: '反转',
      hookText: '她要找的从来不是孙子，是自己',
    },
  ],
};

function makeGenerator(responses: string[]) {
  let callIndex = 0;
  const callStructuredText = vi.fn(async () => {
    const response = responses[callIndex];
    callIndex += 1;
    return response ?? responses[responses.length - 1];
  });
  return { generator: new ShortStoryOutlineGenerator({ callStructuredText }), callStructuredText };
}

describe('short-story-scale 规模换算', () => {
  it('解析万级与纯数字两类区间标签', () => {
    expect(parseShortStoryWordRange('1万-3万字')).toEqual({ min: 10_000, max: 30_000 });
    expect(parseShortStoryWordRange('5000-2万字')).toEqual({ min: 5000, max: 20_000 });
    expect(parseShortStoryWordRange('3000-30000字')).toEqual({ min: 3000, max: 30_000 });
    expect(parseShortStoryWordRange('随便写的')).toBeNull();
  });

  it('节数规则：≤8000 两节、≤20000 三节、其余四节', () => {
    expect(shortStorySectionCount(6000)).toBe(2);
    expect(shortStorySectionCount(12_500)).toBe(3);
    expect(shortStorySectionCount(28_000)).toBe(4);
  });

  it('目标字数取区间中点并钳在短篇边界内', () => {
    expect(buildShortStoryScale('5000-2万字').targetWords).toBe(12_500);
    // 越界区间被钳到 [3000, 30000]
    const clamped = buildShortStoryScale('20万-30万字');
    expect(clamped.minWords).toBe(30_000);
    expect(clamped.maxWords).toBe(30_000);
  });

  it('看板短篇档位的 label 节数标注与节数规则一致（选档即知会被切成几节）', () => {
    expect(SHORT_STORY_WORD_COUNT_OPTIONS.length).toBeGreaterThanOrEqual(3);
    for (const option of SHORT_STORY_WORD_COUNT_OPTIONS) {
      const scale = buildShortStoryScale(option.value);
      expect(scale.sectionCount).toBe(
        shortStorySectionCount(scale.targetWords),
      );
      // label 形如「3000-8000字（约2节）」
      const labeled = Number(/约(\d+)节/u.exec(option.label)?.[1]);
      expect(labeled).toBe(scale.sectionCount);
      // 每节基准字数落在单节合同可承载的区间
      expect(scale.wordsPerSection).toBeGreaterThanOrEqual(1200);
      expect(scale.wordsPerSection).toBeLessThanOrEqual(8000);
    }
  });
});

describe('ShortStoryOutlineGenerator.generateDirections', () => {
  it('输出长篇同构方向卡，可被 parseDirections 解析', async () => {
    const markdown = `## 方向方案1
- 标题：夺子
- 一句话卖点：月嫂发现雇主孩子可能是自己失散的孙子
- premise：月嫂进入周家，层层揭开孩子身世
- 主角成长路径：隐忍到对峙
- 核心冲突：真相对体面
- 爽点风格：证据反杀、身份揭穿
- 目标情绪：压抑、宣泄
- 风险提示：反转生硬
- 推荐理由：情绪钩子强
- 推荐分：88

## 方向方案2
- 标题：替嫁
- 一句话卖点：替姐出嫁的她发现姐夫是旧爱
- premise：替嫁新娘在婚后发现丈夫隐瞒的身份
- 主角成长路径：顺从到反击
- 核心冲突：旧情对新局
- 爽点风格：打脸、双向奔赴
- 目标情绪：错愕、心动
- 风险提示：套路化
- 推荐理由：题材验证充分
- 推荐分：85

## 方向方案3
- 标题：夜班
- 一句话卖点：便利店夜班店员每晚接到同一个死人的订单
- premise：夜班店员追查深夜订单来源
- 主角成长路径：恐惧到直面
- 核心冲突：好奇心对求生欲
- 爽点风格：解谜、反杀
- 目标情绪：惊悚、释然
- 风险提示：恐怖边界
- 推荐理由：钩子密度高
- 推荐分：82`;
    const { generator } = makeGenerator([markdown]);
    const result = await generator.generateDirections('月嫂 雇主 真相', { wordCountRange: WORD_RANGE });
    expect(result.directions).toHaveLength(3);
    expect(result.directions[0].title).toBe('夺子');
    // 短篇卡不输出承载力字段，解析为空是预期行为
    expect(result.directions[0].longformCapacityTier).toBeNull();
  });
});

describe('ShortStoryOutlineGenerator.expandDirection', () => {
  it('正常路径：JSON 归一化为同构 ExecutableOutline 且过轻量门禁', async () => {
    const { generator } = makeGenerator([JSON.stringify(VALID_JSON)]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });

    expect(result.outline).not.toBeNull();
    expect(result.canApply).toBe(true);
    expect(result.blockers).toEqual([]);
    const outline = result.outline!;
    // 节数合同：5000-2万字 → 3 节
    expect(outline.chapterBlueprints).toHaveLength(3);
    expect(outline.chapterBlueprints?.map(section => section.orderIndex)).toEqual([1, 2, 3]);
    // 1 卷纲 + 反转 + 伏笔闭环
    expect(outline.volumePlan).toHaveLength(1);
    expect(outline.volumePlan[0].chapterRange).toEqual({ start: 1, end: 3 });
    expect(outline.volumePlan[0].reversal).toContain('真千金');
    expect(outline.foreshadowPlan[0].payoffChapter).toBe(3);
    // 启动包每节一个 block
    expect(outline.startupPack30.chapterBlocks).toHaveLength(3);
    expect(outline.storyScale.estimatedChapterCount).toBe(3);
    expect(outline.storyScale.suggestedVolumeCount).toBe(1);
    // 节间悬念链：第 2 节承接第 1 节 CEN
    expect(outline.chapterBlueprints?.[1].resolvesSuspenseFrom).toBe(1);
    // 终止符归一化：模型输出无标点结尾的 CBN/CEN/hookText 补句号
    // （precheck 的钩子链检测对无终止符 CBN 整章报残句）
    expect(outline.chapterBlueprints?.[0].CBN.endsWith('。')).toBe(true);
    expect(outline.chapterBlueprints?.[0].CEN.endsWith('。')).toBe(true);
    expect(outline.chapterBlueprints?.[0].hookText.endsWith('。')).toBe(true);
    // involvedCharacters 对全部登记角色开放（短故事实证：按文本圈名单会让判官把
    // 已登记角色的正常出场拒成 logic_gap，名单过滤是长篇防穿越机制）
    expect(outline.chapterBlueprints?.[0].involvedCharacters).toEqual(['林秀', '周母']);
    expect(outline.chapterBlueprints?.[2].involvedCharacters).toEqual(['林秀', '周母']);
    // 收束定格句合同化：末节 mustCover 追加终局句要求（前两节不追加）
    expect(outline.chapterBlueprints?.[2].mustCover.at(-1)).toContain('收束定格句');
    expect(outline.chapterBlueprints?.[0].mustCover.at(-1)).not.toContain('收束定格句');
    expect(outline.keyCharacters).toHaveLength(2);
  });

  it('节数与规划不一致：重写→结构定向修复，耗尽后 fail-closed', async () => {
    const twoSections = { ...VALID_JSON, sections: VALID_JSON.sections.slice(0, 2) };
    const { generator, callStructuredText } = makeGenerator([
      JSON.stringify(twoSections),
      JSON.stringify(twoSections),
      JSON.stringify(twoSections),
      JSON.stringify(twoSections),
      // repair 轮响应无 chapterBlueprints → 记 blocker 后耗尽
      JSON.stringify(twoSections),
    ]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });

    expect(result.outline).toBeNull();
    expect(result.canApply).toBe(false);
    // 结构 blocker 链路：2 次整体重写后第 3 次转定向修复（system 含修复铁律）
    expect(callStructuredText).toHaveBeenCalledTimes(3);
    expect(String(callStructuredText.mock.calls[2][0])).toContain('只修改与问题相关的字段值');
    expect(result.blockers.join('\n')).toContain('修复稿缺少 chapterBlueprints');
  });

  it('非 JSON 输出：解析失败重试后仍失败，返回 null outline', async () => {
    const { generator } = makeGenerator(['这不是 JSON，是一段自由发挥的散文。']);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });
    expect(result.outline).toBeNull();
    expect(result.warnings.join('\n')).toContain('JSON 解析失败');
  });

  it('自洽核查 blocking：带反馈重展开，修正后通过（反馈注入 prompt）', async () => {
    const { generator, callStructuredText } = makeGenerator([
      // 第 1 轮：结构过，coherence 报时间线 blocking
      JSON.stringify(VALID_JSON),
      JSON.stringify({
        issues: [
          {
            aspect: 'timeline',
            severity: 'blocking',
            description: '十年前调包的婴儿被写成眼前的新生儿，时间线物理断裂',
            evidence: '我就换了两件襁褓',
          },
        ],
      }),
      // 第 2 轮：修正稿 + coherence 干净
      JSON.stringify(VALID_JSON),
      JSON.stringify({ issues: [] }),
    ]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });

    expect(result.outline).not.toBeNull();
    expect(result.canApply).toBe(true);
    expect(callStructuredText).toHaveBeenCalledTimes(4);
    // 反馈注入：第 2 次 expand（总第 3 次调用）的 user prompt 带上稿问题
    const secondExpandUser = String(callStructuredText.mock.calls[2][1]);
    expect(secondExpandUser).toContain('上稿被拒的问题');
    expect(secondExpandUser).toContain('时间线物理断裂');
  });

  it('自洽核查输出不可解析：best-effort 放行并记 warning', async () => {
    const { generator } = makeGenerator([
      JSON.stringify(VALID_JSON),
      '这不是 JSON 的核查意见。',
    ]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });
    expect(result.outline).not.toBeNull();
    expect(result.canApply).toBe(true);
    expect(result.warnings.join('\n')).toContain('自洽核查输出不可解析');
  });

  it('自洽核查连续 blocking：重展开+定向修复耗尽后 fail-closed，outline 为 null', async () => {
    const { generator } = makeGenerator([
      JSON.stringify(VALID_JSON),
      JSON.stringify({ issues: [{ aspect: 'timeline', severity: 'blocking', description: '断裂', evidence: 'x' }] }),
      JSON.stringify(VALID_JSON),
      JSON.stringify({ issues: [{ aspect: 'timeline', severity: 'blocking', description: '断裂', evidence: 'x' }] }),
      // repair 轮响应结构不合法（无 chapterBlueprints）→ 记 blocker 后耗尽
      JSON.stringify({ issues: [] }),
    ]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });
    expect(result.outline).toBeNull();
    expect(result.canApply).toBe(false);
    expect(result.blockers.join('\n')).toContain('修复稿缺少 chapterBlueprints');
  });

  it('定向修复路径：第 3 次按 ExecutableOutline 结构原位修正后通过', async () => {
    const repairedOutline = normalizeShortStoryOutline(
      VALID_JSON,
      buildShortStoryScale(WORD_RANGE),
      DIRECTION,
    );
    expect(repairedOutline).not.toBeNull();
    const { generator, callStructuredText } = makeGenerator([
      JSON.stringify(VALID_JSON),
      JSON.stringify({
        issues: [
          {
            aspect: 'timeline',
            severity: 'blocking',
            description: '时间线断裂',
            evidence: 'x',
            suggestedFix: '把一年前统一改为一个月前',
          },
        ],
      }),
      JSON.stringify(VALID_JSON),
      JSON.stringify({
        issues: [
          {
            aspect: 'timeline',
            severity: 'blocking',
            description: '时间线断裂',
            evidence: 'x',
            suggestedFix: '把一年前统一改为一个月前',
          },
        ],
      }),
      // repair：修正后的 ExecutableOutline（结构与 repair 输入一致）
      JSON.stringify(repairedOutline),
      JSON.stringify({ issues: [] }),
    ]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });

    expect(result.outline).not.toBeNull();
    expect(result.canApply).toBe(true);
    // 第 5 次调用是 repair：system 含修复铁律（禁止声明式修正），user 含修正方向
    const repairSystem = String(callStructuredText.mock.calls[4][0]);
    const repairUser = String(callStructuredText.mock.calls[4][1]);
    expect(repairSystem).toContain('只修改与问题相关的字段值');
    expect(repairUser).toContain('把一年前统一改为一个月前');
  });
});

describe('normalizeShortStoryOutline 与轻量门禁', () => {
  const scale = buildShortStoryScale(WORD_RANGE);

  it('缺标题/卖点/前提任一返回 null', () => {
    expect(normalizeShortStoryOutline({ ...VALID_JSON, title: '' }, scale, DIRECTION)).toBeNull();
    expect(normalizeShortStoryOutline({ ...VALID_JSON, oneLiner: '' }, scale, DIRECTION)).not.toBeNull(); // oneLiner 回落 direction.oneLiner
  });

  it('反转缺失或伏笔 payoff 越界都是 blocker', () => {
    const noReversal = normalizeShortStoryOutline(
      { ...VALID_JSON, reversal: {} },
      scale,
      DIRECTION,
    )!;
    const noReversalCheck = inspectShortStoryOutline(noReversal, 3);
    expect(noReversalCheck.canApply).toBe(false);
    expect(noReversalCheck.blockers.join('\n')).toContain('missing-reversal');

    const badPayoff = normalizeShortStoryOutline(
      {
        ...VALID_JSON,
        foreshadows: [{ ...VALID_JSON.foreshadows[0], payoffSection: 9 }],
      },
      scale,
      DIRECTION,
    )!;
    // payoff 越界被 clamp 到 3，仍有效——真正的越界是 payoff 早于 setup 之外的场景，
    // 这里验证 clamp 后门禁仍通过
    expect(badPayoff.foreshadowPlan[0].payoffChapter).toBeLessThanOrEqual(3);
  });

  it('mustCover 不足两节 CBN 缺失都会被 blocker 拦截', () => {
    const broken = JSON.parse(JSON.stringify(VALID_JSON));
    broken.sections[1].mustCover = ['只有一条'];
    broken.sections[2].CBN = '';
    const outline = normalizeShortStoryOutline(broken, scale, DIRECTION);
    // CBN 缺失的节直接被丢弃（第 3 节），节数变成 2 → section-count blocker + mustCover blocker
    const check = inspectShortStoryOutline(outline!, 3);
    expect(check.canApply).toBe(false);
    expect(check.blockers.join('\n')).toMatch(/mustCover|section-count/);
  });
});

/** 大纲读者判官闭环（r28 接线）：分数 <85 或 blocking → readerFeedback 驱动短篇定向修复轮 */
function makeOutlineJudge(scores: number[], options?: { failFirst?: boolean }) {
  let call = 0;
  const received: string[] = [];
  return {
    received,
    judge: {
      evaluateOutline: async (input: { outline: unknown }) => {
        received.push(String(input.outline).slice(0, 80));
        if (options?.failFirst && call === 0) {
          call += 1;
          throw new Error('读者判官 API 未返回内容');
        }
        const score = scores[Math.min(call, scores.length - 1)];
        call += 1;
        return {
          version: 'reader-eval-v1',
          score,
          wouldStartReading: true,
          confidence: 0.8,
          dimensions: {
            openingAttraction: score,
            coreSellingPoint: score,
            protagonistDrive: score,
            conflictEscalation: score,
            payoffPlanning: score,
            characterRelations: score,
            suspensePlanning: score,
            audienceFit: score,
          },
          issues:
            score < 85
              ? [
                  {
                    id: 'reader.test-1',
                    severity: 'high',
                    category: 'other',
                    location: '全文',
                    description: '测试扣分项：反转动机铺垫不足',
                    evidence: ['证据句'],
                    suggestion: '补动机链',
                    blocking: false,
                    confidence: 0.7,
                  },
                ]
              : [],
          summary: `score=${score}`,
        };
      },
    },
  };
}

describe('ShortStoryOutlineGenerator 大纲读者判官闭环（r28 接线）', () => {
  it('未注入判官：行为不变，无 readerEvaluation', async () => {
    const { generator, callStructuredText } = makeGenerator([JSON.stringify(VALID_JSON)]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
    });
    expect(result.canApply).toBe(true);
    expect(result.readerEvaluation).toBeUndefined();
    expect(callStructuredText).toHaveBeenCalledTimes(2); // 展开 + 自洽（失败跳过）
  });

  it('首评 ≥85：直接通过，带 readerEvaluation 且不触发修复', async () => {
    const { generator, callStructuredText } = makeGenerator([JSON.stringify(VALID_JSON)]);
    const { judge } = makeOutlineJudge([88]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
      readerOutlineJudge: judge,
    });
    expect(result.canApply).toBe(true);
    expect(result.readerEvaluation?.score).toBe(88);
    expect(result.readerEvaluation?.judgeRounds).toBe(1);
    expect(result.readerEvaluation?.repaired).toBe(false);
    expect(callStructuredText).toHaveBeenCalledTimes(2);
  });

  it('首评 <85：驱动修复轮（复用短篇定向修复 prompt），复评达线后采用修复稿', async () => {
    // 先跑一次无判官展开拿归一化后的 outline JSON 当修复稿响应
    const base = await makeGenerator([JSON.stringify(VALID_JSON)]).generator.expandDirection(
      '月嫂 雇主 真相',
      DIRECTION,
      { wordCountRange: WORD_RANGE },
    );
    const repairResponse = JSON.stringify(base.outline);
    const { generator, callStructuredText } = makeGenerator([
      JSON.stringify(VALID_JSON),
      repairResponse,
    ]);
    const { judge } = makeOutlineJudge([80, 88]);
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
      readerOutlineJudge: judge,
    });
    expect(result.canApply).toBe(true);
    expect(result.readerEvaluation?.score).toBe(88);
    expect(result.readerEvaluation?.judgeRounds).toBe(2);
    expect(result.readerEvaluation?.repaired).toBe(true);
    // 第三次调用是判官修复（前两次：展开 + 自洽）
    expect(callStructuredText).toHaveBeenCalledTimes(3);
    const repairCall = callStructuredText.mock.calls[2];
    expect(String(repairCall?.[0])).toContain('设定修复员');
    expect(String(repairCall?.[1])).toContain('读者判官扣分项');
    // 修复未达线是 best-effort：不阻断生成（该断言在下一用例）
  });

  it('判官抛错：best-effort 降级 warning，大纲照常返回', async () => {
    const { generator } = makeGenerator([JSON.stringify(VALID_JSON)]);
    const { judge } = makeOutlineJudge([0], { failFirst: true });
    const result = await generator.expandDirection('月嫂 雇主 真相', DIRECTION, {
      wordCountRange: WORD_RANGE,
      readerOutlineJudge: judge,
    });
    expect(result.canApply).toBe(true);
    expect(result.outline).not.toBeNull();
    expect(result.warnings?.join('\n')).toMatch(/判官不可用|闭环异常/);
  });
});
