import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { importTypeScript } from './helpers/import-typescript.mjs';

const entry = fileURLToPath(
    new URL('../src/video-generation/merger.ts', import.meta.url)
);

test('extracts video embeds in document order and resolves relative paths', async () => {
    const { extractVideoAssets } = await importTypeScript(entry);
    const markdown = [
        '## AI 生成短视频',
        '',
        '![[script-assets/video-01.mp4]]',
        '![[video-02.webm]]',
        '![[script-assets/clip-03.mov]]',
        '![[script-assets/reference-01.png]]'
    ].join('\n');

    const assets = extractVideoAssets(markdown, 'notes/script.md');

    assert.equal(assets.length, 3);
    assert.equal(assets[0].path, 'notes/script-assets/video-01.mp4');
    assert.equal(assets[1].path, 'notes/video-02.webm');
    assert.equal(assets[2].path, 'notes/script-assets/clip-03.mov');
    assert.equal(assets[0].index, 0);
    assert.equal(assets[2].index, 2);
    assert.match(assets[1].name, /video-02\.webm/);
});

test('ignores videos listed under the merged-video section', async () => {
    const { extractVideoAssets } = await importTypeScript(entry);
    const markdown = [
        '## AI 生成短视频',
        '',
        '![[assets/video-01.mp4]]',
        '![[assets/video-02.mp4]]',
        '',
        '## AI 合成长视频',
        '',
        '![[assets/video-merged-01.mp4]]'
    ].join('\n');

    const assets = extractVideoAssets(markdown, 'script.md');

    assert.equal(assets.length, 2);
    assert.ok(!assets.some(a => a.path.includes('video-merged')));
});

test('returns empty list when there are no video embeds', async () => {
    const { extractVideoAssets } = await importTypeScript(entry);
    assert.deepEqual(extractVideoAssets('![[image.png]]\n\n纯文本', 'script.md'), []);
});

test('merger rejects fewer than two inputs before invoking ffmpeg', async () => {
    const { FfmpegVideoMerger } = await importTypeScript(entry);
    let calls = 0;
    const merger = new FfmpegVideoMerger('ffmpeg', async () => {
        calls += 1;
        return 0;
    });

    await assert.rejects(() => merger.merge(['only-one.mp4'], 'out.mp4'), /至少需要 2 个/);
    assert.equal(calls, 0);
});

test('merger invokes ffmpeg with concat demuxer and output path', async () => {
    const { FfmpegVideoMerger } = await importTypeScript(entry);
    const outDir = join(tmpdir(), 'ai-workbench-merger-test');
    const calls = [];
    const merger = new FfmpegVideoMerger('custom-ffmpeg', async (command, args) => {
        calls.push({ command, args });
        return 0;
    });

    await merger.merge(
        [join(outDir, 'a.mp4'), join(outDir, 'b.mp4')],
        join(outDir, 'out.mp4')
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, 'custom-ffmpeg');
    assert.match(calls[0].args.join(' '), /-f concat -safe 0/);
    assert.match(calls[0].args.join(' '), /out\.mp4/);
});
