import type { AIResponse, ApiSettings } from '../types';
import { DEFAULT_MAX_TOKENS, DEFAULT_TEMPERATURE } from '../constants';
import { apiRoute, modelHttp, ModelRequestError, requestHeaders, validateConnection, withinModelTimeout } from './model-http';

export function requestText(
    settings: ApiSettings, system: string, input: string, fetchFn: typeof fetch, testing = false
): Promise<AIResponse> {
    validateConnection(settings);
    return withinModelTimeout(settings.timeout, async signal => {
        const http = modelHttp(fetchFn, signal);
        const { model, endpoint } = settings;
        const maxTokens = testing ? (/^(claude-|glm-|kimi-)|\/claude-/.test(settings.model) ? 512 : 128) : DEFAULT_MAX_TOKENS;
        const messages = [{ role: 'system', content: system }, { role: 'user', content: input }];
        let data: any;
        let content: unknown;
        if (settings.protocol === 'anthropic') {
            data = await http.json(apiRoute(endpoint, '/messages'), requestHeaders(settings, {
                'x-api-key': settings.apiKey, 'anthropic-version': '2023-06-01'
            }), { model, system, messages: messages.slice(1), max_tokens: maxTokens });
            content = collectText(data?.content, 'text');
        } else if (settings.protocol === 'responses') {
            data = await http.json(apiRoute(endpoint, '/responses'), requestHeaders(settings), {
                model, instructions: system, input, max_output_tokens: maxTokens, store: false,
                ...(model.startsWith('gpt-5.6') ? { reasoning: { effort: 'none' } } : {})
            });
            content = typeof data?.output_text === 'string' ? data.output_text :
                (Array.isArray(data?.output) ? data.output.map((item: any) => collectText(item?.content, 'output_text')).join('') : '');
        } else {
            const supportsLegacyParams = !/^(gpt-5|o[1-9])/.test(model);
            const usesFixedSampling = /^(kimi-|moonshot-)/.test(model) || /\/kimi-/i.test(model);
            const samplingTemperature = typeof settings.temperature === 'number' ? settings.temperature : DEFAULT_TEMPERATURE;
            data = await http.json(apiRoute(endpoint, '/chat/completions'), requestHeaders(settings), {
                model, messages,
                ...(supportsLegacyParams ? { max_tokens: maxTokens, ...(!usesFixedSampling ? { temperature: samplingTemperature } : {}) }
                    : { max_completion_tokens: maxTokens }),
                ...(model.startsWith('deepseek-') && !['deepseek-chat', 'deepseek-reasoner'].includes(model)
                    ? { thinking: { type: 'disabled' } } : {})
            });
            content = pickCompatibleText(data?.choices?.[0]?.message) || data?.choices?.[0]?.text ||
                data?.output_text || pickCompatibleText(data?.message) || collectText(data?.content, 'text');
        }
        if (typeof content !== 'string' || !content.trim()) throw new ModelRequestError('format', undefined, summarize(data));
        const prompt = data.usage?.prompt_tokens ?? data.usage?.input_tokens ?? 0;
        const completion = data.usage?.completion_tokens ?? data.usage?.output_tokens ?? 0;
        return { success: true, content, tokensUsed: { prompt, completion, total: data.usage?.total_tokens ?? prompt + completion } };
    });
}

function summarize(data: unknown): string {
    if (data == null) return '';
    try {
        const text = JSON.stringify(data);
        return text.length > 180 ? text.slice(0, 180) + '…' : text;
    } catch { return ''; }
}

function collectText(items: unknown, type: string): string {    if (!Array.isArray(items)) return '';
    return items.filter(item => item?.type === type && typeof item.text === 'string').map(item => item.text).join('');
}

function pickCompatibleText(message: any): string {
    if (!message) return '';
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content.filter(item => item?.type === 'text' && typeof item.text === 'string').map(item => item.text).join('');
    }
    if (typeof message.reasoning_content === 'string') return message.reasoning_content;
    return '';
}

