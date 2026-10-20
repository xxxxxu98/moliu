/**
 * Short Story Outline Generator（短故事一期）
 *
 * 与 UnifiedOutlineGenerator 并列的短篇管线：方向卡复用 parseDirections 解析器，
 * 展开侧单步 JSON 产出同构 ExecutableOutline（1 卷纲 + 2~4 节 ChapterBlueprint），
 * 下游 adapter / 建章 / 章节合同管线免费复用。
 *
 * 与长篇管线的差异（全部有意为之）：
 * - 不走 inspectOutlineCompleteness 的 50 章 / 10 角色 / 10 伏笔门禁，
 *   改用 inspectShortStoryOutline（节数合同 + 反转伏笔闭环）；
 * - 不做 5 步分拆 / 分批补全 / 修复 agent / 滚动续纲（短篇单步一次成型）；
 * - 节数与每节字数由 buildShortStoryScale 确定性锁死，AI 只在固定节内填内容。
 *
 * AI 请求层不自建：由调用方注入 UnifiedOutlineGenerator 的公开文本调用入口，
 * 复用其流式读回 / 超时 / trace / 错误归一（与滚动续纲同一注入模式）。
 */
import { robustJsonParse } from '@/utils/json-parser';
import { isTransientError } from '@/utils/ai-error-classify';
import type { DirectionGenerationResult, OutlineDirection } from '../types/direction';
import type {
  CharacterPlan,
  ChapterBlueprint,
  EmotionBeatPlan,
  ExecutableOutline,
  ExpandedOutlineResult,
  ForeshadowPlan,
  OutlineReaderJudgePort,
  StartupChapterBlock,
  StoryPositioning,
  StoryScalePlan,
  StoryEngine,
  VolumePlan,
} from '../types/executable-outline';
import { runOutlineReaderJudgeLoop, type ReaderJudgeLoopResult } from './outline-reader-judge-loop';
import { buildShortStoryDirectionPrompt } from '../prompts/system/short-story-direction-prompt';
import {
  buildShortStoryExpandPrompt,
  buildShortStoryRepairPrompt,
} from '../prompts/system/short-story-expand-prompt';
import { parseDirections } from '../parser/direction-parser';
import { inspectShortStoryOutline } from '../validation/short-story-completeness';
import {
  runShortStoryCoherenceCheck,
  type ShortCoherenceIssue,
  type ShortCoherenceResult,
} from '../validation/short-story-coherence-check';
import {
  SHORT_STORY_DEFAULT_WORD_RANGE,
  buildShortStoryScale,
  type ShortStoryScale,
} from '../utils/short-story-scale';
import type { GenerateOptions } from './unified-generator';

/** 结构化文本调用端口：实现方负责超时/trace/错误归一（注入 UnifiedOutlineGenerator 公开方法） */
export type ShortStoryCallText = (
  system: string,
  user: string,
  options?: GenerateOptions,
) => Promise<string>;

/** AI 原始 JSON 输出的宽松形状（字段全部可缺，normalize 兜底） */
interface ShortStoryRawOutline {
  title?: unknown;
  oneLiner?: unknown;
  premise?: unknown;
  positioning?: Record<string, unknown>;
  storyEngine?: Record<string, unknown>;
  emotionArc?: Record<string, unknown>;
  reversal?: Record<string, unknown>;
  opening?: Record<string, unknown>;
  characters?: unknown;
  foreshadows?: unknown;
  sections?: unknown;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function asInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && /^\d+$/u.test(value.trim())) return Number.parseInt(value, 10);
  return null;
}

