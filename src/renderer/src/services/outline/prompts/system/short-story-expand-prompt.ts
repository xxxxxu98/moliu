import type { BuiltPrompt } from '@/services/outline/prompts/system/shared';
import type { ExecutableOutline } from '@/services/outline/types/executable-outline';
import type { OutlineDirection } from '@/services/outline/types/direction';
import type { ShortStoryScale } from '@/services/outline/utils/short-story-scale';
import type { ShortCoherenceIssue } from '@/services/outline/validation/short-story-coherence-check';

export interface ShortStoryExpandPromptOptions {
  seed: string;
  direction: OutlineDirection;
  scale: ShortStoryScale;
  enhancementBrief?: string;
  /** 上稿被自洽核查/结构门禁打回的问题清单，注入重展开（短篇的修复轮=带反馈重写） */
  previousIssues?: string[];
}

/**
 * 短篇大纲展开 prompt：单步输出严格 JSON（短篇体量小，不撞 finish_reason=length，
 * 也不需要长篇的 5 步分拆）。sections 数量由规模换算确定性锁死，AI 不可增删节。
 */
const SYSTEM_PROMPT = `你是一名擅长中文短篇故事的资深策划，熟悉番茄短故事的爆款结构。任务是把给定的方向卡展开成一份"可执行短篇大纲"，输出严格 JSON。

短篇结构铁律：
1. 开篇即冲突：第 1 节 CBN 必须是正在发生的具体冲突场面，禁止铺垫日常、禁止背景介绍开头
2. 情绪弧完整：压抑/受困 → 升级/对抗 → 反转 → 宣泄或余韵，每节标注该节的情绪节拍
3. 反转靠信息差：核心反转必须在前文有可回查的伏笔（foreshadows 里逐条对应），禁止结尾凭空翻牌
4. 单线收束：一条主线写到底，所有伏笔在最后一节前回收，结局必须收束
5. 每节是一个完整情绪段：节内 4-6 个 sceneBeats 按因果排列，前一步的结果是后一步的原因
6. 钩子前置：每节 CEN 必须留下让读者立即想看下一节的悬念或期待
6b. 中节必有回报：非首非末的升级节必须包含至少一个主角小胜拍（采证得手/试探成功/对手吃瘪的微爽场面），不得把全部爽点押到最后一节——憋屈一路压到爆发，但中途要给读者一口暗爽的气（r29 书审实证：中节 coolPoints 空，读者评"中段情绪回报偏薄"）
6c. 回收分布：至少一条主伏笔在倒数第二节提前回收兑现（作为中段证据落地的定心拍），末节 mustCover 连收束定格句在内不超过 4 条——把全部伏笔回收+翻案+收束压进末节，高潮会被写成流水账（r32/r35 两轮读者评委对末节过载概叙重扣实证）

设定自洽铁律（r25 书审实证，违反即废稿）：
7. 时间线物理一致：premise/核心反转里的时间声明（如"十年前""去年"）必须与人物的出生、年龄、身份设定能对上——"N 年前发生的事"对应的人/物现在必须是 N 年后的状态，绝不允许"N 年前的婴儿"被写成眼前的"新生儿"
8. 知情链闭合：每个角色"知道的关键信息"必须有来源——谁告诉他的、他何时在场、他为何知道；反派知道主角的秘密必须在大纲里有交代（哪怕一句"当年经手"），两个陌生角色不允许有凭空的历史交集暗示；主角进入核心场域的渠道（受雇于谁家、入住谁的宅子、为何接近对手）大纲里也要有一句来源（派遣/引荐/循线索查到），纯巧合入场连续两轮被读者评委点名扣分（r28/r29 书审实证）
9. 矛盾必回收：大纲有意埋的口径矛盾（口供与证件不符、说法不一）必须在某个节的 mustCover 里有明确的揭穿/解释动作，不允许悬空
10. 伏笔回收证据：每个伏笔 payoff 节的 mustCover 必须包含一条可指认的回收动作（"当众出示 X""翻出 Y""说出 Z"），动作要直接对应伏笔里的细节，不能只是"真相大白"；payoffValue 禁止写成纯心理注脚（如"心虚与傲慢并存""内心动摇"）——心理状态不是回收动作，凡 payoff 只落在人物内心而无可指认场面的，改写成动作或台词（r37 实证：知情伏笔 payoff 写成心理注脚，成书 setup 在文、payoff 缺位成唯一阻断项）
11. 收束节奏与场面：最后一节的关键事件（取证、对峙、认罪、公权介入、团圆）每个都必须有当场场面，禁止"第二天…第三天…第五天"的概叙快进；但翻案兑现不得一场并一场——至少分两个回合：证据先立住，对手反扑或狡辩一次，再倒向认罪/败露（r28/r29 书审实证：48 小时速胜式收束被读者评"程序理想化、反派韧性不足"）；鉴定、调档等程序时间允许按现实节奏跨日，只要关键节点有场面
12. 收束定格句：最后一节的正文必须以一句明确的收束定格句（或收束段）结尾——用叙述语言宣告终局（如"这件事，到这里终于落了地""往后的日子翻开了新的一页"这类题材自然的定格表达），禁止只停在场景画面上不加收束叙述

输出要求：
- 只输出一个 JSON 对象，禁止 markdown 代码块包裹，禁止输出任何解释文字
- 所有字符串字段用中文填写，内容具体到人物、动作、处境，禁止空泛套话
- sections 数组长度必须严格等于指定节数，index 从 1 连续递增
- CBN=本节开局（正在发生什么），CPNs=过程节点（2-4条），CEN=本节结尾（悬念收口）
- mustCover=本节必须写到的事实/场面（2-4条），forbiddenZones=本节禁区（不能提前泄露什么，1-2条）
- hookType 从：悬念、危机、期待、反转、情感 中选一个词
- characters 数量 2-4 个：主角 + 对手必须有，其余按需；每个角色都要有 hiddenNeed 或 secret（反转的人性基础）
- JSON 长度纪律（长文易损坏，逐条自查）：每条 CPNs/mustCover/sceneBeats 控制在 40 字以内；数组的 [ ] 必须严格配对，禁止多余的闭合括号；字符串内的引用一律用『』或「」，禁止嵌套双引号与 JSON 键名；禁止在字符串值里输出 "第N节"： 之类的结构片段——结构只出现在真正的数组与键的位置`;

