import assert from 'node:assert/strict';
import test from 'node:test';
import { AIService } from '../src/services/ai';
import type { ApiSettings } from '../src/types';

const settings: ApiSettings = {
    endpoint: 'https://api.example.com/v1',
    apiKey: 'test-key',
    model: 'test-model',
    timeout: 5,
    headers: {},
    protocol: 'compatible'
};

function sseResponse(events: string[]) {
    const encoder = new TextEncoder();
    const payload = events.map(e => `data: ${e}\n\n`).join('');
    const bytes = encoder.encode(payload);
    let offset = 0;
    return {
        ok: true,
        headers: { get: () => 'text/event-stream' },
        body: {
            getReader: () => ({
                read: async () => {
                    if (offset < bytes.length) {
                        const chunk = bytes.slice(offset, offset + 4);
                        offset += 4;
                        return { done: false, value: chunk };
                    }
                    return { done: true, value: undefined as Uint8Array | undefined };
                },
                cancel: async () => undefined
            })
        }
    };
}

test('chatStream accumulates incremental deltas from compatible SSE', async () => {
    const events = [
        JSON.stringify({ choices: [{ delta: { content: '你好' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '，世界' } }] }),
        '[DONE]'
    ];
    const deltas: string[] = [];
    const service = new AIService(settings, async () => sseResponse(events) as unknown as Response);
    const res = await service.chatStream('提问', '上下文', d => deltas.push(d));
    assert.equal(res.success, true);
    assert.equal(res.content, '你好，世界');
    assert.deepEqual(deltas, ['你好', '，世界']);
});

test('chatStream falls back to buffered body when no reader is exposed', async () => {
    const encoder = new TextEncoder();
    const events = [
        JSON.stringify({ choices: [{ delta: { content: '兜底' } }] }),
        '[DONE]'
    ].map(e => `data: ${e}\n`).join('');
    const bytes = encoder.encode(events);
    const fetchFn = async () => ({
        ok: true, status: 200, headers: { get: () => 'text/event-stream' },
        arrayBuffer: async () => bytes.slice().buffer, json: async () => ({})
    });
    const service = new AIService(settings, fetchFn as unknown as typeof fetch);
    const res = await service.chatStream('提问', '上下文', () => undefined);
    assert.equal(res.success, true);
    assert.equal(res.content, '兜底');
});

test('chatStream reports aborted when the external signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const service = new AIService(settings, async () => { throw new Error('aborted'); });
    const res = await service.chatStream('提问', '上下文', () => undefined, controller.signal);
    assert.equal(res.success, false);
    assert.equal(res.aborted, true);
});