const SENTENCE_ENDINGS = /[。！？…」』”』"）]$/u;

/**
 * 句子终止符归一化：短篇 JSON 的 CBN/CEN 偶发无标点结尾（glm-5.3-flash 实证
 * 「…耳后一枚月牙形胎记露出」），下游钩子链检测（precheck 的 CBN 终止符规则）
 * 会整章报残句。无终止符时补句号——比指令模型改 prompt 更确定。
 */
function withSentenceEnding(value: string): string {
  const text = value.trim();
  return SENTENCE_ENDINGS.test(text) ? text : `${text}。`;
}

/**
 * repair 路径的轻量归一化（2026-10-18 r27-S3-01）：定向修复直出的蓝图句跳过了
 * normalizeSections 的终止符归一——无标点结尾的 CBN/CEN/hookText 会让 precheck
 * 钩子链检测整章报残句。只补终止符，不做结构重排（repair 的输入输出都是
 * ExecutableOutline 内部结构，走 normalizeSections 会把节数读错）。
 */
function normalizeRepairedOutlineEndings(outline: ExecutableOutline): ExecutableOutline {
  return {
    ...outline,
    chapterBlueprints: (outline.chapterBlueprints ?? []).map(blueprint =>
      blueprint && typeof blueprint === 'object'
        ? {
            ...blueprint,
            CBN: withSentenceEnding(blueprint.CBN ?? ''),
            CEN: withSentenceEnding(blueprint.CEN ?? ''),
            hookText: withSentenceEnding(blueprint.hookText ?? ''),
          }
        : blueprint,
    ),
  };
}

function firstText(map: Record<string, unknown> | undefined, key: string): string {
  return asString(map?.[key]);
}

const CHARACTER_ROLES = new Set(['protagonist', 'ally', 'antagonist', 'mentor', 'support']);
const FORESHADOW_TYPES = new Set([
  'item', 'dialogue', 'event', 'mystery', 'character', 'ability', 'identity', 'relationship', 'world-rule',
]);
const EMOTION_ARCS = new Set(['rising', 'falling', 'wave', 'mixed']);

function normalizeCharacters(raw: unknown, protagonistStart: string): CharacterPlan[] {
  if (!Array.isArray(raw)) return [];
  const list: CharacterPlan[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const name = firstText(record, 'name');
    if (!name) continue;
    const roleRaw = firstText(record, 'role');
    const role = CHARACTER_ROLES.has(roleRaw)
      ? (roleRaw as CharacterPlan['role'])
      : 'support';
    const isProtagonist = role === 'protagonist';
    const hiddenNeed = firstText(record, 'hiddenNeed');
    list.push({
      name,
      role,
      functionInStory: firstText(record, 'functionInStory'),
      keyNeed: hiddenNeed,
      tensionWithProtagonist: isProtagonist ? '' : firstText(record, 'tensionWithProtagonist'),
      revealTiming: '短篇单篇内',
      publicGoal: firstText(record, 'publicGoal'),
      hiddenNeed,
      fearOrWound: firstText(record, 'fearOrWound'),
      secret: firstText(record, 'secret'),
      turningPoint: '',
      arcStart: isProtagonist ? protagonistStart : firstText(record, 'functionInStory'),
      arcMid: '',
      arcEnd: '',
      resources: [],
      relationshipChanges: [],
    });
  }
  return list;
}

function normalizeForeshadows(
  raw: unknown,
  coreConflict: string,
  sectionCount: number,
): ForeshadowPlan[] {
  if (!Array.isArray(raw)) return [];
  const list: ForeshadowPlan[] = [];
  raw.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) return;
    const record = item as Record<string, unknown>;
    const hint = firstText(record, 'hint');
    if (!hint) return;
    const typeRaw = firstText(record, 'type');
    const setup = asInt(record.setupSection);
    const payoff = asInt(record.payoffSection);
    const clampSection = (value: number | null): number | null =>
      value === null ? null : Math.min(Math.max(value, 1), Math.max(sectionCount, 1));
    list.push({
      id: `short-fs-${index + 1}`,
      hint,
      type: FORESHADOW_TYPES.has(typeRaw) ? (typeRaw as ForeshadowPlan['type']) : 'event',
      importance: 'main',
      setupPhase: setup ? `第${setup}节` : '',
      payoffPhase: payoff ? `第${payoff}节` : '',
      setupChapter: clampSection(setup),
      payoffChapter: clampSection(payoff),
      carrierCharacter: firstText(record, 'carrierCharacter'),
      linkedConflict: coreConflict,
      payoffValue: firstText(record, 'payoffValue'),
    });
  });
  return list;
}

