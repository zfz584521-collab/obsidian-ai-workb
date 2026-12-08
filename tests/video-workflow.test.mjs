import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { importTypeScript } from './helpers/import-typescript.mjs';

const entry = fileURLToPath(
    new URL('../src/video-generation/workflow.ts', import.meta.url)
);
const file = { path: 'notes/script.md', extension: 'md', basename: 'script', parent: { path: 'notes' } };
const mp4 = {
    bytes: Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]),
    extension: 'mp4',
    mimeType: 'video/mp4'
};
const png = {
    bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    extension: 'png',
    mimeType: 'image/png'
};

function settings(overrides = {}) {
    return {
        provider: 'openai-compatible',
        endpoint: 'https://api.example.com/v1',
        apiKey: 'key',
        model: 'video-model',
        size: '1080x1920',
        duration: 5,
        timeout: 10,
        retryCount: 0,
        pollInterval: 1,
        maxPollAttempts: 2,
        ...overrides
    };
}

function harness(options = {}) {
    const events = [];
    const modified = [];
    const binaries = [];
    const app = {
        workspace: {
            getActiveFile: () => options.activeFile === undefined ? file : options.activeFile,
            getActiveViewOfType: () => options.selection ? {
                file,
                editor: { getSelection: () => options.selection }
            } : null
        },
        vault: {
            read: async () => options.source === undefined ? '# 标题\n\n短视频脚本内容' : options.source,
            modify: async (target, content) => modified.push({ path: target.path, content }),
            adapter: {
                exists: async path => options.existing?.has(path) || binaries.some(b => b.path === path),
                writeBinary: async (path, data) => binaries.push({ path, data }),
                getBasePath: () => options.basePath ?? '/vault'
            }
        }
    };
    const status = {
        setProcessing: value => events.push(['processing', value]),
        setProgress: (value, done, total) => events.push(['progress', value, done, total]),
        setCompleted: () => events.push(['completed']),
        setError: value => events.push(['error', value])
    };
    let promptInput = '';
    const promptBuilder = {
        build: async source => {
            promptInput = source;
            return options.prompt || 'cinematic vertical short video prompt';
        }
    };
    let providerRequest;
    const providerFactory = () => ({
        generate: async request => {
            providerRequest = request;
            return mp4;
        }
    });
    return {
        app, status, promptBuilder, providerFactory, events, modified, binaries,
        get promptInput() { return promptInput; },
        get providerRequest() { return providerRequest; }
    };
}

test('generates a video from the current note and inserts an Obsidian embed', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness();
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    const result = await workflow.run();

    assert.equal(result.success, true);
    assert.equal(result.outputPath, 'notes/script-assets/video-01.mp4');
    assert.equal(state.providerRequest.prompt, 'cinematic vertical short video prompt');
    assert.equal(state.providerRequest.size, '1080x1920');
    assert.equal(state.providerRequest.duration, 5);
    assert.equal(state.binaries[0].path, 'notes/script-assets/video-01.mp4');
    assert.match(state.modified[0].content, /!\[\[script-assets\/video-01\.mp4\]\]/);
});

test('uses selected script text when the editor has a selection', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({ selection: '选中的短视频脚本' });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    await workflow.run();

    assert.equal(state.promptInput, '选中的短视频脚本');
});

test('prepares an editable prompt without requesting video generation', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({ prompt: 'editable prompt draft' });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    const result = await workflow.preparePrompt();

    assert.equal(result.success, true);
    assert.equal(result.prompt, 'editable prompt draft');
    assert.equal(result.file.path, file.path);
    assert.equal(state.binaries.length, 0);
    assert.equal(state.modified.length, 0);
    assert.equal(state.providerRequest, undefined);
});

test('writes a prepared video prompt into the current note without requiring video settings', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({ prompt: 'editable prompt draft' });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder,
        settings({ apiKey: '', endpoint: 'http://evil.example' }),
        state.providerFactory
    );

    const prepared = await workflow.preparePrompt();
    const result = await workflow.writePrompt(prepared.prompt, prepared.file);

    assert.equal(prepared.success, true);
    assert.equal(result.success, true);
    assert.match(state.modified[0].content, /## AI 短视频提示词/);
    assert.match(state.modified[0].content, /editable prompt draft/);
    assert.equal(state.binaries.length, 0);
});