export function requestTextStream(
    settings: ApiSettings, system: string, input: string, fetchFn: typeof fetch,
    onChunk: (delta: string) => void, testing = false, externalSignal?: AbortSignal
): Promise<AIResponse> {
    validateConnection(settings);
    return withinModelTimeout(settings.timeout, async signal => {
        const http = modelHttp(fetchFn, signal);
        const { model, endpoint } = settings;
        const maxTokens = testing ? (/^(claude-|glm-|kimi-)|\/claude-/.test(settings.model) ? 512 : 128) : DEFAULT_MAX_TOKENS;
        const messages = [{ role: 'system', content: system }, { role: 'user', content: input }];
        let content = '';
        let promptTokens = 0;
        let completionTokens = 0;

        const handle = (payload: string) => {
            let data: any;
            try { data = JSON.parse(payload); } catch { return; }
            let delta = '';
            if (settings.protocol === 'anthropic') {
                if (data.type === 'message_start') promptTokens = data.message?.usage?.input_tokens ?? promptTokens;
                if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') delta = data.delta?.text ?? '';
                if (data.type === 'message_delta') completionTokens = data.usage?.output_tokens ?? completionTokens;
            } else if (settings.protocol === 'responses') {
                if (data.type === 'response.output_text.delta') delta = data.delta ?? '';
                const usage = data.response?.usage;
                if (usage) {
                    promptTokens = usage.input_tokens ?? promptTokens;
                    completionTokens = usage.output_tokens ?? completionTokens;
                }
            } else {
                const choice = data?.choices?.[0];
                const raw: any = choice?.delta?.content ?? choice?.message?.content ?? choice?.text ?? '';
                if (typeof raw === 'string') {
                    delta = raw;
                } else if (Array.isArray(raw)) {
                    delta = raw.filter((item: any) => item?.type === 'text' && typeof item.text === 'string').map((item: any) => item.text).join('');
                }
                if (!delta) delta = choice?.delta?.reasoning_content ?? choice?.message?.reasoning_content ?? '';
                const usage = data.usage;
                if (usage) {
                    promptTokens = usage.prompt_tokens ?? usage.input_tokens ?? promptTokens;
                    completionTokens = usage.completion_tokens ?? usage.output_tokens ?? completionTokens;
                }
            }
            if (delta) { content += delta; onChunk(delta); }
        };

        if (settings.protocol === 'anthropic') {
            await http.stream(apiRoute(endpoint, '/messages'), requestHeaders(settings, {
                'x-api-key': settings.apiKey, 'anthropic-version': '2023-06-01'
            }), { model, system, messages: messages.slice(1), max_tokens: maxTokens, stream: true }, handle, signal);
        } else if (settings.protocol === 'responses') {
            await http.stream(apiRoute(endpoint, '/responses'), requestHeaders(settings), {
                model, instructions: system, input, max_output_tokens: maxTokens, store: false, stream: true,
                ...(model.startsWith('gpt-5.6') ? { reasoning: { effort: 'none' } } : {})
            }, handle, signal);
        } else {
            const supportsLegacyParams = !/^(gpt-5|o[1-9])/.test(model);
            const usesFixedSampling = /^(kimi-|moonshot-)/.test(model) || /\/kimi-/i.test(model);
            const samplingTemperature = typeof settings.temperature === 'number' ? settings.temperature : DEFAULT_TEMPERATURE;
            await http.stream(apiRoute(endpoint, '/chat/completions'), requestHeaders(settings), {
                model, messages, stream: true,
                ...(supportsLegacyParams ? { max_tokens: maxTokens, ...(!usesFixedSampling ? { temperature: samplingTemperature } : {}) }
                    : { max_completion_tokens: maxTokens }),
                ...(model.startsWith('deepseek-') && !['deepseek-chat', 'deepseek-reasoner'].includes(model)
                    ? { thinking: { type: 'disabled' } } : {})
            }, handle, signal);
        }

        if (typeof content !== 'string' || !content.trim()) throw new ModelRequestError('format');
        return {
            success: true, content,
            tokensUsed: { prompt: promptTokens, completion: completionTokens, total: promptTokens + completionTokens }
        };
    }, externalSignal);
}