function normalizeEmotionPlan(raw: Record<string, unknown> | undefined): EmotionBeatPlan {
  const arcRaw = firstText(raw, 'arc');
  return {
    primary: firstText(raw, 'primary'),
    secondary: firstText(raw, 'secondary'),
    arc: EMOTION_ARCS.has(arcRaw) ? (arcRaw as EmotionBeatPlan['arc']) : 'wave',
    highPoints: asInt((raw?.highPoints as unknown[] | undefined)?.[0]) !== null
      ? (raw?.highPoints as unknown[]).map(asInt).filter((v): v is number => v !== null)
      : [],
    lowPoints: asInt((raw?.lowPoints as unknown[] | undefined)?.[0]) !== null
      ? (raw?.lowPoints as unknown[]).map(asInt).filter((v): v is number => v !== null)
      : [],
  };
}

function normalizeSections(raw: unknown): ChapterBlueprint[] {
  if (!Array.isArray(raw)) return [];
  const list: ChapterBlueprint[] = [];
  raw.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) return;
    const record = item as Record<string, unknown>;
    const CBN = firstText(record, 'CBN');
    const CEN = firstText(record, 'CEN');
    const title = firstText(record, 'title');
    // CBN/CEN/title 缺失的节不进蓝图：节数校验会把缺口暴露成 blocker 而不是产出空合同
    if (!CBN || !CEN || !title) return;
    list.push({
      orderIndex: asInt(record.index) ?? index + 1,
      title,
      summary: firstText(record, 'summary'),
      CBN: withSentenceEnding(CBN),
      CPNs: asStringArray(record.CPNs),
      CEN: withSentenceEnding(CEN),
      sceneBeats: asStringArray(record.sceneBeats),
      mustCover: asStringArray(record.mustCover),
      forbiddenZones: asStringArray(record.forbiddenZones),
      hookType: firstText(record, 'hookType') || '悬念',
      hookText: withSentenceEnding(firstText(record, 'hookText')),
      involvedCharacters: [],
      suspenseDueOrder: undefined,
      resolvesSuspenseFrom: index > 0 ? index : 0,
    });
  });
  return list.sort((a, b) => a.orderIndex - b.orderIndex).map((section, i) => ({
    ...section,
    orderIndex: i + 1,
  }));
}