test('generates a video reference image with image settings and inserts an embed', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({ source: '# Title\n\n## AI 短视频提示词\n\nA vertical product video prompt\n' });
    let imageRequest;
    const imageProviderFactory = () => ({
        generate: async request => {
            imageRequest = request;
            return png;
        }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app,
        state.status,
        state.promptBuilder,
        settings({ apiKey: '', endpoint: 'http://evil.example' }),
        state.providerFactory,
        undefined,
        { endpoint: 'https://image.example.com/v1', apiKey: 'image-key', model: 'image-model', size: '1024x1024', timeout: 10 },
        imageProviderFactory
    );

    const result = await workflow.generateImage();

    assert.equal(result.success, true);
    assert.equal(result.outputPath, 'notes/script-assets/video-reference-01.png');
    assert.equal(imageRequest.prompt, 'A vertical product video prompt');
    assert.equal(imageRequest.size, '1024x1024');
    assert.equal(state.providerRequest, undefined);
    assert.equal(state.binaries[0].path, 'notes/script-assets/video-reference-01.png');
    assert.match(state.modified[0].content, /!\[\[script-assets\/video-reference-01\.png\]\]/);
});

test('generates a video from a confirmed editable prompt', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness();
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    const result = await workflow.runWithPrompt('confirmed prompt', file);

    assert.equal(result.success, true);
    assert.equal(state.promptInput, '');
    assert.equal(state.providerRequest.prompt, 'confirmed prompt');
    assert.equal(state.binaries[0].path, 'notes/script-assets/video-01.mp4');
    assert.match(state.modified[0].content, /!\[\[script-assets\/video-01\.mp4\]\]/);
});

test('rejects missing settings before requesting a video', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness();
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder,
        settings({ apiKey: '', endpoint: 'http://evil.example' }),
        state.providerFactory
    );

    const result = await workflow.run();

    assert.equal(result.success, false);
    assert.equal(state.binaries.length, 0);
    assert.equal(state.modified.length, 0);
});

test('resolveClips splits the prompt block into selectable clips', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: '# Title\n\n## AI 短视频提示词\n\n【画面1】清晨阳台，阳光缓缓推进\n【文案】口播一\n【画面2】电池模组，蓝色光效流动\n'
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    const resolved = await workflow.resolveClips();

    assert.equal(resolved.success, true);
    assert.equal(resolved.clips.length, 2);
    assert.match(resolved.clips[0].prompt, /清晨阳台/);
    assert.doesNotMatch(resolved.clips[0].prompt, /口播一/);
    assert.equal(resolved.file.path, file.path);
});

test('generates reference images only for selected clips', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: '# Title\n\n## AI 短视频提示词\n\n【画面1】清晨阳台，阳光缓缓推进\n【画面2】电池模组，蓝色光效流动\n'
    });
    const requests = [];
    const imageProviderFactory = () => ({
        generate: async request => {
            requests.push(request);
            return png;
        }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app,
        state.status,
        state.promptBuilder,
        settings({ apiKey: '', endpoint: 'http://evil.example' }),
        state.providerFactory,
        undefined,
        { endpoint: 'https://image.example.com/v1', apiKey: 'image-key', model: 'image-model', size: '1024x1024', timeout: 10 },
        imageProviderFactory
    );

    const resolved = await workflow.resolveClips();
    const result = await workflow.generateImagesForClips(resolved.file, [resolved.clips[1]]);

    assert.equal(result.success, true);
    assert.equal(result.successCount, 1);
    assert.equal(requests.length, 1);
    assert.match(requests[0].prompt, /电池模组/);
    assert.equal(state.binaries[0].path, 'notes/script-assets/video-reference-01.png');
    assert.match(state.modified[0].content, /片段 2：/);
});

test('generates videos for every selected clip in order', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: '# Title\n\n## AI 短视频提示词\n\n【画面1】清晨阳台，阳光缓缓推进\n【画面2】电池模组，蓝色光效流动\n'
    });
    const requests = [];
    const providerFactory = () => ({
        generate: async request => {
            requests.push(request);
            return mp4;
        }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), providerFactory
    );

    const resolved = await workflow.resolveClips();
    const result = await workflow.runForClips(resolved.file, resolved.clips);

    assert.equal(result.success, true);
    assert.equal(result.successCount, 2);
    assert.equal(requests.length, 2);
    assert.match(requests[0].prompt, /清晨阳台/);
    assert.match(requests[1].prompt, /电池模组/);
    assert.equal(state.binaries[0].path, 'notes/script-assets/video-01.mp4');
    assert.equal(state.binaries[1].path, 'notes/script-assets/video-02.mp4');
});

