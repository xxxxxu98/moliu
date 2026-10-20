/**
 * 短篇开书链路回归（短故事一期）：
 * 1. buildPlotOutlineFromGenerated 在 storyType='short' 时只产 chapter 节点（跳过四幕/支线）；
 * 2. createProject({projectType:'short'}) 落 Project.type='short'，建出 2-4 个章节实体，
 *    plannedChapterCount 等于节数（短篇写作侧的规模真源）；
 * 3. adapter 对短篇大纲不走万级 parseWordCountRange（"5000-2万字"混合区间曾被误判成千万级）。
 */
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GeneratedOutline } from '@/types/inspiration';
import type { Project } from '@/types/project';
import type { ExecutableOutline } from '@/services/outline/types/executable-outline';

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { useProjectCreator, buildPlotOutlineFromGenerated } from '../useProjectCreator';
import { mapExecutableOutlineToGeneratedOutline } from '@/services/outline/adapters/executable-outline-adapter';

function installProjectApi(): { get: (id: string) => Project | undefined } {
  const store = new Map<string, Project>();
  const clone = (project: Project): Project => JSON.parse(JSON.stringify(project)) as Project;

  (window as unknown as { electronAPI: unknown }).electronAPI = {
    createProject: async (data: Project): Promise<Project> => {
      store.set(data.id, clone(data));
      return clone(data);
    },
    updateProject: async (id: string, updates: Partial<Project>): Promise<Project | null> => {
      const current = store.get(id);
      if (!current) return null;
      const merged: Project = {
        ...current,
        ...updates,
        metadata: { ...(current.metadata ?? {}), ...(updates.metadata ?? {}) },
      };
      store.set(id, clone(merged));
      return clone(merged);
    },
    getProject: async (id: string): Promise<Project | null> => {
      const project = store.get(id);
      return project ? clone(project) : null;
    },
    saveProject: async (project: Project): Promise<void> => {
      store.set(project.id, clone(project));
    },
    listProjects: async (): Promise<Project[]> => [...store.values()].map(clone),
  };

  return { get: id => store.get(id) };
}

function makeShortOutline(): GeneratedOutline {
  return {
    title: '夺子',
    synopsis: '月嫂揭开雇主家孩子身世',
    genres: ['世情'],
    styleKeywords: ['冷峻'],
    targetReaders: ['女频短篇读者'],
    coreEmotions: ['压抑', '宣泄'],
    chapters: [
      {
        title: '胎记',
        summary: '深夜喂奶发现胎记，起疑后被警告',
        number: 1,
        CBN: '深夜喂奶时发现耳后胎记',
        CPNs: ['翻旧照片比对'],
        CEN: '周母警告：不该看的别看',
        mustCover: ['胎记与照片一致', '周母警告'],
        forbiddenZones: ['不提前揭穿调包真相'],
        hookType: '悬念',
      },
      {
        title: '旧账',
        summary: '偷查出生记录，与周家周旋',
        number: 2,
        CBN: '宴席间隙潜入书房',
        CPNs: ['记录缺页', '笔迹比对'],
        CEN: '签名笔迹是周母自己的',
        mustCover: ['出生记录缺页', '笔迹比对结果'],
        hookType: '危机',
      },
      {
        title: '对峙',
        summary: '当庭对峙，反转揭穿，真相收束',
        number: 3,
        CBN: '家庭聚会上摊出底档',
        CPNs: ['周母反咬', '残片呈上'],
        CEN: '亲子鉴定落地，两家收场',
        mustCover: ['反转揭晓', '结局收束'],
        hookType: '反转',
        isClimax: true,
      },
    ],
    storyScale: {
      targetWordCount: '12500字',
      estimatedChapterCount: 3,
      averageWordsPerChapter: 4167,
      suggestedVolumeCount: 1,
      estimatedChaptersPerVolume: 3,
      startupPhaseRatio: '第一节',
      longformProgressionNote: '短篇完结：单篇内收束，无长线推进要求',
    },
    estimatedWordCount: 12_501,
  } as unknown as GeneratedOutline;
}