/** AI 原始 JSON → 同构 ExecutableOutline。缺的必填字段由卷纲/启动包合成兜底。 */
export function normalizeShortStoryOutline(
  raw: ShortStoryRawOutline,
  scale: ShortStoryScale,
  direction: OutlineDirection,
): ExecutableOutline | null {
  const title = asString(raw.title);
  const oneLiner = asString(raw.oneLiner) || direction.oneLiner;
  const premise = asString(raw.premise) || direction.premise;
  if (!title || !oneLiner || !premise) return null;

  const engineRaw = raw.storyEngine ?? {};
  const reversalRaw = raw.reversal ?? {};
  const openingRaw = raw.opening ?? {};
  const sections = normalizeSections(raw.sections, []);
  const sectionCount = sections.length || scale.sectionCount;

  const protagonistName = firstText(engineRaw, 'protagonistName');
  const characters = normalizeCharacters(raw.characters, firstText(engineRaw, 'protagonistStart'));
  const characterNames = characters.map(character => character.name);
  // involvedCharacters 对全部登记角色开放（短故事实证 2026-10-17：按 CBN/summary 文本匹配
  // 圈名单时，第 2 节名单只剩主角，而 mustCover 剧情需要老夫人等已登记角色出场——判官按
  // 合同 logic_gap 正确拒稿、3 次重试全部耗尽。名单过滤是长篇「防未登场角色穿越」机制，
  // 短篇 2-4 角色单卷单线，任何角色在任何节出场都是合法叙事）
  const sectionsWithCharacters = normalizeSections(raw.sections).map((section, index, all) => ({
    ...section,
    involvedCharacters: [...characterNames],
    // 收束定格句合同化（GLM-5.3 正式版实证：prompt 铁律级的建议模型可不执行，
    // 正文仍停在画面收尾、closure signals=0）——末节 mustCover 追加收束定格要求，
    // 判官按履约清单强制正文写出明确终局句
    ...(index === all.length - 1
      ? {
          mustCover: [
            ...section.mustCover,
            '结尾必须有一句明确的收束定格句（用叙述语言宣告终局，如「这件事，到这里终于落了地」式，不能只停在场景画面）',
          ],
        }
      : {}),
  }));

  const coreConflict = firstText(engineRaw, 'coreConflict') || direction.coreConflict;
  const storyEngine: StoryEngine = {
    protagonistName,
    protagonistStart: firstText(engineRaw, 'protagonistStart'),
    protagonistGoalLongTerm: firstText(engineRaw, 'protagonistGoalLongTerm'),
    protagonistGoalShortTerm: firstText(engineRaw, 'protagonistGoalShortTerm'),
    coreConflict,
    escalationPath: asStringArray(engineRaw.escalationPath),
    failureCost: firstText(engineRaw, 'failureCost'),
  };

  const positioningRaw = raw.positioning ?? {};
  const positioning: StoryPositioning = {
    genreTags: asStringArray(positioningRaw.genreTags),
    targetReaders: asStringArray(positioningRaw.targetReaders),
    coreEmotions: asStringArray(positioningRaw.coreEmotions).concat(
      direction.targetEmotions.filter(emotion => emotion.trim().length > 0),
    ),
    sellingPoints: asStringArray(positioningRaw.sellingPoints),
    styleKeywords: asStringArray(positioningRaw.styleKeywords),
  };

  const storyScale: StoryScalePlan = {
    targetWordCount: `${scale.targetWords}字`,
    estimatedChapterCount: sectionCount,
    averageWordsPerChapter: scale.wordsPerSection,
    suggestedVolumeCount: 1,
    estimatedChaptersPerVolume: sectionCount,
    startupPhaseRatio: '第一节',
    longformProgressionNote: '短篇完结：单篇内收束，无长线推进要求',
  };

  const foreshadowPlan = normalizeForeshadows(raw.foreshadows, coreConflict, sectionCount);
  const lastSection = sectionsWithCharacters[sectionsWithCharacters.length - 1];
  const volumePlan: VolumePlan[] = [
    {
      volumeIndex: 1,
      chapterRange: { start: 1, end: sectionCount },
      title,
      objective: storyEngine.protagonistGoalShortTerm || premise.slice(0, 60),
      coreConflict,
      climax: lastSection?.CEN ?? '',
      reversal: firstText(reversalRaw, 'coreReversal'),
      endingHook: lastSection?.hookText ?? lastSection?.CEN ?? '',
      protagonistGrowth: direction.protagonistArc,
      keyCharacters: characterNames,
      // 埋线/回收清单分化（r27 读者评审点名逐字重复）：埋线=前半程 setup 的，
      // 回收=后半程 payoff 的——短篇 payoff 集中在末两节，两列不应完全一致
      setupForeshadows: foreshadowPlan
        .filter(item => (item.setupChapter ?? 1) <= Math.ceil(sectionCount / 2))
        .map(item => item.hint),
      payoffForeshadows: foreshadowPlan
        .filter(item => (item.payoffChapter ?? sectionCount) > Math.ceil(sectionCount / 2))
        .map(item => item.hint),
      relationshipShifts: [],
    },
  ];

  const chapterBlocks: StartupChapterBlock[] = sectionsWithCharacters.map(section => ({
    range: `第${section.orderIndex}节`,
    objective: section.summary.slice(0, 80),
    // 爽点锚定（r27 读者评审点名：startupPack 承诺首个爽点但 chapterBlocks 的
    // coolPoints 全空——爽点落点没在章节结构锚定，执行层可能整本无情绪回报节拍）
    coolPoints:
      section.orderIndex === 1 && firstText(openingRaw, 'firstCoolPoint')
        ? [firstText(openingRaw, 'firstCoolPoint')]
        : section.orderIndex === sectionsWithCharacters.length
          ? [firstText(reversalRaw, 'coreReversal')]
          : [],
    mustEvents: section.mustCover.slice(0, 3),
    hookRequirement: section.hookText ?? section.hookType,
    pacing: 'fast' as const,
    readerExpectation: section.summary.slice(0, 40),
    forbiddenZones: section.forbiddenZones,
  }));

  return {
    title,
    oneLiner,
    premise,
    positioning,
    storyScale,
    storyEngine,
    volumePlan,
    startupPack30: {
      openingHook: firstText(openingRaw, 'openingHook'),
      promiseToReader: firstText(openingRaw, 'promiseToReader'),
      protagonistFirstImpression: firstText(openingRaw, 'protagonistFirstImpression'),
      firstMajorCoolPoint: firstText(openingRaw, 'firstCoolPoint'),
      firstMajorCoolPointChapter: 1,
      firstConflictCycle: firstText(openingRaw, 'firstConflictCycle'),
      firstConflictStartChapter: 1,
      chapterBlocks,
    },
    emotionPlan: normalizeEmotionPlan(raw.emotionArc),
    keyCharacters: characters,
    foreshadowPlan,
    chapterBlueprints: sectionsWithCharacters,
  };
}

