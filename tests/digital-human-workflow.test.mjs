import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { importTypeScript } from './helpers/import-typescript.mjs';

const entry = fileURLToPath(
    new URL('../src/digital-human/workflow.ts', import.meta.url)
);
const file = { path: 'notes/script.md', extension: 'md', basename: 'script' };

const mp4 = {
    bytes: Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]),
    extension: 'mp4',
    mimeType: 'video/mp4'
};
const mp3 = {
    bytes: Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0x00]),
    extension: 'mp3',
    mimeType: 'audio/mpeg'
};

function settings(overrides = {}) {
    return {
        endpoint: 'https://api.example.com/v1',
        apiKey: 'key',
        model: 'avatar-model',
        aspectRatio: '1080x1920',
        duration: 15,
        timeout: 600,
        retryCount: 1,
        pollInterval: 5,
        maxPollAttempts: 120,
        defaultAvatarId: '',
        defaultVoiceId: '',
        ...overrides
    };
}

function harness(options = {}) {
    const events = [];
    const modified = [];
    const binaries = [];
    const app = {
        workspace: {
            getActiveFile: () => options.activeFile === undefined ? file : options.activeFile
        },
        vault: {
            read: async () => options.source === undefined ? '# 标题\n\n口播脚本内容' : options.source,
            modify: async (target, content) => modified.push({ path: target.path, content }),
            adapter: {
                exists: async path => options.existing?.has(path) || binaries.some(b => b.path === path),
                writeBinary: async (path, data) => binaries.push({ path, data })
            }
        }
    };
    const status = {
        setProcessing: value => events.push(['processing', value]),
        setProgress: (value, done, total) => events.push(['progress', value, done, total]),
        setCompleted: () => events.push(['completed']),
        setError: value => events.push(['error', value])
    };
    let providerRequest;
    const providerFactory = () => ({
        generate: async request => {
            providerRequest = request;
            return options.video || { ...mp4, audio: mp3 };
        }
    });
    return { app, status, providerFactory, events, modified, binaries, getProviderRequest: () => providerRequest };
}

test('extractAvatarCandidates 识别形象照片与声音样本并解析相对路径', async () => {
    const { extractAvatarCandidates } = await importTypeScript(entry);
    const markdown = [
        '![[portrait.jpg]]',
        '![[voice-sample.mp3]]',
        '![[notes/avatar.png]]',
        '![[draft.txt]]'
    ].join('\n');
    const candidates = extractAvatarCandidates(markdown, 'notes/script.md');
    assert.equal(candidates.length, 3);
    assert.deepEqual(candidates.map(c => c.kind), ['image', 'audio', 'image']);
    assert.equal(candidates[0].path, 'notes/portrait.jpg');
    assert.equal(candidates[0].name, 'portrait.jpg');
    assert.equal(candidates[1].path, 'notes/voice-sample.mp3');
    assert.equal(candidates[2].path, 'notes/avatar.png');
});

test('generate 落盘口播视频与配音并回写数字人口播小节', async () => {
    const { AvatarWorkflow } = await importTypeScript(entry);
    const h = harness();
    const workflow = new AvatarWorkflow(h.app, h.status, settings(), h.providerFactory);

    const avatar = { kind: 'photo', path: 'notes/portrait.jpg' };
    const voice = { kind: 'sample', path: 'notes/voice-sample.mp3' };
    const result = await workflow.generate(file, avatar, voice, '大家好，这是口播文案。');

    assert.equal(result.success, true);
    assert.match(result.outputPath, /notes\/script-assets\/avatar-01\.mp4$/);
    assert.match(result.audioPath, /notes\/script-assets\/voice-01\.mp3$/);

    const written = h.binaries.map(b => b.path);
    assert.ok(written.includes(result.outputPath));
    assert.ok(written.includes(result.audioPath));

    assert.equal(h.modified.length, 1);
    const content = h.modified[0].content;
    assert.match(content, /## AI 数字人口播/);
    assert.match(content, /!\[\[script-assets\/avatar-01\.mp4\]\]/);
    assert.match(content, /!\[\[script-assets\/voice-01\.mp3\]\]/);

    const request = h.getProviderRequest();
    assert.equal(request.script, '大家好，这是口播文案。');
    assert.equal(request.avatar.kind, 'photo');
    assert.equal(request.voice.kind, 'sample');
    assert.equal(request.aspectRatio, '1080x1920');
    assert.equal(request.duration, 15);
    assert.ok(h.events.some(e => e[0] === 'completed'));
});

test('generate 空文案时失败并上报错误', async () => {
    const { AvatarWorkflow } = await importTypeScript(entry);
    const h = harness();
    const workflow = new AvatarWorkflow(h.app, h.status, settings(), h.providerFactory);

    const result = await workflow.generate(file, { kind: 'avatarId', avatarId: 'av1' }, { kind: 'voiceId', voiceId: 'v1' }, '   ');

    assert.equal(result.success, false);
    assert.match(result.error, /文案不能为空/);
    assert.ok(h.events.some(e => e[0] === 'error'));
    assert.equal(h.binaries.length, 0);
});

test('resolveCandidates 无素材候选时返回失败', async () => {
    const { AvatarWorkflow } = await importTypeScript(entry);
    const h = harness({ source: '# 标题\n\n纯文字，没有任何嵌入素材。' });
    const workflow = new AvatarWorkflow(h.app, h.status, settings(), h.providerFactory);

    const resolved = await workflow.resolveCandidates(file);
    assert.equal(resolved.success, false);
    assert.match(resolved.error, /形象照片或声音样本/);
});