export function buildShortStoryExpandPrompt(
  options: ShortStoryExpandPromptOptions,
): BuiltPrompt {
  const { direction, scale } = options;
  const sectionCount = scale.sectionCount;
  const sectionsHint = Array.from({ length: sectionCount }, (_, i) => i + 1)
    .map(index => {
      const role =
        index === 1
          ? '开篇节：冲突直接入场，情绪起点（压抑/受困/危机），埋下核心伏笔'
          : index === sectionCount
            ? '收束节：反转引爆，情绪宣泄或余韵，所有伏笔回收，结局收束；翻案分两个回合推进（证据立住→对手反扑→倒向认罪），关键事件必有当场场面，程序时间可跨日但禁止概叙快进'
            : '升级节：冲突升级，情绪推向更高点，加深信息差；本节必须有一个主角小胜拍（采证得手/试探成功的微爽场面）';
      return `    第${index}节（${role}）`;
    })
    .join('\n');

  const previousIssuesBlock = options.previousIssues?.length
    ? `\n【上稿被拒的问题（重写时必须逐条修正）】\n${options.previousIssues.map(issue => `- ${issue}`).join('\n')}\n`
    : '';

  const user = `请把下面的方向卡展开成 ${sectionCount} 节的短篇可执行大纲，目标 ${scale.targetWords} 字（每节约 ${scale.wordsPerSection} 字）。

【方向卡】
- 标题：${direction.title}
- 一句话卖点：${direction.oneLiner}
- premise：${direction.premise}
- 主角成长路径：${direction.protagonistArc}
- 核心冲突：${direction.coreConflict}
- 目标情绪：${direction.targetEmotions.join('、')}

【创意种子】
${options.seed}
${options.enhancementBrief ? `\n【增强要求】\n${options.enhancementBrief}\n` : ''}${previousIssuesBlock}
【各节定位】
${sectionsHint}

请严格按以下 JSON 结构输出（sections 长度必须为 ${sectionCount}）：
{
  "title": "故事标题",
  "oneLiner": "一句话卖点",
  "premise": "故事前提（谁+处境+冲突+反转方向）",
  "positioning": {
    "genreTags": ["题材标签"],
    "targetReaders": ["目标读者"],
    "coreEmotions": ["核心情绪"],
    "sellingPoints": ["卖点"],
    "styleKeywords": ["文风关键词"]
  },
  "storyEngine": {
    "protagonistName": "主角名",
    "protagonistStart": "主角开局处境",
    "protagonistGoalShortTerm": "单篇内的即时目标",
    "protagonistGoalLongTerm": "深层诉求（情感/认同/救赎）",
    "coreConflict": "核心冲突",
    "escalationPath": ["冲突如何逐节升级"],
    "failureCost": "失败代价"
  },
  "emotionArc": {
    "primary": "主导情绪",
    "secondary": "次级情绪",
    "arc": "falling 或 rising 或 wave 或 mixed",
    "highPoints": [情绪高点所在节号],
    "lowPoints": [情绪低点所在节号]
  },
  "reversal": {
    "coreReversal": "核心反转（谁+隐瞒了什么+翻转成什么）",
    "reversalSection": ${sectionCount},
    "setupHints": ["支撑反转的前文伏笔点"]
  },
  "opening": {
    "openingHook": "开篇钩子（第一屏发生什么）",
    "promiseToReader": "给读者的阅读承诺",
    "protagonistFirstImpression": "主角第一印象（读者第一眼看到怎样的人）",
    "firstCoolPoint": "第一个爽点/情绪爆点",
    "firstConflictCycle": "第一轮冲突循环"
  },
  "characters": [
    {
      "name": "姓名",
      "role": "protagonist 或 antagonist 或 ally 或 support",
      "functionInStory": "在故事中的功能",
      "publicGoal": "明面目标",
      "hiddenNeed": "隐秘需求",
      "fearOrWound": "恐惧或创伤",
      "secret": "秘密（反转相关）",
      "tensionWithProtagonist": "与主角的张力"
    }
  ],
  "foreshadows": [
    {
      "hint": "伏笔（读者可见但不知其含义的细节）",
      "type": "event 或 identity 或 item 或 dialogue 或 relationship",
      "setupSection": 1,
      "payoffSection": ${sectionCount},
      "carrierCharacter": "承载伏笔的角色名",
      "payoffValue": "回收时的揭示价值"
    }
  ],
  "sections": [
    {
      "index": 1,
      "title": "节标题",
      "summary": "本节概要（3-5句，含情绪走向）",
      "emotionBeat": "本节情绪节拍（如：压抑→隐忍→爆发边缘）",
      "CBN": "本节开局：正在发生的冲突场面",
      "CPNs": ["过程节点1", "过程节点2"],
      "CEN": "本节结尾：悬念收口",
      "sceneBeats": ["场面节拍1", "场面节拍2", "场面节拍3", "场面节拍4"],
      "mustCover": ["必须写到的事实1", "必须写到的事实2"],
      "forbiddenZones": ["禁止提前泄露的内容"],
      "hookType": "悬念",
      "hookText": "节尾钩子文案（读者视角的期待感短句）"
    }
  ]
}`;

  return { system: SYSTEM_PROMPT, user };
}