export class ShortStoryOutlineGenerator {
  constructor(
    private readonly deps: { callStructuredText: ShortStoryCallText },
    private readonly defaultOptions: GenerateOptions = { maxRetries: 2 },
  ) {}

  async generateDirections(
    prompt: string,
    options?: GenerateOptions,
    onProgress?: (message: string) => void,
  ): Promise<DirectionGenerationResult> {
    const wordCountRange = options?.wordCountRange || SHORT_STORY_DEFAULT_WORD_RANGE;
    const built = buildShortStoryDirectionPrompt({ seed: prompt, wordCountRange });
    onProgress?.('正在生成短篇创作方向...');
    const rawText = await this.deps.callStructuredText(built.system, built.user, {
      ...this.defaultOptions,
      ...options,
      wordCountRange,
    });
    const directions = parseDirections(rawText);
    const warnings: string[] = [];
    if (directions.length === 0) {
      warnings.push('未能解析出任何短篇创作方向，建议调整提示词后重试');
    } else if (directions.length < 3) {
      warnings.push(`仅完整解析出 ${directions.length}/3 个方向`);
    }
    return {
      directions,
      rawText,
      strategy: directions.length > 0 ? 'structured-text' : 'fallback',
      warnings,
    };
  }

  async expandDirection(
    prompt: string,
    direction: OutlineDirection,
    options?: GenerateOptions & {
      enhancementBrief?: string;
      /** 大纲读者判官端口（r28 实证接线：短篇此前无判官闭环，81.3<85 的大纲直接流进终稿） */
      readerOutlineJudge?: OutlineReaderJudgePort;
    },
    onProgress?: (message: string) => void,
  ): Promise<ExpandedOutlineResult> {
    const wordCountRange = options?.wordCountRange || SHORT_STORY_DEFAULT_WORD_RANGE;
    const scale = buildShortStoryScale(wordCountRange);
    // 首次生成 + 结构门禁重写 + 自洽核查 blocking 重写，3 次是下限
    const maxAttempts = Math.max(3, options?.maxRetries ?? this.defaultOptions.maxRetries ?? 3);

    let lastWarnings: string[] = [];
    let lastRawText = '';
    /** 被门禁打回的问题清单，注入下一轮重展开（短篇的修复轮=带反馈重写） */
    let previousIssues: string[] = [];
    /** 结构已通过但被自洽拦截的大纲：第 3 次尝试转定向修复（原位改冲突字段，
     * 不推翻整个大纲——shortglm8 实证整体重写两轮 flash 都修不好时间线） */
    let repairableOutline: ExecutableOutline | null = null;
    let repairIssues: ShortCoherenceIssue[] = [];

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const useRepair = attempt >= 3 && repairableOutline !== null && repairIssues.length > 0;
      onProgress?.(
        attempt === 1
          ? '正在生成短篇大纲...'
          : useRepair
            ? `自洽拦截 ${repairIssues.length} 条，定向修复冲突字段... (${attempt})`
            : `短篇大纲被拒（${previousIssues.length} 条问题），带反馈重写... (${attempt})`,
      );
      const built = useRepair
        ? buildShortStoryRepairPrompt(repairableOutline, repairIssues)
        : buildShortStoryExpandPrompt({
            seed: prompt,
            direction,
            scale,
            enhancementBrief: options?.enhancementBrief,
            ...(previousIssues.length > 0 ? { previousIssues } : {}),
          });

      let rawText: string;
      try {
        rawText = await this.deps.callStructuredText(built.system, built.user, {
          ...this.defaultOptions,
          ...options,
          wordCountRange,
        });
      } catch (error) {
        // 瞬态错误（429/网络抖动/5xx）退避后重试；其余立即上抛（重试同参数必然复现）
        if (attempt < maxAttempts && isTransientError(error)) {
          await sleep(1_500 * attempt);
          continue;
        }
        throw error;
      }
      lastRawText = rawText;

      const parsed = robustJsonParse<ShortStoryRawOutline>(rawText, { expectedType: 'object' });
      if (!parsed.success || !parsed.data) {
        previousIssues = [
          `上稿 JSON 解析失败（${parsed.error ?? '未返回对象'}），必须输出单一合法 JSON 对象，禁止 markdown 包裹与多余文字`,
        ];
        lastWarnings = [...previousIssues];
        continue;
      }
      // jsonrepair 的修复动作（GLM-5.3 正式版实证：多余闭合括号/字符串内嵌结构
      // 会被"修复"成丢节——节数缩水的根因在语法损坏，必须透传给重试反馈）
      const repairWarnings = parsed.warnings ?? [];
      let outline: ExecutableOutline | null;
      if (useRepair) {
        // repair 的输入输出都是 ExecutableOutline 内部结构（chapterBlueprints/volumePlan），
        // 不走短篇原始 schema 的 normalize——shortglm9 实证结构错位会把节数读成 0；
        // 终止符归一化照做（r27-S3-01：repair 直出蓝图句无标点结尾会让 precheck 整章报残句）
        const repaired = parsed.data as unknown as ExecutableOutline;
        outline =
          Array.isArray(repaired.chapterBlueprints) && repaired.chapterBlueprints.length > 0
            ? normalizeRepairedOutlineEndings(repaired)
            : null;
        if (!outline) {
          previousIssues = ['修复稿缺少 chapterBlueprints，必须输出与原稿同构的完整 JSON'];
          lastWarnings = [...previousIssues];
          continue;
        }
      } else {
        outline = normalizeShortStoryOutline(parsed.data, scale, direction);
        if (!outline) {
          previousIssues = ['上稿缺少标题/卖点/前提等核心字段，无法应用'];
          lastWarnings = [...previousIssues];
          continue;
        }
      }

      const completeness = inspectShortStoryOutline(outline, scale.sectionCount);
      if (!completeness.canApply) {
        previousIssues = [
          ...(repairWarnings.length > 0
            ? [
                `上稿 JSON 存在语法损坏（已自动修复，可能丢失内容：${repairWarnings.slice(0, 2).join('；').slice(0, 120)}）——数组括号必须严格配对，字符串内引用用『』，禁止在值里嵌套 JSON 结构`,
              ]
            : []),
          ...completeness.blockers,
        ];
        lastWarnings = [...completeness.blockers, ...completeness.warnings];
        // 结构缺陷也留存给定向修复轮（attempt≥3）：整体重写对"删一条 CPN"类
        // 局部问题是大炮打蚊子，且模型重写时倾向保持自己的叙事密度
        // （GLM-5.3 正式版实证 3 轮整体重写都不压 CPNs）——repair 的
        // "只改问题字段"指令对局部结构缺陷的执行率高得多
        repairableOutline = outline;
        repairIssues = completeness.blockers.map(blocker => ({
          aspect: 'other' as const,
          severity: 'blocking' as const,
          description: blocker,
          evidence: '',
          suggestedFix: blocker.includes('CPNs')
            ? '把该节 CPNs 合并或删减至 4 条以内：保留因果链最强的事件，弱事件并入相邻条目或下沉到 sceneBeats'
            : blocker.includes('sceneBeats')
              ? '补齐该节 sceneBeats 至 3-6 个（每个一句话，按因果排列）'
              : '',
        }));
        continue;
      }

      // 设定自洽核查（r25 机制修复）：时间线物理一致 / 知情链闭合 / 矛盾回收。
      // blocking → 带反馈重展开；调用异常 best-effort 跳过（新器官不单点拖死生成）。
      let coherence: ShortCoherenceResult;
      try {
        onProgress?.('大纲结构通过，正在做设定自洽核查...');
        coherence = await runShortStoryCoherenceCheck({
          outline,
          callStructuredText: this.deps.callStructuredText,
        });
      } catch (error) {
        if (attempt < maxAttempts && isTransientError(error)) {
          await sleep(1_500 * attempt);
          continue;
        }
        lastWarnings = [
          ...completeness.warnings,
          `设定自洽核查调用失败，本轮跳过（best-effort）：${error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120)}`,
        ];
        return await this.applyReaderJudgeLoop({
          outline,
          rawText,
          warnings: lastWarnings,
          direction,
          options,
          wordCountRange,
          onProgress,
        });
      }

      const warnings = [...completeness.warnings];
      if (coherence.skipped) {
        warnings.push('设定自洽核查输出不可解析，本轮跳过（best-effort）');
        return await this.applyReaderJudgeLoop({
          outline,
          rawText,
          warnings,
          direction,
          options,
          wordCountRange,
          onProgress,
        });
      }
      const blockingIssues = coherence.issues.filter(issue => issue.severity === 'blocking');
      const majorIssues = coherence.issues.filter(issue => issue.severity !== 'blocking');
      for (const issue of majorIssues) {
        warnings.push(`自洽提醒[${issue.aspect}] ${issue.description}`);
      }
      if (blockingIssues.length === 0) {
        return await this.applyReaderJudgeLoop({
          outline,
          rawText,
          warnings,
          direction,
          options,
          wordCountRange,
          onProgress,
        });
      }
      // blocking fail-closed：反馈进下一轮重展开；耗尽即弃稿（r25 的 S1 就是带伤放行的代价）。
      // 结构已过的大纲留存给定向修复轮（attempt≥3），修正建议一并注入。
      repairableOutline = outline;
      repairIssues = blockingIssues;
      previousIssues = blockingIssues.map(
        issue =>
          `[${issue.aspect}] ${issue.description}` +
          `${issue.suggestedFix ? `（修正：${issue.suggestedFix}）` : ''}` +
          `${issue.evidence ? `（证据：${issue.evidence.slice(0, 80)}）` : ''}`,
      );
      lastWarnings = [
        ...blockingIssues.map(issue => `自洽拦截[${issue.aspect}] ${issue.description}`),
        ...warnings,
      ];
    }

