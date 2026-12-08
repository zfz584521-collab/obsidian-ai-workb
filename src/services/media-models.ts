import { ImageProviderError, normalizeImage, OpenAICompatibleImageProvider } from '../wechat-images/image-provider';
import type { ImageGenerationSettings, ImageProvider } from '../wechat-images/types';
import { normalizeVideo, OpenAICompatibleVideoProvider, VideoProviderError } from '../video-generation/video-provider';
import type { VideoGenerationSettings, VideoProvider } from '../video-generation/types';
import {
    apiRoute, modelHttp, modelUrl, ModelRequestError, requestHeaders, validateConnection, withinModelTimeout,
    type ModelHttp
} from './model-http';

type MediaResult = { data?: string; url?: string; mime?: string };
type TaskStatus = { id?: string; state?: string; media?: MediaResult };
type InspectTask = (response: any) => TaskStatus;
type ModelProgress = (stage: 'waiting' | 'downloading') => void;

function readReference(item: any): MediaResult | undefined {
    const data = item?.b64_json ?? item?.data;
    const url = item?.url ?? item?.uri;
    const mime = item?.mime_type;
    if (typeof data === 'string' && data) return { data, mime };
    if (typeof url === 'string' && url) return { url, mime };
    return undefined;
}

function googleMedia(response: any, type: 'image' | 'video'): MediaResult | undefined {
    const direct = readReference(response?.['output_' + type]);
    if (direct) return direct;
    const steps: any[] = Array.isArray(response?.steps) ? response.steps : [];
    for (const step of steps) {
        if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
        const item = step.content.find((part: any) => part?.type === type);
        const reference = readReference(item);
        if (reference) return reference;
    }
    return undefined;
}

async function loadMedia(http: ModelHttp, media?: MediaResult, auth?: { endpoint: string; headers: Headers }) {
    if (media?.data) {
        try {
            const binary = atob(media.data);
            return { bytes: Uint8Array.from(binary, char => char.charCodeAt(0)), mime: media.mime };
        } catch {
            throw new ModelRequestError('format');
        }
    }
    if (!media?.url) throw new ModelRequestError('format');
    const target = modelUrl(media.url);
    const headers = auth && target.origin === modelUrl(auth.endpoint).origin ? auth.headers : undefined;
    const result = await http.download(target.toString(), headers);
    return { ...result, mime: result.mime ?? media.mime };
}

function dimensions(size: string): { ratio: string; resolution: string } {
    const pixels = /^([1-9]\d*)[x*:×]([1-9]\d*)$/i.exec(size.trim());
    if (!pixels) throw new ModelRequestError('parameters');
    const width = Number(pixels[1]);
    const height = Number(pixels[2]);
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) throw new ModelRequestError('parameters');
    const divisor = (a: number, b: number): number => b === 0 ? a : divisor(b, a % b);
    const gcd = divisor(width, height);
    return {
        ratio: (width / gcd) + ':' + (height / gcd),
        resolution: Math.min(width, height) >= 1080 ? '1080p' : '720p'
    };
}

function googleHeaders(settings: ImageGenerationSettings | VideoGenerationSettings): Headers {
    return requestHeaders(settings, { 'x-goog-api-key': settings.apiKey });
}

function remoteCode(value: unknown): ModelRequestError {
    const code = String(value ?? '');
    if (/api.?key|unauthenti|token.?invalid/i.test(code)) return new ModelRequestError('auth');
    if (/permission|forbidden|access.?denied/i.test(code)) return new ModelRequestError('permission');
    if (/parameter|invalid.?argument|unprocessable/i.test(code)) return new ModelRequestError('parameters');
    if (/quota|thrott|rate.?limit/i.test(code)) return new ModelRequestError('rate');
    return new ModelRequestError('task');
}