/**
 * 定向修复 prompt（自洽 blocking 的第 3 次尝试）：输入当前大纲 JSON + 带修正
 * 建议的问题清单，要求原位修正后输出完整 JSON。比整体重展开保留度高——不动
 * 没问题的部分；也堵住「在 summary 里声明时间线自洽」的应付式修正
 * （shortglm8 实证：flash 重写两轮都没真改冲突字段，只加了自洽声明文字）。
 */
export function buildShortStoryRepairPrompt(
  outline: ExecutableOutline,
  issues: ShortCoherenceIssue[],
): BuiltPrompt {
  const issueLines = issues
    .map(
      (issue, index) =>
        `${index + 1}. [${issue.aspect}] ${issue.description}` +
        `${issue.evidence ? `\n   冲突原文：${issue.evidence}` : ''}` +
        `${issue.suggestedFix ? `\n   修正方向：${issue.suggestedFix}` : ''}`,
    )
    .join('\n');

  return {
    system: `你是短篇大纲的设定修复员。给定一份大纲 JSON 和一份问题清单，请逐条修正后输出修正后的完整 JSON（结构与原稿完全一致）。

修复铁律：
- 只修改与问题相关的字段值（时间表述、位置表述、知情来源、回收动作等），其余字段一字不改地保留
- 禁止在 summary/emotionBeat 等字段里添加「时间线自洽」「设定一致」之类的声明文字——声明不是修正，直接改冲突字段的数值或措辞
- 修正必须全局一致：改了 premise 里的时间，所有 sections/foreshadows 里对应的时间表述都要同步
- 只输出修正后的 JSON 对象，禁止解释、禁止 markdown 包裹`,
    user: `【问题清单（逐条修正）】
${issueLines}

【当前大纲 JSON】
${JSON.stringify(outline, null, 2)}

请输出修正后的完整 JSON。`,
  };
}
