import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

test('plugin prompt command asks video type, prepares text and waits for confirmation before writing', async () => {
    const opened = [];
    const { outputFiles } = await build({
        entryPoints: [fileURLToPath(new URL('../main.ts', import.meta.url))],
        bundle: true, platform: 'node', format: 'cjs', external: ['obsidian'], write: false
    });
    class Modal {
        open() { opened.push(this); }
    }
    const obsidian = { Modal, Plugin: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {}, ItemView: class {}, Notice: class {} };
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, () => obsidian);
    const plugin = new mod.exports.default();
    const file = { path: 'draft.md', basename: 'draft', extension: 'md' };
    const calls = [];
    plugin.videoGenerationWorkflow = {
        async preparePrompt(_target, voiceover) { calls.push(['prepare', voiceover]); return { success: true, file, prompt: 'draft prompt', voiceover }; },
        async writePrompt(value, target, voiceover) { calls.push([value, target, voiceover]); return { success: true }; },
        async run() { assert.fail('the prompt command must never submit a video'); }
    };
    await plugin.executeShortVideoPromptGeneration();
    assert.equal(opened.length, 1);

    // 第一步：选择口播视频类型，触发提示词准备
    await opened[0].onConfirm(true);
    assert.deepEqual(calls, [['prepare', true]]);
    assert.equal(opened.length, 2);
    assert.equal(opened[1].prompt, 'draft prompt');

    // 第二步：确认编辑后的提示词并写入笔记
    await opened[1].onConfirm('edited prompt');
    assert.deepEqual(calls, [['prepare', true], ['edited prompt', file, true]]);
});
