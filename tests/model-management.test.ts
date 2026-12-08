import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS } from '../src/types';
import { activeModel, blankProfile, migrateModelSettings, removeModelProfile, saveModelProfile,
    syncActiveProfileToLegacy, type ModelKind, type ModelProtocol } from '../src/services/model-profiles';
import { dashscopeEndpoint, filterModelPresets, modelCatalog } from '../src/services/model-catalog';
import { ModelTester } from '../src/services/model-test';
import { ModelRequestError } from '../src/services/model-http';

const key = 'fake-secret-test-key';
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
const mp4 = Uint8Array.from([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0]);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const artifact = 'https://assets.example.test/result';

test('migrates configured legacy values, preserves defaults and deactivates deleted connections', () => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    Object.assign(settings.api, { apiKey: key, headers: { 'X-Legacy': 'keep' } });
    Object.assign(settings.videos, { apiKey: key, size: '1080x1920', duration: 10, retryCount: 3 });
    migrateModelSettings(settings, false);
    assert.deepEqual(settings.profiles.map(profile => profile.kind), ['chat', 'video']);
    const old = activeModel(settings, 'video')!;
    const extra = { ...blankProfile('video'), apiKey: 'another-key' };
    saveModelProfile(settings, extra);
    assert.equal(settings.activeProfile.video, old.id);
    syncActiveProfileToLegacy(settings);
    assert.equal(settings.videos.duration, 10);
    assert.equal(settings.videos.retryCount, 3);
    assert.equal(settings.api.headers['X-Legacy'], 'keep');
    assert.equal(settings.images.apiKey, '');
    const ids = settings.profiles.map(profile => profile.id);
    migrateModelSettings(settings, true);
    assert.deepEqual(settings.profiles.map(profile => profile.id), ids);
    removeModelProfile(settings, old, extra.id);
    syncActiveProfileToLegacy(settings);
    assert.equal(settings.videos.apiKey, 'another-key');
    removeModelProfile(settings, extra);
    syncActiveProfileToLegacy(settings);
    assert.equal(settings.videos.apiKey, '');
    assert.equal(settings.api.apiKey, key);
});

test('an older vendor-labeled preset stays on its original compatible endpoint', () => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    const old = { ...blankProfile('image'), provider: 'doubao-image', protocol: undefined, endpoint: 'https://custom.example/v1' };
    settings.profiles = [old];
    settings.activeProfile = { chat: old.id, image: old.id, video: '' };
    migrateModelSettings(settings, true);
    assert.equal(settings.activeProfile.chat, '');
    assert.equal(old.protocol, 'compatible');
    assert.equal(old.endpoint, 'https://custom.example/v1');
});

