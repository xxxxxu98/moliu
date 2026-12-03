# 短故事模式（一期：最小闭环）实施方案

## 总体决策

- 新增 `Project.type: 'long' | 'short'`，存量项目缺省视为 `'long'`，**长篇链路零行为改动**（所有新分支都以 `type === 'short'` 为正面条件）。
- 短篇 = **1 卷 + 2~4 节（节即章）**，完全复用现有 volumes/chapters/plotOutline/chapterMemories 数据结构与 SQLite 运行时（连续章号模型对 2~4 章天然合法，无需迁移）。
- 成文走**分节合同制**：每节过现有"合同→节拍→起草→判官→提交"管线，批量循环用 `scopeChapterIds` 范围模式（`useBatchWriter.ts:1119-1121` 确认：scope 模式写完范围内空章即停，不建新章、不触发完结判断与滚动续纲），守恒/事实账本/判官对短篇反转一致性全部生效。
- 一期 UI 不做新的情绪弧/反转点可视化面板，只做长篇面板的条件隐藏 + 一键复制全文。

## 实施步骤（按提交切分）

### 第 1 步：数据层类型字段
- `src/renderer/src/types/project.ts`：`Project` 加 `type?: 'long' | 'short'`。
- `src/renderer/src/stores/project.store.ts` `createProject`（:649-677）默认对象补 `type: 'long'`。
- 所有读取侧统一 `project.type ?? 'long'` 兜底；`LegacyProjectMigrator` 经确认不感知顶层字段，无需改。

### 第 2 步：短篇大纲生成器（纯新增，不动现有生成器）
- 新建 `src/renderer/src/services/outline/generators/short-story-generator.ts`：输入 prompt/direction + 字数目标标签，单步结构化生成，输出同构 `ExecutableOutline`（精简形态：1 条 volumePlan + 2~4 个 `ChapterBlueprint`，`ChapterBlueprint` 必填字段 CBN/CPNs/CEN/mustCover/forbiddenZones/hookType 原样对齐，下游 adapter/建章/写作引擎免费复用）。**不走 `inspectOutlineCompleteness` 的 50 章门禁**，改用新的轻量校验 `validateShortOutline`：节数 2~4、每节 CBN/CEN/mustCover 非空、至少 1 个反转点标注、节字数预算加总≈目标字数。
- 新建 prompt `src/renderer/src/services/outline/prompts/system/short-story-prompt.ts`：番茄短故事口径——开篇即冲突（前 200 字入事）、情绪弧（压抑→升级→反转→宣泄/余韵）、反转点显式标注到节、单线叙事、按节分配字数预算；节数规则 ≤8000 字 2 节 / ≤20000 字 3 节 / 其余 4 节。
- 新建短篇字数区间解析（"短篇 (1-3万字)"标签 → 数值区间），不动 `parseWordCountRange` 万级解析本体。
- 测试 `services/outline/generators/__tests__/short-story-generator.test.ts`：照 `outline-stepper.test.ts` 的 `callStructuredTextMode` 回调注入模式。

### 第 3 步：开书管线接通 + 建书分支
- `src/renderer/src/composables/useTopicOpeningPipeline.ts`：`generateFromPrompt`（:61-86）/`expandSelectedDirection`（:88-130）按 `seed.length === 'short'` 路由到短篇生成器并切换字数区间（当前断点：只传 wordCountRange 不传 length）。
- `src/renderer/src/composables/useProjectCreator.ts` `buildPlotOutline`（:52-149）：短篇跳过四幕 act + subplot 节点，直接产出 chapter 型 PlotNode（透传 CBN/CPNs/CEN/mustCover，现有 chapter 节点结构已支持）。
- `CreateProjectDialog.vue` 加"长篇 / 短篇"选择（默认长篇），手动开书也能建短篇。
- 测试：`seed.length='short'` 路由断言（vi.mock 生成器）。

### 第 4 步：写作编排
- `src/renderer/src/services/writing/batchChapterRunner.ts` `resolveBatchChapterWordTarget`（:46-71）：加 `type === 'short'` 分支转调新函数 `shortStoryWordTarget`（篇目标字数 ÷ 节数均摊，末节收束允许 ×1.15 上浮），**不动 `calculateDynamicWordCount` 本体**（其 25 章高潮/黄金三章语义属长篇；短篇若走它会被"前 3 章恒 2600 字"钳死）。字数门禁沿用现有 [80%,118%] 比例区间。
- `useBatchWriter.ts`：新增短篇"写完整篇"入口 = `startBatchWriting(undefined, config, 全部节章节 ids)`（scope 模式）；`ensureOutlineRunwayAsync`（:780-827 滚动续纲）加 type 短篇跳过的保险分支。`checkEndingReadiness` 在 scope 模式下本就不被调用，不改。
- `ChapterWritingPipeline.ts` 卷纲注入已有单卷兜底（:847-857）、`creativeCompass` 前 3 章开篇锚对短篇全节生效，均零改动。
- 测试 `services/writing/__tests__/shortStoryWordTarget.test.ts`：照 `dynamicWordCount.test.ts` 纯函数模式。

### 第 5 步：UI
- `MainLayout.vue`：`primaryTabs`/`secondaryTabs`（:127-146，已是 computed）按 `type` 过滤——短篇 primary 留 节列表/大纲/角色，secondary（情绪/矛盾/爽点/八线）整体隐藏；"新建卷"按钮（:733-739）`v-if` 隐藏；左栏 1 卷下自然退化为节列表。
- 新建"复制全文 / 下载 .md"工具：`sortedChapters` 按 orderIndex 拼标题+正文，交互照抄 `AIPanel.vue` 既有 clipboard/Blob 模式，入口放顶栏（短篇项目显示）。
- `BatchWritingPanel.vue`：短篇项目显示"写完整篇"按钮。
- 书架 `ProjectList` 卡片加短篇标记。

## 边界与风险
- 长篇链路承诺零行为改动：短篇能力全部是新增文件或 `type==='short'` 正面分支。
- 判官/读者评审阈值与字数无耦合，直接沿用；AIChapterJudge 长篇规则族（终态重演等）无对应状态不触发。
- `rolling/` 滚动续纲、`MemoryOrchestrator`（近死代码）一期均不触碰。
- 风险最大点在第 2 步 prompt 质量（短篇节拍密度、反转点标注），靠轻量校验 + 测试固化的 schema 兜底，可用真实模型冒烟（REAL_AI=1）验证。

## 验证
- 每步跑 `npm test`（vitest，含新增单测）+ `npm run lint`。
- 最终用 `REAL_AI=1` 跑一次短篇真实开书→写完整篇冒烟（可选，按项目现有 closed-loop 模式）。