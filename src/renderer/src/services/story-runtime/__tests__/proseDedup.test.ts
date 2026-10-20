import { describe, expect, it } from 'vitest';

import { dedupProse } from '../proseDedup';

describe('dedupProse 正文确定性去重', () => {
  it('空/纯空白输入返回空串', () => {
    expect(dedupProse('')).toBe('');
    expect(dedupProse('   \n\n  ')).toBe('');
  });

  it('无重复的正文原样返回（不误伤）', () => {
    const prose = '陈渡睁开眼，发现自己跪在公堂上。\n\n师爷把认罪书推到他面前。';
    expect(dedupProse(prose)).toBe(prose);
  });

  it('① 相邻段落完全相同 → 删除重复段', () => {
    const prose = ['陈渡走进军工坊。', '陈渡走进军工坊。', '老匠人都在摸鱼。'].join(
      '\n\n'
    );
    const expected = '陈渡走进军工坊。\n\n老匠人都在摸鱼。';
    expect(dedupProse(prose)).toBe(expected);
  });

  it('② 段内连续相同句 → 折叠为一句（治「签也得签」类重复）', () => {
    const prose = '师爷冷笑。师爷冷笑。师爷冷笑。他签了字。';
    expect(dedupProse(prose)).toBe('师爷冷笑。他签了字。');
  });

  it('② 段内连续重复但跨标点仍判定为同句', () => {
    const prose = '你完蛋了！你完蛋了！你完蛋了！';
    expect(dedupProse(prose)).toBe('你完蛋了！');
  });

  it('② 段末同一台词连续重复 → 折叠（治 ch1 实测「你签也得签」章末重复）', () => {
    // 模拟真实 case：正文叙述 + 章末师爷台词原样重复两次
    const prose =
      '烛影在墙上晃动。陈渡闭上眼。公堂上只剩下师爷的冷笑：你签也得签，不签也得签！你签也得签，不签也得签！';
    const result = dedupProse(prose);
    // 连续重复的台词折叠为一次
    expect(result.match(/你签也得签/g)?.length).toBe(1);
  });

  it('③ 章末段与前文中间段整段相同 → 删除章末段（首尾呼应除外）', () => {
    const prose = [
      '开场独有内容。',
      '中段：师爷拍桌，认罪书摊开。',
      '中段：师爷拍桌，认罪书摊开。',
    ].join('\n\n');
    const result = dedupProse(prose);
    const paras = result.split('\n\n');
    // 章末段==中段（非首段）→ 删除章末段；相邻段重复也删了中段的一份
    expect(paras.some(p => p.includes('开场'))).toBe(true);
    expect(paras.some(p => p.includes('中段'))).toBe(true);
    expect(paras.filter(p => p.includes('中段'))).toHaveLength(1);
  });

  it('回归保护：首尾呼应（末段==首段）不被误删', () => {
    const prose = [
      '这一夜，谁也没睡。',
      '中间发生了许多事。',
      '这一夜，谁也没睡。',
    ].join('\n\n');
    // 首尾段相同属于修辞呼应，应完整保留
    expect(dedupProse(prose)).toBe(prose);
  });

  it('回归保护：排比（间隔重复，非相邻）不被误删', () => {
    // 「他来了」间隔出现，非连续相邻，应保留排比效果
    const prose = '他来了。风停了。他来了。雨住了。他来了。';
    expect(dedupProse(prose)).toBe(prose);
  });

  it('回归保护：仅 1-2 段时不做章末去重', () => {
    const prose = '第一段。第二段。';
    expect(dedupProse(prose)).toBe(prose);
  });

  it('混合场景：相邻段重复 + 段内连续重复同时存在', () => {
    const prose = [
      '陈渡被押进来。',
      '陈渡被押进来。',
      '师爷拍桌。师爷拍桌。认罪书摊开。',
    ].join('\n\n');
    const result = dedupProse(prose);
    const paras = result.split('\n\n');
    expect(paras[0]).toBe('陈渡被押进来。');
    expect(paras[1]).toBe('师爷拍桌。认罪书摊开。');
  });

  // ---- r27-S2-01 受害样本回归（2026-10-18，GLM-5.3《耳后那颗痣》ch2）----
  // 扩写路径把前文段落的压缩变体整段重发 / 段首回声，完全相同去重抓不到。

  it('④ 段首回声剥离：后段首句是前段近邻变体（增删数字）→ 剥掉首句保留其余', () => {
    const prose = [
      '孩子跑出门去上学，鞋底在门厅磕出两声脆响。',
      '孩子跑出门，鞋底在门厅磕出两声脆响。她回身收拾房间，先到楼梯口听了听，楼下没人，才从口袋里摸出一个早备好的白信封。',
    ].join('\n\n');
    const paras = dedupProse(prose).split('\n\n');
    expect(paras).toHaveLength(2);
    expect(paras[0]).toBe('孩子跑出门去上学，鞋底在门厅磕出两声脆响。');
    expect(paras[1]).toBe('她回身收拾房间，先到楼梯口听了听，楼下没人，才从口袋里摸出一个早备好的白信封。');
  });

  it('④ 整段即一句回声（近邻变体、非完全相同）→ 整段丢弃', () => {
    const prose = [
      '孩子跑出门去上学，鞋底在门厅磕出两声脆响。',
      '孩子跑出门，鞋底在门厅磕出两声脆响。',
    ].join('\n\n');
    const paras = dedupProse(prose).split('\n\n');
    expect(paras).toHaveLength(1);
    expect(paras[0]).toContain('去上学');
  });

  it('④ 回归保护：近邻变体但相似度不足（排比式呼应）不剥', () => {
    const prose = [
      '暮色里他回头看了一眼城墙，没有说话。',
      '她回头看了一眼城墙，转身走进了巷子深处。',
    ].join('\n\n');
    expect(dedupProse(prose)).toBe(prose);
  });

  it('⑤ 短窗复述删除：短段每句都被前 3 段内某段包含 → 整段删除（r27 书包/红领巾）', () => {
    const prose = [
      '等沈越下楼吃早饭，她把孩子的书包、红领巾、水壶一样样摆到玄关柜上，红领巾要折三折，压在书包最上层，这是她给自己立下的规矩：活干到无可挑剔，才没人来挑她。',
      '豆浆磨得细，她自己先尝了一口，甜淡正好，才盛出来晾着。孩子下楼吃饭的动静她听在耳朵里，手上把书包、水壶一样样摆到玄关柜上。',
      '红领巾要折三折，压在书包最上层。这是她给自己立下的规矩：活干到无可挑剔，才没人来挑她。',
      '送孩子上学的路，她主动揽了下来。',
    ].join('\n\n');
    const paras = dedupProse(prose).split('\n\n');
    expect(paras).toHaveLength(3);
    expect(paras.some(p => p.startsWith('红领巾要折三折'))).toBe(false);
    expect(paras.some(p => p.includes('送孩子上学的路'))).toBe(true);
  });

  it('⑤ 回归保护：短标语段（键长不足）的刻意复沓不删', () => {
    const prose = ['风把旗子吹得笔直。', '战鼓响了三通。', '风把旗子吹得笔直。', '他举起了刀。'].join('\n\n');
    expect(dedupProse(prose)).toBe(prose);
  });
});
