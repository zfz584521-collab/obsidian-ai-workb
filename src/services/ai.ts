import type { ApiSettings, AIResponse } from '../types';
import type { IAIService } from '../interfaces';
import {
    MAX_RETRY_ATTEMPTS, RETRY_DELAY_BASE_MS, MAX_RETRY_DELAY_MS, DEFAULT_SYSTEM_PROMPT
} from '../constants';
import { requestText } from './text-model';
import { requestTextStream } from './text-model';
import { ModelRequestError } from './model-http';

export interface AgentRequestOptions {
    system?: string;
    temperature?: number;
}

export class AIService implements IAIService {
    constructor(private settings: ApiSettings, private fetchFn: typeof fetch = fetch) {}

    updateSettings(settings: ApiSettings): void {
        this.settings = settings;
    }

    snapshot(): AIService {
        return new AIService(this.settings, this.fetchFn);
    }

    private resolveSettings(options?: AgentRequestOptions): ApiSettings {
        return options?.temperature != null ? { ...this.settings, temperature: options.temperature } : this.settings;
    }

    private resolveSystem(options?: AgentRequestOptions): string {
        return options?.system?.trim() || DEFAULT_SYSTEM_PROMPT;
    }

    async chat(prompt: string, content: string, options?: AgentRequestOptions): Promise<AIResponse> {
        const settings = this.resolveSettings(options);
        const system = this.resolveSystem(options);
        const input = prompt + '\n\n---\n\n以下是笔记内容：\n\n' + content;
        for (let attempt = 1; ; attempt++) {
            try {
                return await requestText(settings, system, input, this.fetchFn);
            } catch (error) {
                const transient = error instanceof ModelRequestError &&
                    (error.code === 'rate' || error.code === 'timeout' || error.code === 'network' || (error.status ?? 0) >= 500);
                if (attempt >= MAX_RETRY_ATTEMPTS || !transient) {
                    return { success: false, error: error instanceof ModelRequestError ? error.message : new ModelRequestError('network').message, detail: error instanceof ModelRequestError ? error.detail : undefined };
                }
                const delay = Math.min(RETRY_DELAY_BASE_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }
    }

    async chatStream(
        prompt: string, content: string, onChunk: (delta: string) => void,
        signal?: AbortSignal, options?: AgentRequestOptions
    ): Promise<AIResponse> {
        const settings = this.resolveSettings(options);
        const system = this.resolveSystem(options);
        const input = prompt + '\n\n---\n\n以下是笔记内容：\n\n' + content;
        let started = false;
        for (let attempt = 1; ; attempt++) {
            try {
                return await requestTextStream(settings, system, input, this.fetchFn, delta => {
                    started = true;
                    onChunk(delta);
                }, false, signal);
            } catch (error) {
                if (signal?.aborted) return { success: false, aborted: true, error: '' };
                const transient = error instanceof ModelRequestError &&
                    (error.code === 'rate' || error.code === 'timeout' || error.code === 'network' || (error.status ?? 0) >= 500);
                if (started || attempt >= MAX_RETRY_ATTEMPTS || !transient) {
                    return { success: false, error: error instanceof ModelRequestError ? error.message : new ModelRequestError('network').message, detail: error instanceof ModelRequestError ? error.detail : undefined };
                }
                const delay = Math.min(RETRY_DELAY_BASE_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }
    }

    async completeJson(prompt: string, content: string): Promise<string> {
        const response = await this.chat(prompt, content);
        if (!response.success || !response.content) {
            throw new Error(response.error || '文本 AI 未返回任务');
        }
        return response.content;
    }
}