describe('buildPlotOutlineFromGenerated 短篇分支', () => {
  it("storyType='short' 只产 chapter 节点，跳过四幕与支线", () => {
    const outline = makeShortOutline();
    (outline as unknown as { subplots: unknown[] }).subplots = [
      { title: '支线', description: '短篇不该有', chapterRange: '1-2' },
    ];

    const shortNodes = buildPlotOutlineFromGenerated(outline, { storyType: 'short' });
    expect(shortNodes).toHaveLength(3);
    expect(shortNodes.every(node => node.type === 'chapter')).toBe(true);
    expect(shortNodes[0].CBN).toBe('深夜喂奶时发现耳后胎记');
    expect(shortNodes[2].isClimax).toBeTruthy();

    // 长篇（缺省）行为不变：四幕 + 支线 + 章
    const longNodes = buildPlotOutlineFromGenerated(outline);
    expect(longNodes.filter(node => node.type === 'act')).toHaveLength(4);
    expect(longNodes.filter(node => node.type === 'subplot')).toHaveLength(1);
    expect(longNodes.filter(node => node.type === 'chapter')).toHaveLength(3);
  });
});

describe('createProject projectType=short', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('落 Project.type 并建出 3 个章节实体、plannedChapterCount=3', async () => {
    const api = installProjectApi();
    const { createProject } = useProjectCreator();

    const projectId = await createProject(makeShortOutline(), { projectType: 'short' });
    expect(projectId).toBeTruthy();

    const project = api.get(projectId!);
    expect(project?.type).toBe('short');
    expect(project?.plotOutline.every(node => node.type === 'chapter')).toBe(true);
    expect(project?.metadata?.plannedChapterCount).toBe(3);
    expect(project?.metadata?.plannedWordCount).toBeLessThan(30_000);
  });
});

describe('mapExecutableOutlineToGeneratedOutline 短篇字数换算', () => {
  const shortExecutable = {
    title: '夺子',
    oneLiner: '月嫂揭开孩子身世',
    premise: '月嫂进入周家，层层揭开身世',
    positioning: {
      genreTags: ['世情'],
      targetReaders: ['女频短篇读者'],
      coreEmotions: ['压抑'],
      sellingPoints: ['身份反转'],
      styleKeywords: ['冷峻'],
    },
    storyScale: {
      targetWordCount: '12500字',
      estimatedChapterCount: 3,
      averageWordsPerChapter: 4167,
      suggestedVolumeCount: 1,
      estimatedChaptersPerVolume: 3,
      startupPhaseRatio: '第一节',
      longformProgressionNote: '',
    },
    storyEngine: {
      protagonistName: '林秀',
      protagonistStart: '月嫂',
      protagonistGoalLongTerm: '找回真相',
      protagonistGoalShortTerm: '查清身世',
      coreConflict: '真相对体面',
      escalationPath: [],
      failureCost: '永远失去真相',
    },
    volumePlan: [
      {
        volumeIndex: 1,
        chapterRange: { start: 1, end: 3 },
        title: '夺子',
        objective: '查清身世',
        coreConflict: '真相对体面',
        climax: '鉴定落地',
        reversal: '林秀才是真千金',
        endingHook: '她要找的是自己',
        protagonistGrowth: '隐忍到对峙',
        keyCharacters: ['林秀', '周母'],
        setupForeshadows: [],
        payoffForeshadows: [],
        relationshipShifts: [],
      },
    ],
    startupPack30: {
      openingHook: '深夜胎记',
      promiseToReader: '层层揭开',
      protagonistFirstImpression: '隐忍月嫂',
      firstMajorCoolPoint: '当众揭穿',
      firstConflictCycle: '胎记疑云',
      chapterBlocks: [],
    },
    keyCharacters: [
      {
        name: '林秀',
        role: 'protagonist',
        functionInStory: '月嫂',
        keyNeed: '',
        tensionWithProtagonist: '',
        revealTiming: '',
        publicGoal: '',
        hiddenNeed: '',
        fearOrWound: '',
        secret: '',
        turningPoint: '',
        arcStart: '',
        arcMid: '',
        arcEnd: '',
        resources: [],
        relationshipChanges: [],
      },
    ],
    foreshadowPlan: [],
    chapterBlueprints: [],
  } as unknown as ExecutableOutline;

  it("storyType='short' 时 estimatedWordCount=节数×每节字数，不被万级解析顶爆", () => {
    const mapped = mapExecutableOutlineToGeneratedOutline(shortExecutable, {
      targetWordCountRange: '5000-2万字',
      storyType: 'short',
    });
    expect(mapped.estimatedWordCount).toBe(3 * 4167);
    expect(mapped.storyScale?.estimatedChapterCount).toBe(3);
  });
});
