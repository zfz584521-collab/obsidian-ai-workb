import { i18n } from '../i18n';

export type ModelErrorCode = 'settings' | 'auth' | 'permission' | 'parameters' | 'endpoint' |
    'rate' | 'timeout' | 'format' | 'network' | 'remote' | 'task';

const messages: Record<ModelErrorCode, [string, string]> = {
    settings: ['请填写有效的 API 地址、模型 ID 和 API Key。', 'Enter a valid API URL, model ID and API key.'],
    auth: ['鉴权失败，请检查 API Key。', 'Authentication failed. Check the API key.'],
    permission: ['账户或 API Key 无权调用该模型。', 'This account or API key lacks access to the model.'],
    parameters: ['请求参数无效，请检查模型 ID、尺寸和时长。', 'Invalid parameters. Check the model ID, size, and duration.'],
    endpoint: ['接口或模型不存在，请检查 API 地址、模型 ID 和服务区域。', 'API route or model unavailable. Check URL, model ID, and region.'],
    rate: ['调用频率或配额已达上限。', 'The service rate or quota limit was reached.'],
    timeout: ['等待模型响应超时。', 'The model request timed out.'],
    format: ['服务未返回可用结果，请检查接口协议。', 'The service returned no usable result. Check the API protocol.'],
    network: ['无法连接模型服务。', 'Could not reach the model service.'],
    remote: ['模型服务请求失败。', 'The model service request failed.'],
    task: ['模型服务报告任务失败。', 'The model service reported a failed task.']
};

export class ModelRequestError extends Error {
    readonly detail?: string;
    constructor(readonly code: ModelErrorCode, readonly status?: number, detail?: string) {
        super(messages[code][i18n.getLanguage() === 'en' ? 1 : 0] +
            (status ? ' (HTTP ' + status + ')' : ''));
        this.name = 'ModelRequestError';
        this.detail = detail;
    }
}

export function errorForStatus(status: number): ModelRequestError {
    const codes: Record<number, ModelErrorCode> = {
        400: 'parameters', 401: 'auth', 402: 'permission', 403: 'permission', 404: 'endpoint',
        408: 'timeout', 422: 'parameters', 429: 'rate'
    };
    return new ModelRequestError(codes[status] ?? 'remote', status);
}

export function modelUrl(value: string): URL {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new ModelRequestError('settings');
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.hash ||
        (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
        throw new ModelRequestError('settings');
    }
    return url;
}

export function apiRoute(endpoint: string, path: string): string {
    const url = modelUrl(endpoint);
    const pathname = url.pathname.replace(/\/+$/, '');
    if (!pathname.endsWith(path)) url.pathname = pathname + path;
    return url.toString();
}

export function requestHeaders(settings: { apiKey: string; headers?: Record<string, string> },
    defaults: Record<string, string> = { Authorization: 'Bearer ' + settings.apiKey }): Headers {
    const headers = new Headers({ 'Content-Type': 'application/json', ...defaults });
    for (const [key, value] of Object.entries(settings.headers ?? {})) headers.set(key, value);
    return headers;
}

export async function withinModelTimeout<T>(
    seconds: number, operation: (signal: AbortSignal) => Promise<T>, externalSignal?: AbortSignal
): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort);
    const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new ModelRequestError('timeout'));
        }, Math.max(1, seconds) * 1000);
    });
    try {
        return await Promise.race([operation(controller.signal), timeout]);
    } catch (error) {
        if (externalSignal?.aborted) throw error instanceof ModelRequestError ? error : new ModelRequestError('network');
        if (controller.signal.aborted) throw new ModelRequestError('timeout');
        if (error instanceof ModelRequestError) throw error;
        throw new ModelRequestError('network');
    } finally {
        if (timer !== undefined) clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
    }
}

export interface ModelHttp {
    json(url: string, headers: Headers, body?: object): Promise<any>;
    download(url: string, headers?: Headers): Promise<{ bytes: Uint8Array; mime?: string }>;
    stream(url: string, headers: Headers, body: object, onChunk: (payload: string) => void, signal: AbortSignal): Promise<void>;
}

export function modelHttp(fetchFn: typeof fetch, signal: AbortSignal): ModelHttp {
    const send = async (url: string, init: RequestInit) => {
        if (signal.aborted) throw new ModelRequestError('timeout');
        const response = await fetchFn(modelUrl(url).toString(), { ...init, signal });
        if (!response.ok) throw errorForStatus(response.status);
        return response;
    };
    return {
        async json(url, headers, body) {
            const response = await send(url, body === undefined
                ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
            try {
                return await response.json();
            } catch {
                throw new ModelRequestError('format');
            }
        },
        async download(url, headers) {
            const response = await send(url, { headers });
            const bytes = new Uint8Array(await response.arrayBuffer());
            const mime = response.headers.get('content-type')?.split(';')[0].trim();
            return { bytes, mime: mime === 'application/octet-stream' ? undefined : mime };
        },
        async stream(url, headers, body, onChunk, signal) {
            const response = await send(url, { method: 'POST', headers, body: JSON.stringify(body) });
            const handleLine = (line: string) => {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) return;
                const payload = trimmed.slice(5).trim();
                if (!payload || payload === '[DONE]') return;
                onChunk(payload);
            };
            const reader = response.body?.getReader?.();
            if (reader) {
                const decoder = new TextDecoder('utf-8');
                let buffer = '';
                try {
                    for (;;) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        buffer += decoder.decode(value, { stream: true });
                        let idx: number;
                        while ((idx = buffer.indexOf('\n')) >= 0) {
                            handleLine(buffer.slice(0, idx));
                            buffer = buffer.slice(idx + 1);
                        }
                    }
                } finally {
                    void reader.cancel().catch(() => undefined);
                }
                return;
            }
            // requestUrl 等非标准 Response 不暴露流式 reader：退回读取完整缓冲后按 SSE 行解析。
            const bytes = await response.arrayBuffer();
            const text = new TextDecoder('utf-8').decode(bytes);
            for (const line of text.split('\n')) handleLine(line);
        }
    };
}

export function validateConnection(settings: { endpoint: string; model: string; apiKey: string }): void {
    if (!settings.model?.trim() || !settings.apiKey?.trim()) throw new ModelRequestError('settings');
    modelUrl(settings.endpoint);
}