export function createImageProvider(settings: ImageGenerationSettings, fetchFn: typeof fetch = fetch): ImageProvider {
    if (!settings.protocol || settings.protocol === 'compatible') return new OpenAICompatibleImageProvider(settings, fetchFn);
    return {
        async generate({ prompt, size }) {
            validateConnection(settings);
            try {
                return await withinModelTimeout(settings.timeout, async signal => {
                    const http = modelHttp(fetchFn, signal);
                    const { model, endpoint } = settings;
                    const headers = requestHeaders(settings);
                    let result: MediaResult | undefined;
                    let credential: { endpoint: string; headers: Headers } | undefined;
                    if (settings.protocol === 'gemini-image') {
                        const headers = googleHeaders(settings);
                        const response = await http.json(apiRoute(endpoint, '/interactions'), headers, {
                            model, input: prompt,
                            response_format: { type: 'image', aspect_ratio: dimensions(size).ratio }
                        });
                        result = googleMedia(response, 'image');
                        credential = { endpoint, headers };
                    } else if (settings.protocol === 'wan-image') {
                        const response = await http.json(apiRoute(endpoint, '/services/aigc/multimodal-generation/generation'), headers, {
                            model, input: { messages: [{ role: 'user', content: [{ text: prompt }] }] },
                            parameters: { size: size.replace(/[x×]/i, '*'), n: 1 }
                        });
                        if (response?.code) throw remoteCode(response.code);
                        const parts: any[] = response?.output?.choices?.[0]?.message?.content;
                        result = Array.isArray(parts) ? readReference({ url: parts.find(part => part?.image)?.image }) : undefined;
                    } else {
                        const body = settings.protocol === 'siliconflow-image'
                            ? { model, prompt, image_size: size }
                            : settings.protocol === 'openai-image'
                                ? { model, prompt, size, n: 1 }
                                : settings.protocol === 'ark-image'
                                    ? { model, prompt, size, response_format: 'url' }
                                    : { model, prompt, size };
                        const response = await http.json(apiRoute(endpoint, '/images/generations'), headers, body);
                        result = readReference(response?.data?.[0] ?? response?.images?.[0]);
                    }
                    const { bytes, mime } = await loadMedia(http, result, credential);
                    try {
                        return normalizeImage(bytes, mime);
                    } catch {
                        throw new ModelRequestError('format');
                    }
                });
            } catch (error) {
                // Preserve retry behavior in the article coordinator without exposing remote response bodies.
                if (!(error instanceof ModelRequestError)) throw error;
                const retryable = ['rate', 'timeout', 'network'].includes(error.code) || (error.status ?? 0) >= 500;
                const providerError = new ImageProviderError(error.message, retryable, error.status);
                providerError.causeCode = error.code;
                throw providerError;
            }
        }
    };
}

function taskPath(endpoint: string, route: string, id: string): string {
    const url = new URL(apiRoute(endpoint, route));
    url.pathname = url.pathname.replace(/\/$/, '') + '/' + encodeURIComponent(id);
    return url.toString();
}

function pollDelay(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new ModelRequestError('timeout'));
            return;
        }
        const abort = () => {
            clearTimeout(timer);
            reject(new ModelRequestError('timeout'));
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        }, ms);
        signal.addEventListener('abort', abort, { once: true });
    });
}

async function pollVideo(
    initial: any,
    inspect: InspectTask,
    query: (id: string) => Promise<any>,
    settings: VideoGenerationSettings,
    signal: AbortSignal,
    onProgress?: ModelProgress
): Promise<MediaResult> {
    let current = inspect(initial);
    if (current.media) return current.media;
    const id = current.id;
    if (typeof id !== 'string' || !id) throw new ModelRequestError('format');
    onProgress?.('waiting');
    for (let attempt = 0; ; attempt++) {
        const status = (current.state ?? '').toLowerCase();
        if (['failed', 'error', 'cancelled', 'canceled', 'fail', 'expired', 'unknown', 'incomplete'].includes(status)) {
            throw new ModelRequestError('task');
        }
        if (['success', 'succeeded', 'completed', 'successful'].includes(status)) throw new ModelRequestError('format');
        if (attempt >= settings.maxPollAttempts) throw new ModelRequestError('timeout');
        await pollDelay(settings.pollInterval * 1000, signal);
        current = inspect(await query(id));
        if (current.media) return current.media;
    }
}

