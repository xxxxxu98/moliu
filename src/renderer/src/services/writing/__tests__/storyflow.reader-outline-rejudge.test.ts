/**
 * 大纲读者评审重判（真实 AI）：生成轮大纲评委死于模型畸形输出（空响应/NaN）时，
 * 从 reader trace 提取当轮喂评的 context+outline 原文，按同口径离线重跑一次。
 *
 *   REAL_AI=1 MOLIU_REJUDGE_TRACE=<reader-trace.jsonl> MOLIU_REJUDGE_OUT=<out.jsonl> \
 *     npx vitest run src/renderer/src/services/writing/__tests__/storyflow.reader-outline-rejudge.test.ts
 *
 * 口径纪律（r17/r28 教训）：大纲分只认「渲染后大纲文档」喂评的口径——
 * 补测工具曾把 project.plotOutline 对象数组直接 JSON.stringify 喂评（54.3 伪影），
 * 与生成轮评委看到的文档完全不是一份东西。本 runner 只重放 trace 里的原 prompt。
 */
import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { isRealAiEnabled, readRealAiEnvConfig, createRealStructuredAI } from './realStructuredAI';
import { ReaderQualityJudge } from '@/services/story-runtime/readerQualityJudge';
import type { ReaderEvaluationContext } from '@/services/story-runtime/readerQualityJudge';

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

interface RejudgeOptions {
  tracePath: string;
  outPath: string;
}

function resolveOptions(): RejudgeOptions | null {
  const tracePath = process.env.MOLIU_REJUDGE_TRACE?.trim();
  if (!tracePath || !existsSync(tracePath)) return null;
  return {
    tracePath,
    outPath: process.env.MOLIU_REJUDGE_OUT?.trim() || 'temp/reader-rejudge/fallback.jsonl',
  };
}

async function runRejudge(options: RejudgeOptions): Promise<void> {
  const lines = readFileSync(options.tracePath, 'utf8').split('\n').filter(Boolean);
  const record = lines
    .map(line => JSON.parse(line) as { purpose?: string; prompt?: string })
    .find(item => item.purpose === 'reader-outline-judge');
  if (!record?.prompt) throw new Error('trace 中找不到 reader-outline-judge 记录');
  const payload = JSON.parse(record.prompt) as {
    context: ReaderEvaluationContext;
    outline: string;
  };
  if (!payload?.context || typeof payload.outline !== 'string') {
    throw new Error('trace prompt 缺少 context/outline 字段');
  }

  const ai = createRealStructuredAI(readRealAiEnvConfig());
  const judge = new ReaderQualityJudge(ai);
  // 模型畸形输出（空响应/维度 NaN）是瞬时形态：重试 3 次，仍失败则明确报错
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const evaluation = await judge.evaluateOutline({
        context: payload.context,
        outline: payload.outline,
      });
      mkdirSync(dirname(options.outPath), { recursive: true });
      appendFileSync(
        options.outPath,
        `${JSON.stringify({
          outline: true,
          score: evaluation.score,
          wouldStartReading: evaluation.wouldStartReading,
          confidence: evaluation.confidence,
          dimensions: evaluation.dimensions,
          issues: evaluation.issues.map(i => ({
            severity: i.severity,
            blocking: i.blocking,
            description: i.description.slice(0, 200),
          })),
          caliber: 'reader-eval-v1:trace-replay',
          attempt,
        })}\n`,
        'utf8',
      );
      console.info(
        `[reader-outline-rejudge] score=${evaluation.score} wouldStart=${evaluation.wouldStartReading} attempt=${attempt}`,
      );
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 200) : String(error);
      console.warn(`[reader-outline-rejudge] attempt ${attempt}/3 失败：${lastError}`);
    }
  }
  throw new Error(`大纲重判 3 次均失败：${lastError}`);
}

describe('读者大纲评审重判（真实 AI）', () => {
  it('从 reader trace 重放大纲评审', { timeout: 300_000 }, async () => {
    if (!isRealAiEnabled()) {
      console.info('[reader-outline-rejudge] REAL_AI 未开启，跳过');
      return;
    }
    const options = resolveOptions();
    if (!options) {
      console.info('[reader-outline-rejudge] MOLIU_REJUDGE_TRACE 未设置，跳过');
      return;
    }
    await runRejudge(options);
    expect(true).toBe(true);
  });
});
