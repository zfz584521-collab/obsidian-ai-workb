import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { importTypeScript } from './helpers/import-typescript.mjs';

const entry = fileURLToPath(
    new URL('../src/video-generation/clips.ts', import.meta.url)
);

test('splits explicit storyboard blocks and keeps only visual prompts', async () => {
    const { splitVideoClips } = await importTypeScript(entry);
    const input = [
        '【画面1】清晨城市阳台，阳光洒在桌面上，镜头缓缓推进',
        '【文案】大家好，今天聊聊储能',
        '【画面2】特写电池模组，蓝色光效流动',
        '【文案】这是第二句口播'
    ].join('\n');

    const clips = splitVideoClips(input);
    assert.equal(clips.length, 2);
    assert.equal(clips[0].index, 0);
    assert.match(clips[0].prompt, /清晨城市阳台/);
    assert.doesNotMatch(clips[0].prompt, /大家好/);
    assert.match(clips[1].prompt, /特写电池模组/);
    assert.doesNotMatch(clips[1].prompt, /第二句口播/);
});

test('keeps matching narration script on each clip while prompt stays visual-only', async () => {
    const { splitVideoClips } = await importTypeScript(entry);
    const input = [
        '【画面1】清晨城市阳台，阳光洒在桌面上，镜头缓缓推进',
        '【口播】大家好，今天聊聊储能',
        '【画面2】特写电池模组，蓝色光效流动',
        '【口播】这是第二句口播'
    ].join('\n');

    const clips = splitVideoClips(input);
    assert.equal(clips.length, 2);
    assert.equal(clips[0].script, '大家好，今天聊聊储能');
    assert.equal(clips[1].script, '这是第二句口播');
    assert.doesNotMatch(clips[0].prompt, /大家好/);
    assert.doesNotMatch(clips[1].prompt, /第二句口播/);
});

test('splits ordered list items into clips', async () => {
    const { splitVideoClips } = await importTypeScript(entry);
    const input = [
        '1. 镜头一：海边日落，海浪拍打沙滩',
        '2. 镜头二：帆船起航，远景拉升'
    ].join('\n');

    const clips = splitVideoClips(input);
    assert.equal(clips.length, 2);
    assert.match(clips[0].prompt, /海边日落/);
    assert.match(clips[1].prompt, /帆船起航/);
});

test('falls back to blank-line paragraphs', async () => {
    const { splitVideoClips } = await importTypeScript(entry);
    const input = '一只橘猫趴在窗台打盹，暖阳特写\n\n无人机掠过雪山山脊，云雾流动';

    const clips = splitVideoClips(input);
    assert.equal(clips.length, 2);
    assert.match(clips[0].prompt, /橘猫/);
    assert.match(clips[1].prompt, /雪山/);
});

test('keeps a single paragraph as one clip', async () => {
    const { splitVideoClips } = await importTypeScript(entry);
    const clips = splitVideoClips('一段没有分段的连续提示词内容');
    assert.equal(clips.length, 1);
    assert.equal(clips[0].index, 0);
    assert.match(clips[0].prompt, /连续提示词/);
});

test('estimateClipDuration falls back to min duration without narration', async () => {
    const { estimateClipDuration } = await importTypeScript(entry);
    const options = { charsPerSecond: 4, minDuration: 5, maxDuration: 60 };
    assert.equal(estimateClipDuration(undefined, options), 5);
    assert.equal(estimateClipDuration('', options), 5);
});

test('estimateClipDuration estimates from spoken characters and strips punctuation', async () => {
    const { estimateClipDuration, countSpokenChars } = await importTypeScript(entry);
    const options = { charsPerSecond: 4, minDuration: 5, maxDuration: 60 };
    assert.equal(countSpokenChars('你好，世界！'), 4);
    // 40 字 ÷ 4 字/秒 = 10 秒
    assert.equal(estimateClipDuration('字'.repeat(40), options), 10);
});

test('estimateClipDuration clamps to min and max bounds', async () => {
    const { estimateClipDuration } = await importTypeScript(entry);
    const options = { charsPerSecond: 4, minDuration: 5, maxDuration: 30 };
    // 短句估算低于下限，兜底到最小时长
    assert.equal(estimateClipDuration('你好', options), 5);
    // 长文案估算超出上限，截断到最大时长
    const longScript = '字'.repeat(200);
    assert.equal(estimateClipDuration(longScript, options), 30);
});

test('returns empty list for blank input', async () => {
    const { splitVideoClips } = await importTypeScript(entry);
    assert.deepEqual(splitVideoClips(''), []);
    assert.deepEqual(splitVideoClips('   \n  '), []);
});

test('cleans heading markers from clip titles', async () => {
    const { splitVideoClips } = await importTypeScript(entry);
    const clips = splitVideoClips('### 镜头3 近景人物回眸\n人物居中，柔和侧光');
    assert.equal(clips.length, 1);
    assert.doesNotMatch(clips[0].title, /#/);
    assert.match(clips[0].title, /近景人物回眸/);
});
