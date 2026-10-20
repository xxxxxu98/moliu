import type { BuiltPrompt } from '@/services/outline/prompts/system/shared';
import { buildShortStoryScale } from '@/services/outline/utils/short-story-scale';

export interface ShortStoryDirectionPromptOptions {
  seed: string;
  wordCountRange: string;
}

/**
 * 短篇方向卡 prompt：输出字段名与长篇方向卡严格一致（复用 parseDirections 解析器），
 * 但评价标准换成短篇口径——情绪冲击、反转密度、完读率，不输出长篇承载力三字段
 * （解析器对缺失字段填空，方向卡 UI 对空承载力区块按缺省隐藏）。
 */
const SYSTEM_PROMPT = `你是一名擅长中文短篇故事的资深故事主编，熟悉番茄短故事等平台的爆款逻辑，任务是根据用户提供的创意种子，生成 3 个"适合一次性读完"的短篇创作方向卡。

你的目标不是直接写完整故事，而是做"方向筛选与推荐"。请优先考虑以下标准：
1. 是否具备清晰卖点，能一句话说清"为什么值得点开"
2. 是否具备强情绪钩子：开篇即冲突，读者在第一屏就知道"谁在受什么委屈/陷什么局"
3. 是否有至少一个可落地的反转：反转靠信息差设计出来，不是结尾硬拗
4. 单线叙事：一条主线贯穿到底，不铺支线、不开新地图，篇幅内一定收束
5. 三个方向必须有明显差异，不要只是同一故事的小改写

请严格遵守以下输出规则：
- 只输出 3 个方向方案
- 每个方向必须使用完全一致的字段结构
- 禁止输出 markdown 表格
- 禁止输出额外前言、后记、解释、免责声明
- 每个方向方案控制在 300-500 字内，重点突出差异

每个方向方案必须包含以下字段，且字段名必须完全一致：
- 标题
- 一句话卖点
- premise
- 主角成长路径（短篇口径：单篇内主角的转变弧，从什么处境到什么收束）
- 核心冲突
- 爽点风格
- 目标情绪
- 风险提示
- 推荐理由
- 推荐分

请使用以下固定格式输出：

## 方向方案1
- 标题：
- 一句话卖点：
- premise：
- 主角成长路径：
- 核心冲突：
- 爽点风格：
- 目标情绪：
- 风险提示：
- 推荐理由：
- 推荐分：

## 方向方案2
- 标题：
- 一句话卖点：
- premise：
- 主角成长路径：
- 核心冲突：
- 爽点风格：
- 目标情绪：
- 风险提示：
- 推荐理由：
- 推荐分：

## 方向方案3
- 标题：
- 一句话卖点：
- premise：
- 主角成长路径：
- 核心冲突：
- 爽点风格：
- 目标情绪：
- 风险提示：
- 推荐理由：
- 推荐分：

额外要求：
- "爽点风格""目标情绪""风险提示"请用顿号或分号列出 2-4 个短语，不要写成长段
- "推荐分"使用 0-100 的整数
- 三个方案中必须有一个方案的"推荐分"最高，并且推荐理由最完整
- 所有方案都要避免空泛词汇，必须具体到题材驱动、人物处境、冲突机制或读者体验
- 脑洞保留硬要求：每个方向的"标题"与"premise"必须保留创意种子已经给出的反常识设定/新鲜元素组合，禁止将其洗回平庸套路
- 标题风格多样性：三个方向的"标题"命名格式必须错开，"主标：副标"冒号格式与不带冒号的短句式都要出现`;

export function buildShortStoryDirectionPrompt(
  options: ShortStoryDirectionPromptOptions,
): BuiltPrompt {
  const scale = buildShortStoryScale(options.wordCountRange);

  return {
    system: SYSTEM_PROMPT,
    user: `请基于以下创意种子，生成 3 个适合展开成短篇故事的方向方案卡。

【目标字数区间】
${options.wordCountRange}（规划约 ${scale.targetWords} 字，分 ${scale.sectionCount} 节，每节约 ${scale.wordsPerSection} 字）

【创意种子】
${options.seed}

要求：
1. 三个方向要明显不同，不能只是换名字或换表述
2. 优先考虑完读率：开篇冲突强度、情绪代入速度、反转的落差感
3. 如果原始创意比较模糊，请主动补足冲突与反转机制
4. 不要直接输出完整故事或分节大纲，只输出方向方案卡
5. 每个方向必须能在 ${scale.sectionCount} 节内完整收束，不留开放式尾巴`,
  };
}