export function createVideoProvider(
    settings: VideoGenerationSettings, fetchFn: typeof fetch = fetch, onProgress?: ModelProgress
): VideoProvider {
    if (!settings.protocol || settings.protocol === 'compatible') {
        return new OpenAICompatibleVideoProvider(settings, fetchFn, undefined, onProgress);
    }
    return {
        async generate({ prompt, size, duration }) {
            validateConnection(settings);
            return withinModelTimeout(settings.timeout, async signal => {
                const http = modelHttp(fetchFn, signal);
                const { model, endpoint } = settings;
                const headers = requestHeaders(settings);
                const { ratio, resolution } = dimensions(size);
                const base = { model, prompt, duration };
                let initial: any;
                let inspect: InspectTask;
                let query: (id: string) => Promise<any>;
                let credential: { endpoint: string; headers: Headers } | undefined;

                switch (settings.protocol) {
                    case 'ark-video': {
                        const path = '/contents/generations/tasks';
                        initial = await http.json(apiRoute(endpoint, path), headers, {
                            model, content: [{ type: 'text', text: prompt }], ratio, duration, resolution
                        });
                        inspect = data => ({ id: data?.id, state: data?.status, media: readReference({ url: data?.content?.video_url }) });
                        query = id => http.json(taskPath(endpoint, path, id), headers);
                        break;
                    }
                    case 'wan-video': {
                        const asyncHeaders = new Headers(headers);
                        asyncHeaders.set('X-DashScope-Async', 'enable');
                        initial = await http.json(apiRoute(endpoint, '/services/aigc/video-generation/video-synthesis'), asyncHeaders, {
                            model, input: { prompt }, parameters: { ratio, duration, resolution: resolution.toUpperCase() }
                        });
                        inspect = data => {
                            if (data?.code) throw remoteCode(data.code);
                            return { id: data?.output?.task_id, state: data?.output?.task_status, media: readReference({ url: data?.output?.video_url }) };
                        };
                        query = id => http.json(taskPath(endpoint, '/tasks', id), headers);
                        break;
                    }
                    case 'minimax-video': {
                        initial = await http.json(apiRoute(endpoint, '/video_generation'), headers, {
                            model, content: [{ type: 'text', text: prompt }], duration, ratio,
                            resolution: resolution === '1080p' ? '2K' : '768P'
                        });
                        inspect = data => {
                            if (data?.base_resp?.status_code) throw remoteCode(data.base_resp.status_code);
                            return {
                                id: data?.task_id,
                                state: data?.task?.status,
                                media: readReference({ url: data?.task?.content?.url })
                            };
                        };
                        query = id => http.json(taskPath(endpoint, '/query/video_generation', id), headers);
                        break;
                    }
                    case 'vidu-video': {
                        const viduHeaders = requestHeaders(settings, { Authorization: 'Token ' + settings.apiKey });
                        initial = await http.json(apiRoute(endpoint, '/text2video'), viduHeaders,
                            { ...base, aspect_ratio: ratio, resolution });
                        inspect = data => ({ id: data?.task_id, state: data?.state, media: readReference(data?.creations?.[0]) });
                        query = id => {
                            const url = new URL(taskPath(endpoint, '/tasks', id));
                            url.pathname += '/creations';
                            return http.json(url.toString(), viduHeaders);
                        };
                        break;
                    }
                    case 'runway-video': {
                        if (!headers.has('X-Runway-Version')) headers.set('X-Runway-Version', '2024-11-06');
                        initial = await http.json(apiRoute(endpoint, '/text_to_video'), headers,
                            { model, promptText: prompt, duration, ratio: size.replace(/[x*×]/i, ':') });
                        inspect = data => ({ id: data?.id, state: data?.status, media: readReference({ url: data?.output?.[0] }) });
                        query = id => http.json(taskPath(endpoint, '/tasks', id), headers);
                        break;
                    }
                    case 'gemini-video': {
                        const headers = googleHeaders(settings);
                        initial = await http.json(apiRoute(endpoint, '/interactions'), headers, {
                            model, input: prompt,
                            response_format: { type: 'video', aspect_ratio: ratio, resolution, duration: duration + 's' }
                        });
                        inspect = data => ({ id: data?.id, state: data?.status, media: googleMedia(data, 'video') });
                        query = id => http.json(taskPath(endpoint, '/interactions', id), headers);
                        credential = { endpoint, headers };
                        break;
                    }
                    default: throw new ModelRequestError('settings');
                }

                const result = await pollVideo(initial, inspect, query, settings, signal, onProgress);
                if (result.url) onProgress?.('downloading');
                const { bytes, mime } = await loadMedia(http, result, credential);
                try {
                    return normalizeVideo(bytes, mime);
                } catch (error) {
                    if (error instanceof VideoProviderError) throw new ModelRequestError('format');
                    throw error;
                }
            });
        }
    };
}