test('mergeClips concatenates selected assets and embeds the merged video', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: [
            '# Title',
            '',
            '## AI 生成短视频',
            '',
            '![[script-assets/video-01.mp4]]',
            '![[script-assets/video-02.mp4]]',
            '',
            '## AI 合成长视频',
            '',
            '![[script-assets/video-merged-01.mp4]]'
        ].join('\n'),
        basePath: '/vault'
    });
    const mergerCalls = [];
    const mergerFactory = () => ({
        merge: async (inputs, output) => { mergerCalls.push({ inputs, output }); }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory,
        undefined, undefined, undefined, mergerFactory
    );

    const resolved = await workflow.resolveMergeCandidates();

    assert.equal(resolved.success, true);
    assert.equal(resolved.assets.length, 2);

    const result = await workflow.mergeClips(resolved.file, resolved.assets);

    assert.equal(result.success, true);
    assert.equal(result.outputPath, 'notes/script-assets/video-merged-01.mp4');
    assert.deepEqual(mergerCalls[0].inputs, [
        '/vault/notes/script-assets/video-01.mp4',
        '/vault/notes/script-assets/video-02.mp4'
    ]);
    assert.equal(mergerCalls[0].output, '/vault/notes/script-assets/video-merged-01.mp4');
    assert.match(state.modified[0].content, /## AI 合成长视频/);
    assert.match(state.modified[0].content, /!\[\[script-assets\/video-merged-01\.mp4\]\]/);
});

test('mergeClips rejects a single selected asset without calling the merger', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: [
            '# Title',
            '',
            '## AI 生成短视频',
            '',
            '![[script-assets/video-01.mp4]]',
            '![[script-assets/video-02.mp4]]'
        ].join('\n')
    });
    let mergerCalls = 0;
    const mergerFactory = () => ({
        merge: async () => { mergerCalls += 1; }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory,
        undefined, undefined, undefined, mergerFactory
    );

    const resolved = await workflow.resolveMergeCandidates();
    const result = await workflow.mergeClips(resolved.file, [resolved.assets[0]]);

    assert.equal(result.success, false);
    assert.match(result.error, /至少需要选择 2 个/);
    assert.equal(mergerCalls, 0);
});

test('continues after a clip fails and summarizes counts', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: '# Title\n\n## AI 短视频提示词\n\n【画面1】第一个镜头\n【画面2】第二个镜头\n'
    });
    let calls = 0;
    const providerFactory = () => ({
        generate: async () => {
            calls += 1;
            if (calls === 1) throw new Error('任务失败');
            return mp4;
        }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), providerFactory
    );

    const resolved = await workflow.resolveClips();
    const result = await workflow.runForClips(resolved.file, resolved.clips);

    assert.equal(result.success, true);
    assert.equal(result.successCount, 1);
    assert.equal(result.failureCount, 1);
    assert.equal(state.binaries.length, 1);
    assert.match(result.errors[0], /片段 1/);
});

test('preparePrompt passes the voiceover flag to the prompt builder', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness();
    let captured;
    const promptBuilder = {
        build: async (_source, options) => { captured = options; return 'draft prompt'; }
    };
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, promptBuilder, settings(), state.providerFactory
    );

    const result = await workflow.preparePrompt(undefined, true);

    assert.equal(result.success, true);
    assert.equal(result.voiceover, true);
    assert.deepEqual(captured, { voiceover: true });
});

test('writePrompt records the voiceover tag in the note', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({ source: '# 标题\n\n正文' });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder,
        settings({ apiKey: '', endpoint: 'http://evil.example' }),
        state.providerFactory
    );

    const prepared = await workflow.preparePrompt(undefined, true);
    const result = await workflow.writePrompt(prepared.prompt, prepared.file, true);

    assert.equal(result.success, true);
    assert.match(state.modified[0].content, /## AI 短视频提示词/);
    assert.match(state.modified[0].content, /> 口播视频/);
});