test('catalog search and regional endpoint overrides', () => {
    assert.deepEqual(filterModelPresets('video', 'runway kLiNg').map(preset => preset.model), ['kling_4']);
    assert.equal(dashscopeEndpoint('text', 'ap-southeast-1', ''), 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
    assert.equal(dashscopeEndpoint('media', 'cn-beijing', 'demo'), 'https://demo.cn-beijing.maas.aliyuncs.com/api/v1');
});

type Capture = { url: URL; method: string; body: any; headers: Headers };
function mockFetch(handler: (request: Capture) => Response | Promise<Response>) {
    const requests: Capture[] = [];
    const fetchFn: typeof fetch = async (input, init) => {
        const request = { url: new URL(String(input)), method: init?.method ?? 'GET',
            headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : undefined };
        requests.push(request);
        return handler(request);
    };
    return { fetchFn, requests };
}

function draft(kind: ModelKind, protocol: ModelProtocol) {
    const preset = modelCatalog[kind].find(preset => preset.protocol === protocol);
    return { ...blankProfile(kind), ...preset, endpoint: 'https://models.example.test/v1',
        apiKey: key, protocol, model: preset?.model ?? 'custom', headers: { 'X-Demo': 'local' } };
}

const textCases = [
    ['compatible', '/chat/completions', 'authorization', { choices: [{ message: { content: 'AI Workbench OK' } }] }],
    ['responses', '/responses', 'authorization', { output: [{ content: [{ type: 'output_text', text: 'AI Workbench OK' }] }] }],
    ['anthropic', '/messages', 'x-api-key', { content: [{ type: 'text', text: 'AI Workbench OK' }] }]
] as const;
for (const [protocol, route, auth, response] of textCases) {
    test('text test uses ' + protocol + ' from the unsaved form', async () => {
        const { fetchFn, requests } = mockFetch(() => Response.json(response));
        const settings = structuredClone(DEFAULT_SETTINGS);
        const result = await new ModelTester(fetchFn).run(draft('chat', protocol), settings, () => assert.fail());
        assert.deepEqual(result, { kind: 'chat', text: 'AI Workbench OK' });
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url.pathname, '/v1' + route);
        assert.ok(requests[0].headers.get(auth)?.includes(key));
        assert.equal(requests[0].headers.get('x-demo'), 'local');
        assert.ok(JSON.stringify(requests[0].body).includes('AI Workbench OK'));
        assert.equal(settings.activeProfile.chat, '');
    });
}

const imageCases = [
    ['compatible', '/images/generations', 'size', { data: [{ b64_json: b64(png) }] }],
    ['openai-image', '/images/generations', 'n', { data: [{ b64_json: b64(png) }] }],
    ['gemini-image', '/interactions', 'input', { steps: [{ type: 'model_output', content: [{ type: 'image', data: b64(png) }] }] }],
    ['ark-image', '/images/generations', 'response_format', { data: [{ url: artifact }] }],
    ['wan-image', '/services/aigc/multimodal-generation/generation', 'parameters', { output: { choices: [{ message: { content: [{ image: artifact }] } }] } }],
    ['cogview', '/images/generations', 'size', { data: [{ url: artifact }] }],
    ['siliconflow-image', '/images/generations', 'image_size', { images: [{ url: artifact }] }]
] as const;
for (const [protocol, route, parameter, response] of imageCases) {
    test('generates one image with ' + protocol, async () => {
        const { fetchFn, requests } = mockFetch(request => request.url.hostname === 'assets.example.test'
            ? new Response(png, { headers: { 'Content-Type': 'image/png' } }) : Response.json(response));
        const result = await new ModelTester(fetchFn).run(draft('image', protocol), DEFAULT_SETTINGS, () => true);
        assert.equal(result?.kind, 'image');
        assert.equal(requests[0].url.pathname, '/v1' + route);
        assert.ok(parameter in requests[0].body);
        assert.equal(requests.filter(request => request.method === 'POST').length, 1);
        for (const request of requests.slice(1)) assert.equal(request.headers.get('authorization'), null);
    });
}

