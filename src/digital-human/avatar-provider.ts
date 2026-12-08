import {
    apiRoute,
    ModelRequestError,
    modelHttp,
    modelUrl,
    requestHeaders,
    validateConnection,
    withinModelTimeout
} from '../services/model-http';
import type {
    AvatarGenerationRequest,
    AvatarGenerationSettings,
    AvatarProvider,
    GeneratedAvatarAudio,
    GeneratedAvatarVideo
} from './types';

const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const AUDIO_MIME_TYPES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/m4a']);

function decodeBase64(value: string): Uint8Array {
    try {
        const binary = atob(value);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
            bytes[index] = binary.charCodeAt(index);
        }
        return bytes;
    } catch {
        throw new ModelRequestError('format');
    }
}

function detectVideo(bytes: Uint8Array): { extension: GeneratedAvatarVideo['extension']; mimeType: string } | undefined {
    if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp') {
        return { extension: 'mp4', mimeType: 'video/mp4' };
    }
    if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
        return { extension: 'webm', mimeType: 'video/webm' };
    }
    return undefined;
}

function normalizeVideo(bytes: Uint8Array, declaredMime?: string): GeneratedAvatarVideo {
    if (bytes.length === 0 || bytes.length > MAX_VIDEO_BYTES) throw new ModelRequestError('format');
    const detected = detectVideo(bytes);
    if (detected) return { bytes, ...detected };
    if (declaredMime && VIDEO_MIME_TYPES.has(declaredMime)) {
        const extension = declaredMime === 'video/webm' ? 'webm' : declaredMime === 'video/quicktime' ? 'mov' : 'mp4';
        return { bytes, extension, mimeType: declaredMime };
    }
    throw new ModelRequestError('format');
}

function normalizeAudio(bytes: Uint8Array, declaredMime?: string): GeneratedAvatarAudio | undefined {
    if (bytes.length === 0) return undefined;
    const mime = declaredMime && AUDIO_MIME_TYPES.has(declaredMime) ? declaredMime : 'audio/mpeg';
    const extension = mime.includes('wav') ? 'wav' : mime.includes('mp4') || mime.includes('m4a') ? 'm4a' : 'mp3';
    return { bytes, extension, mimeType: mime };
}

interface TaskResult {
    b64?: string;
    url?: string;
    taskId?: string;
    status?: string;
    audioB64?: string;
    audioUrl?: string;
}

function extractResult(data: any): TaskResult {
    const item = Array.isArray(data?.data) ? data.data[0] : undefined;
    return {
        b64: item?.b64_json || item?.base64 || data?.b64_json || data?.base64,
        url: item?.url || item?.video_url || data?.url || data?.video_url,
        taskId: data?.id || data?.task_id || data?.taskId,
        status: data?.status,
        audioB64: item?.audio_b64_json || data?.audio_b64_json,
        audioUrl: item?.audio_url || data?.audio_url
    };
}

/**
 * 兼容网关数字人 provider。
 *
 * 说明：数字人/声音克隆上游厂商的请求与轮询结构差异较大，这里按通用兼容契约
 * （提交任务 → 轮询取址 → 下载成片）实现。接入具体厂商时，在 protocol 分支补充
 * 字段映射与状态解析即可，工作流与笔记回写层无需改动。
 */
export class CompatibleAvatarProvider implements AvatarProvider {
    constructor(
        private settings: AvatarGenerationSettings,
        private fetchFn: typeof fetch = fetch,
        private sleep: (ms: number) => Promise<void> =
            ms => new Promise(resolve => setTimeout(resolve, ms))
    ) {}

    async generate(request: AvatarGenerationRequest): Promise<GeneratedAvatarVideo> {
        validateConnection(this.settings);
        if (!request.script.trim()) throw new ModelRequestError('parameters');

        return withinModelTimeout(this.settings.timeout, async signal => {
            const http = modelHttp(this.fetchFn, signal);
            const generationUrl = apiRoute(this.settings.endpoint, '/avatar/generations');
            const headers = requestHeaders(this.settings);

            const initial = await http.json(generationUrl, headers, {
                model: this.settings.model,
                script: request.script,
                avatar: request.avatar,
                voice: request.voice,
                aspectRatio: request.aspectRatio,
                duration: request.duration,
                response_format: 'b64_json'
            });

            let result = extractResult(initial);
            if (result.b64) return this.buildVideo(result);
            if (result.url) return this.downloadVideo(result.url, signal);

            if (!result.taskId) throw new ModelRequestError('format');
            const pollUrl = new URL(generationUrl);
            pollUrl.pathname = pollUrl.pathname.replace(/\/$/, '') + '/' + encodeURIComponent(result.taskId);

            for (let attempt = 0; attempt < this.settings.maxPollAttempts; attempt += 1) {
                if (attempt > 0) await this.sleep(this.settings.pollInterval * 1000);
                const task = await http.json(pollUrl.toString(), headers);
                result = extractResult(task);
                if (result.b64) return this.buildVideo(result);
                if (result.url) return this.downloadVideo(result.url, signal);
                if (['failed', 'error', 'cancelled', 'canceled'].includes(String(result.status || '').toLowerCase())) {
                    throw new ModelRequestError('task');
                }
            }
            throw new ModelRequestError('timeout');
        });
    }

    private buildVideo(result: TaskResult): GeneratedAvatarVideo {
        const video = normalizeVideo(result.b64 ? decodeBase64(result.b64) : new Uint8Array(0));
        if (result.audioB64) {
            video.audio = normalizeAudio(decodeBase64(result.audioB64));
        }
        return video;
    }

    private async downloadVideo(urlValue: string, signal: AbortSignal): Promise<GeneratedAvatarVideo> {
        modelUrl(urlValue);
        const http = modelHttp(this.fetchFn, signal);
        const { bytes, mime } = await http.download(urlValue);
        return normalizeVideo(bytes, mime);
    }
}

export function createAvatarProvider(
    settings: AvatarGenerationSettings,
    fetchFn: typeof fetch = fetch
): AvatarProvider {
    return new CompatibleAvatarProvider(settings, fetchFn);
}