test('resolveClips detects the voiceover tag and keeps the matching narration', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: '# Title\n\n## AI 短视频提示词\n\n> 口播视频\n【画面1】清晨阳台\n【口播】口播一\n'
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    const resolved = await workflow.resolveClips();

    assert.equal(resolved.success, true);
    assert.equal(resolved.voiceover, true);
    assert.equal(resolved.clips[0].script, '口播一');
    assert.doesNotMatch(resolved.clips[0].prompt, /口播视频/);
});

test('runForClips sends the matching narration script to the video provider', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: '# Title\n\n## AI 短视频提示词\n\n> 口播视频\n【画面1】清晨阳台，阳光推进\n【口播】大家好，今天聊储能\n'
    });
    const requests = [];
    const providerFactory = () => ({
        generate: async request => { requests.push(request); return mp4; }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), providerFactory
    );

    const resolved = await workflow.resolveClips();
    const result = await workflow.runForClips(resolved.file, resolved.clips);

    assert.equal(result.success, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].script, '大家好，今天聊储能');
});

test('runForClips adapts clip duration to narration length; picture-only keeps default', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const longScript = '字'.repeat(40); // 40 字 ÷ 4 字/秒 = 10 秒
    const state = harness({
        source: [
            '# Title',
            '',
            '## AI 短视频提示词',
            '',
            '> 口播视频',
            '【画面1】清晨阳台',
            `【口播】${longScript}`,
            '【画面2】电池模组，蓝色光效流动'
        ].join('\n')
    });
    const requests = [];
    const providerFactory = () => ({
        generate: async request => { requests.push(request); return mp4; }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), providerFactory
    );

    const resolved = await workflow.resolveClips();
    const result = await workflow.runForClips(resolved.file, resolved.clips);

    assert.equal(result.success, true);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].duration, 10);
    assert.equal(requests[0].script, longScript);
    // 纯画面片段没有口播，沿用兜底时长 5 秒
    assert.equal(requests[1].duration, 5);
    assert.equal(requests[1].script, undefined);
});

test('resolveClips separates image and audio embeds into avatar and voice candidates', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: [
            '# Title',
            '',
            '## AI 短视频提示词',
            '',
            '【画面1】清晨阳台',
            '',
            '![[avatar.png]]',
            '![[voice.mp3]]'
        ].join('\n')
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    const resolved = await workflow.resolveClips();

    assert.equal(resolved.success, true);
    assert.equal(resolved.avatarCandidates.length, 1);
    assert.equal(resolved.voiceCandidates.length, 1);
    assert.match(resolved.avatarCandidates[0].path, /avatar\.png$/);
    assert.match(resolved.voiceCandidates[0].path, /voice\.mp3$/);
});

test('runForClips passes the bound avatar and voice to every clip request', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness({
        source: '# Title\n\n## AI 短视频提示词\n\n【画面1】清晨阳台\n【画面2】电池模组\n'
    });
    const requests = [];
    const providerFactory = () => ({
        generate: async request => { requests.push(request); return mp4; }
    });
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), providerFactory
    );

    const resolved = await workflow.resolveClips();
    const binding = {
        avatar: { kind: 'photo', path: 'notes/avatar.png' },
        voice: { kind: 'sample', path: 'notes/voice.mp3' }
    };
    const result = await workflow.runForClips(resolved.file, resolved.clips, binding);

    assert.equal(result.success, true);
    assert.equal(requests.length, 2);
    for (const request of requests) {
        assert.deepEqual(request.avatar, binding.avatar);
        assert.deepEqual(request.voice, binding.voice);
    }
});

test('importAsset writes the local file into the note asset folder and returns a candidate', async () => {
    const { VideoGenerationWorkflow } = await importTypeScript(entry);
    const state = harness();
    const workflow = new VideoGenerationWorkflow(
        state.app, state.status, state.promptBuilder, settings(), state.providerFactory
    );

    const data = new Uint8Array([1, 2, 3, 4]).buffer;
    const image = await workflow.importAsset({ name: 'avatar.png', data }, 'image');
    const voice = await workflow.importAsset({ name: 'sample.mp3', data }, 'audio');

    assert.equal(image.kind, 'image');
    assert.match(image.path, /avatar-01\.png$/);
    assert.equal(voice.kind, 'audio');
    assert.match(voice.path, /voice-01\.mp3$/);
    assert.equal(state.binaries[0].data, data);
    assert.equal(state.binaries[1].data, data);
});