const videoCases = [
    ['compatible', '/videos/generations', '/videos/generations/job', { task_id: 'job' }, { status: 'succeeded', url: artifact }],
    ['ark-video', '/contents/generations/tasks', '/contents/generations/tasks/job', { id: 'job' }, { status: 'succeeded', content: { video_url: artifact } }],
    ['wan-video', '/services/aigc/video-generation/video-synthesis', '/tasks/job', { output: { task_id: 'job' } }, { output: { task_status: 'SUCCEEDED', video_url: artifact } }],
    ['minimax-video', '/video_generation', '/query/video_generation/job', { task_id: 'job' }, { task: { status: 'succeeded', content: { url: artifact } } }],
    ['vidu-video', '/text2video', '/tasks/job/creations', { task_id: 'job', state: 'created' }, { state: 'success', creations: [{ url: artifact }] }],
    ['runway-video', '/text_to_video', '/tasks/job', { id: 'job' }, { status: 'SUCCEEDED', output: [artifact] }],
    ['gemini-video', '/interactions', '/interactions/job', { id: 'job', status: 'in_progress' }, { status: 'completed', steps: [
        { type: 'model_output', content: [{ type: 'video', data: b64(mp4) }] }
    ] }]
] as const;
for (const [protocol, submitPath, pollPath, initial, finished] of videoCases) {
    test('submits once and retrieves a video with ' + protocol, async () => {
        const { fetchFn, requests } = mockFetch(request => {
            if (request.url.hostname === 'assets.example.test') return new Response(mp4, { headers: { 'Content-Type': 'video/mp4' } });
            if (request.method === 'POST') return Response.json(initial);
            assert.equal(request.url.pathname, '/v1' + pollPath);
            return Response.json(finished);
        });
        const settings = { ...DEFAULT_SETTINGS, videos: { ...DEFAULT_SETTINGS.videos, pollInterval: 0, maxPollAttempts: 2 } };
        const stages: string[] = [];
        const result = await new ModelTester(fetchFn).run(draft('video', protocol), settings, duration => {
            if (protocol !== 'compatible') assert.equal(duration, modelCatalog.video.find(p => p.protocol === protocol)?.minimumDuration);
            return true;
        }, stage => stages.push(stage));
        assert.equal(result?.kind, 'video');
        assert.deepEqual(stages.slice(0, 2), ['requesting', 'waiting']);
        assert.equal(requests[0].url.pathname, '/v1' + submitPath);
        assert.equal(requests.filter(request => request.method === 'POST').length, 1);
        if (protocol === 'vidu-video') assert.equal(requests[0].headers.get('authorization'), 'Token ' + key);
        if (protocol === 'runway-video') assert.equal(requests[0].headers.get('x-runway-version'), '2024-11-06');
        if (protocol === 'wan-video') assert.equal(requests[0].headers.get('x-dashscope-async'), 'enable');
        const download = requests.find(request => request.url.hostname === 'assets.example.test');
        if (download) assert.equal(download.headers.get('authorization'), null);
    });
}

test('cancel and a duplicate click send no extra generation requests', async () => {
    const { requests, fetchFn } = mockFetch(async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        return Response.json({ data: [{ b64_json: b64(png) }] });
    });
    const tester = new ModelTester(fetchFn);
    const profile = draft('image', 'compatible');
    assert.equal(await tester.run(profile, DEFAULT_SETTINGS, () => false), undefined);
    assert.equal(requests.length, 0);
    const first = tester.run(profile, DEFAULT_SETTINGS, () => true);
    assert.equal(await tester.run(profile, DEFAULT_SETTINGS, () => assert.fail()), undefined);
    assert.equal((await first)?.kind, 'image');
    assert.equal(requests.length, 1);
});

test('reports safe errors for authentication, permissions, parameter rejection, and bad payloads', async () => {
    for (const [status, code] of [[401, 'auth'], [403, 'permission'], [422, 'parameters'], [200, 'format']] as const) {
        const { fetchFn } = mockFetch(() => Response.json({ error: key }, { status }));
        await assert.rejects(new ModelTester(fetchFn).run(draft('chat', 'compatible'), DEFAULT_SETTINGS, () => true),
            (error: unknown) => error instanceof ModelRequestError && error.code === code && !error.message.includes(key));
    }
});

test('video timeout does not resubmit or exceed the poll limit', async () => {
    const { fetchFn, requests } = mockFetch(() => Response.json({ id: 'job', status: 'PENDING' }));
    const settings = { ...DEFAULT_SETTINGS, videos: { ...DEFAULT_SETTINGS.videos, pollInterval: 0, maxPollAttempts: 1 } };
    await assert.rejects(new ModelTester(fetchFn).run(draft('video', 'runway-video'), settings, () => true),
        (error: unknown) => error instanceof ModelRequestError && error.code === 'timeout');
    assert.deepEqual(requests.map(request => request.method), ['POST', 'GET']);
});