    return {
      outline: null,
      rawText: lastRawText,
      strategy: 'json',
      canApply: false,
      blockers: lastWarnings,
      warnings: lastWarnings,
    };
  }

  /**
   * 大纲读者判官闭环（r28 接线，2026-10-18）：长篇已有的器官（分<85 驱动
   * readerFeedback 修复轮）此前短篇分支没接——r28 大纲 81.3<85 无拦截直接流进
   * 终稿成为唯一阻断项。修复动作复用短篇定向修复 prompt（ExecutableOutline
   * 只改问题字段），判官不可用 best-effort 降级 warning 不挡大纲生成。
   */
  private async applyReaderJudgeLoop(input: {
    outline: ExecutableOutline;
    rawText: string;
    warnings: string[];
    direction: OutlineDirection;
    options?: GenerateOptions & {
      enhancementBrief?: string;
      readerOutlineJudge?: OutlineReaderJudgePort;
    };
    wordCountRange: string;
    onProgress?: (message: string) => void;
  }): Promise<ExpandedOutlineResult> {
    const base: ExpandedOutlineResult = {
      outline: input.outline,
      rawText: input.rawText,
      strategy: 'json',
      canApply: true,
      blockers: [],
      warnings: input.warnings,
    };
    const judge = input.options?.readerOutlineJudge;
    if (!judge) return base;

    let looped: ReaderJudgeLoopResult;
    try {
      looped = await runOutlineReaderJudgeLoop({
        rawText: input.rawText,
        outline: input.outline,
        judge,
        context: { title: input.direction.title, positioning: input.direction.oneLiner },
        onProgress: input.onProgress,
        repair: async repairInput => {
          const issues: ShortCoherenceIssue[] = repairInput.readerFeedback.issues.map(issue => ({
            aspect: 'other',
            severity: issue.blocking ? 'blocking' : 'medium',
            description: `读者判官扣分项：${issue.description}`,
            evidence: '',
            suggestedFix: issue.suggestion || undefined,
          }));
          const built = buildShortStoryRepairPrompt(repairInput.outline, issues);
          const repairRaw = await this.deps.callStructuredText(built.system, built.user, {
            ...this.defaultOptions,
            ...input.options,
            wordCountRange: input.wordCountRange,
          });
          const parsed = robustJsonParse<ExecutableOutline>(repairRaw, { expectedType: 'object' });
          if (!parsed.success || !parsed.data) {
            return {
              rawText: repairInput.rawText,
              outline: repairInput.outline,
              canApply: false,
              blockers: [`判官修复稿 JSON 解析失败：${parsed.error ?? '未返回对象'}`],
              warnings: [],
            };
          }
          const repairedOutline = Array.isArray(parsed.data.chapterBlueprints)
            ? normalizeRepairedOutlineEndings(parsed.data)
            : null;
          if (!repairedOutline) {
            return {
              rawText: repairInput.rawText,
              outline: repairInput.outline,
              canApply: false,
              blockers: ['判官修复稿缺少 chapterBlueprints，必须输出与原稿同构的完整 JSON'],
              warnings: [],
            };
          }
          const completeness = inspectShortStoryOutline(repairedOutline, buildShortStoryScale(input.wordCountRange).sectionCount);
          return {
            rawText: repairRaw,
            outline: repairedOutline,
            canApply: completeness.canApply,
            blockers: completeness.blockers,
            warnings: completeness.warnings,
          };
        },
      });
    } catch (error) {
      if (
        (error instanceof DOMException && error.name === 'AbortError') ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw error;
      }
      return {
        ...base,
        warnings: [
          ...input.warnings,
          `短篇大纲读者判官闭环异常，跳过（best-effort）：${error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120)}`,
        ],
      };
    }

    if (looped.severelyTruncated) {
      return {
        outline: null,
        rawText: looped.rawText,
        strategy: 'json',
        canApply: false,
        blockers: looped.blockers ?? ['判官修复把短篇大纲结构改坏（fail-closed）'],
        warnings: looped.warnings,
      };
    }
    return {
      outline: looped.outline,
      rawText: looped.rawText,
      strategy: 'json',
      canApply: true,
      blockers: [],
      warnings: [...input.warnings, ...looped.warnings],
      ...(looped.summary ? { readerEvaluation: looped.summary } : {}),
    };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
