import { describe, expect, it } from 'vitest';

import {
  repairQuoteFragmentedParagraphs,
  sanitizeSceneDraftParagraphs,
} from '../stripDraftLeakage';

/**
 * r27-S2-02 受害样本回归（2026-10-18，GLM-5.3 正式版《耳后那颗痣》ch3）：
 * 模型在 InPlaceChapterExpand 的 JSON 段落输出里把对白弯引号写成 ASCII 双引号，
 * 解析器把直引号当字符串边界——一句话碎成三段、引号全失。本组用例全部取自
 * 该章 trace 原始 fragments（temp/ch3-expand-raw.txt），防「同一个坑摔两次」。
 */
describe('repairQuoteFragmentedParagraphs 引号碎裂重组', () => {
  it('形态1：叙述流进引号词（存的是｜赵护士｜三个字。）', () => {
    const fragments = [
      '指节悬在门铃上方，周桂芝没有按下去。她把手机掏了出来，屏幕上赵秀芹的号码存的是',
      '赵护士',
      '三个字。进这个门之前，还有一通电话要打。',
    ];
    expect(repairQuoteFragmentedParagraphs(fragments)).toEqual([
      '指节悬在门铃上方，周桂芝没有按下去。她把手机掏了出来，屏幕上赵秀芹的号码存的是\u201C赵护士\u201D三个字。进这个门之前，还有一通电话要打。',
    ]);
  });

  it('形态1：说了句｜你们先吃｜，脚步声…（C 以逗号续接）', () => {
    const fragments = [
      '电话响到第三声就接了。赵秀芹的声音从城东传过来，压得低，背景里有炒菜的动静，油下锅的滋啦一声，随即是她跟家里人说了句',
      '你们先吃',
      '，脚步声挪进了另一个屋子。',
    ];
    expect(repairQuoteFragmentedParagraphs(fragments)).toEqual([
      '电话响到第三声就接了。赵秀芹的声音从城东传过来，压得低，背景里有炒菜的动静，油下锅的滋啦一声，随即是她跟家里人说了句\u201C你们先吃\u201D，脚步声挪进了另一个屋子。',
    ]);
  });

  it('形态3 连续折叠：“赵护士，”叙述…才出来，“你这句话…”（对白被叙述打断）', () => {
    const fragments = [
      '赵护士，',
      '周桂芝喉咙发紧，话在嗓子里滚了一下才出来，',
      '你这句话，抵得上十年药钱。',
    ];
    expect(repairQuoteFragmentedParagraphs(fragments)).toEqual([
      '\u201C赵护士，\u201D周桂芝喉咙发紧，话在嗓子里滚了一下才出来，\u201C你这句话，抵得上十年药钱。\u201D',
    ]);
  });

  it('形态2：段末冒号引出对白（说：｜台词）', () => {
    const fragments = ['林曼挨着儿子坐，笑着对满桌宾客说：', '你们看这孩子，耳朵后头这块记，跟他爸小时候长的一模一样。'];
    expect(repairQuoteFragmentedParagraphs(fragments)).toEqual([
      '林曼挨着儿子坐，笑着对满桌宾客说：\u201C你们看这孩子，耳朵后头这块记，跟他爸小时候长的一模一样。\u201D',
    ]);
  });

  it('形态2 不吞并：下一段已带开引号（合法换段对白）', () => {
    const fragments = ['她压低声音说：', '\u201C你到底看见了什么？\u201D'];
    expect(repairQuoteFragmentedParagraphs(fragments)).toEqual(fragments);
  });

  it('合法完整段落原样保留（不误伤排比/呼应/正常分段）', () => {
    const legit = [
      '她数着脚步声远去，数到数不清了。',
      '他来了。风停了。',
      '他来了。雨住了。',
      '\u201C你签也得签，不签也得签！\u201D师爷冷笑。',
    ];
    expect(repairQuoteFragmentedParagraphs(legit)).toEqual(legit);
  });

  it('r27 ch3 实测序列（前 8 个 fragments）重建为可读段落', () => {
    const fragments = [
      '指节悬在门铃上方，周桂芝没有按下去。铁门里头飘出蛋糕的甜香和一屋子人声。她把手机掏了出来，屏幕上赵秀芹的号码存的是',
      '赵护士',
      '三个字。进这个门之前，还有一通电话要打。',
      '电话响到第三声就接了。赵秀芹的声音从城东传过来，压得低，背景里有炒菜的动静，随即是她跟家里人说了句',
      '你们先吃',
      '，脚步声挪进了另一个屋子。',
      '大妹子，到门口了？',
      '到了。',
    ];
    const repaired = repairQuoteFragmentedParagraphs(fragments);
    // 前两组碎裂重组为完整段；两个独立短对白行保留为独立段（残留无引号形态交门禁反馈）
    expect(repaired[0]).toContain('\u201C赵护士\u201D三个字');
    expect(repaired[1]).toContain('\u201C你们先吃\u201D，脚步声');
    expect(repaired.length).toBe(4);
  });
});

describe('sanitizeSceneDraftParagraphs 接线（碎裂重组在清洗出口生效）', () => {
  it('schema 清洗 + 引号碎裂重组同时工作', () => {
    const paragraphs = [
      '正文一段完整。',
      '屏幕上赵秀芹的号码存的是',
      '赵护士',
      '三个字。她按了下去。',
    ];
    const result = sanitizeSceneDraftParagraphs(paragraphs);
    expect(result).toEqual([
      '正文一段完整。',
      '屏幕上赵秀芹的号码存的是\u201C赵护士\u201D三个字。她按了下去。',
    ]);
  });
});
