import type { ModelKind, ModelProtocol } from './model-profiles';

export interface ModelPreset {
    provider: string;
    label: string;
    model: string;
    endpoint: string;
    protocol: ModelProtocol;
    docs: string;
    size?: string;
    duration?: number;
    minimumDuration?: number;
    dashscope?: 'text' | 'media';
}

const ark = 'https://ark.cn-beijing.volces.com/api/v3';
const dashText = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const dashMedia = 'https://dashscope.aliyuncs.com/api/v1';
const google = 'https://generativelanguage.googleapis.com/v1beta';
const zhipu = 'https://open.bigmodel.cn/api/paas/v4';
const silicon = 'https://api.siliconflow.cn/v1';

// All IDs belong to the service and endpoint in the same row.
export const modelCatalog: Record<ModelKind, readonly ModelPreset[]> = {
    chat: [
        { provider: 'openai', label: 'OpenAI GPT-5.6 Sol', model: 'gpt-5.6-sol', endpoint: 'https://api.openai.com/v1', protocol: 'responses', docs: 'https://developers.openai.com/api/docs/models' },
        { provider: 'openai', label: 'OpenAI GPT-5.6 Terra', model: 'gpt-5.6-terra', endpoint: 'https://api.openai.com/v1', protocol: 'responses', docs: 'https://developers.openai.com/api/docs/models' },
        { provider: 'anthropic', label: 'Claude Sonnet 5.5', model: 'claude-sonnet-5-5', endpoint: 'https://api.anthropic.com/v1', protocol: 'anthropic', docs: 'https://platform.claude.com/docs/en/models/overview' },
        { provider: 'anthropic', label: 'Claude Haiku 5.5', model: 'claude-haiku-5-5', endpoint: 'https://api.anthropic.com/v1', protocol: 'anthropic', docs: 'https://platform.claude.com/docs/en/models/overview' },
        { provider: 'gemini', label: 'Google Gemini 4 Hydrogen', model: 'gemini-4-hydrogen', endpoint: google + '/openai', protocol: 'compatible', docs: 'https://aistudio.google.com/docs/openai' },
        { provider: 'deepseek', label: 'DeepSeek Flash', model: 'deepseek-flash', endpoint: 'https://api.deepseek.com', protocol: 'compatible', docs: 'https://api-docs.deepseek.com/' },
        { provider: 'deepseek', label: 'DeepSeek V4 Pro', model: 'deepseek-v4-pro', endpoint: 'https://api.deepseek.com', protocol: 'compatible', docs: 'https://api-docs.deepseek.com/' },
        { provider: 'qwen', label: '通义千问 Qwen Plus', model: 'qwen-plus', endpoint: dashText, protocol: 'compatible', dashscope: 'text', docs: 'https://www.alibabacloud.com/help/en/model-studio/text-generation' },
        { provider: 'qwen', label: '通义千问 Qwen Flash', model: 'qwen-flash', endpoint: dashText, protocol: 'compatible', dashscope: 'text', docs: 'https://www.alibabacloud.com/help/en/model-studio/text-generation' },
        { provider: 'kimi', label: '月之暗面 Kimi K3', model: 'kimi-k3', endpoint: 'https://api.moonshot.cn/v1', protocol: 'compatible', docs: 'https://platform.kimi.com/docs/guide/use-kimi-in-hermes-agent.md' },
        { provider: 'zhipu', label: '智谱 GLM-5.1', model: 'glm-5.1', endpoint: zhipu, protocol: 'compatible', docs: 'https://docs.bigmodel.cn/cn/guide/models/text/glm-5.1' },
        { provider: 'doubao', label: '火山方舟 豆包 Seed 2.0 Lite', model: 'doubao-seed-2-0-lite-260428', endpoint: ark, protocol: 'compatible', docs: 'https://docs.volcengine.com/docs/ark/responses-api-deep-thinking?lang=zh' },
        { provider: 'siliconflow', label: '硅基流动 Qwen3.6 27B', model: 'Qwen/Qwen3.6-27B', endpoint: silicon, protocol: 'compatible', docs: 'https://docs.siliconflow.cn/docs/userguide/capabilities/text-generation' },
        { provider: 'siliconflow', label: '硅基流动 Kimi K2.6', model: 'Pro/moonshotai/Kimi-K2.6', endpoint: silicon, protocol: 'compatible', docs: 'https://docs.siliconflow.cn/docs/userguide/capabilities/text-generation' },
        { provider: 'openrouter', label: 'OpenRouter Claude Sonnet 5.5', model: 'anthropic/claude-sonnet-5.5', endpoint: 'https://openrouter.ai/api/v1', protocol: 'compatible', docs: 'https://openrouter.ai/anthropic/claude-sonnet-5.5' }
    ],
    image: [
        { provider: 'openai', label: 'OpenAI GPT Image 2.6 Flare', model: 'gpt-image-2.6-flare', endpoint: 'https://api.openai.com/v1', protocol: 'openai-image', size: '1024x1024', docs: 'https://developers.openai.com/api/docs/guides/image-generation' },
        { provider: 'gemini', label: 'Google Nano Banana 2.1', model: 'gemini-nano-banana-2.1', endpoint: google, protocol: 'gemini-image', size: '1:1', docs: 'https://aistudio.google.com/docs/image-generation' },
        { provider: 'gemini', label: 'Google Nano Banana 2 Lite', model: 'gemini-3.1-flash-lite-image', endpoint: google, protocol: 'gemini-image', size: '1:1', docs: 'https://aistudio.google.com/docs/image-generation' },
        { provider: 'doubao-image', label: '火山方舟 Seedream 5.0 Pro', model: 'doubao-seedream-5-0-pro-260628', endpoint: ark, protocol: 'ark-image', size: '2K', docs: 'https://api.volcengine.com/api-docs/view?action=ImageGenerations&serviceCode=ark&version=2024-01-01' },
        { provider: 'qwen-image', label: '通义万相 Wan 2.6 生图', model: 'wan2.6-image', endpoint: dashMedia, protocol: 'wan-image', size: '1280*1280', dashscope: 'media', docs: 'https://www.alibabacloud.com/help/en/model-studio/wan-image-generation-api-reference' },
        { provider: 'zhipu-image', label: '智谱 CogView-4', model: 'cogview-4', endpoint: zhipu, protocol: 'cogview', size: '1024x1024', docs: 'https://docs.bigmodel.cn/cn/guide/models/image-generation/cogview-4' },
        { provider: 'siliconflow', label: '硅基流动 Kolors', model: 'Kwai-Kolors/Kolors', endpoint: silicon, protocol: 'siliconflow-image', size: '1024x1024', docs: 'https://docs.siliconflow.cn/docs/api/images-generations-post' }
    ],
    video: [
        { provider: 'doubao-video', label: '火山方舟 Seedance 2.5', model: 'doubao-seedance-2-5-260628', endpoint: ark, protocol: 'ark-video', size: '720x1280', duration: 5, minimumDuration: 4, docs: 'https://docs.volcengine.com/docs/ark/create-video-generation-task-api' },
        { provider: 'qwen-video', label: '通义万相 Wan 2.7 文生视频', model: 'wan2.7-t2v-2026-06-12', endpoint: dashMedia, protocol: 'wan-video', size: '720x1280', duration: 5, minimumDuration: 2, dashscope: 'media', docs: 'https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference' },
        { provider: 'minimax-video', label: 'MiniMax 海螺 H3', model: 'MiniMax-H3', endpoint: 'https://api.minimax.io/v2', protocol: 'minimax-video', size: '768x1366', duration: 5, minimumDuration: 4, docs: 'https://platform.minimax.io/docs/guides/video-generation' },
        { provider: 'vidu', label: 'Vidu Q1 文生视频', model: 'viduq1', endpoint: 'https://api.vidu.com/ent/v2', protocol: 'vidu-video', size: '1080x1920', duration: 5, minimumDuration: 5, docs: 'https://docs.platform.vidu.com/334383376e0' },
        { provider: 'runway', label: 'Runway Gen-4.5', model: 'gen4.5', endpoint: 'https://api.dev.runwayml.com/v1', protocol: 'runway-video', size: '720x1280', duration: 5, minimumDuration: 2, docs: 'https://docs.dev.runwayml.com/api/' },
        { provider: 'runway-kling', label: 'Runway · 可灵 Kling 4.0', model: 'kling_4', endpoint: 'https://api.dev.runwayml.com/v1', protocol: 'runway-video', size: '720x1280', duration: 5, minimumDuration: 3, docs: 'https://docs.dev.runwayml.com/api/' },
        { provider: 'gemini-video', label: 'Google Gemini Omni Flash', model: 'gemini-omni-1.2-flash', endpoint: google, protocol: 'gemini-video', size: '720x1280', duration: 5, minimumDuration: 3, docs: 'https://aistudio.google.com/docs/omni' }
    ]
};

export const dashscopeRegions = [
    { id: 'cn-beijing', label: 'Beijing', publicHost: 'dashscope.aliyuncs.com' },
    { id: 'ap-southeast-1', label: 'Singapore', publicHost: 'dashscope-intl.aliyuncs.com' }
] as const;

export function dashscopeEndpoint(service: 'text' | 'media', region: typeof dashscopeRegions[number]['id'], workspace: string): string {
    const suffix = service === 'text' ? '/compatible-mode/v1' : '/api/v1';
    const regionInfo = dashscopeRegions.find(item => item.id === region)!;
    return 'https://' + (workspace ? workspace + '.' + region + '.maas.aliyuncs.com' : regionInfo.publicHost) + suffix;
}

export function filterModelPresets(kind: ModelKind, query: string): readonly ModelPreset[] {
    const words = query.trim().toLowerCase().split(/\s+/);
    return modelCatalog[kind].filter(preset =>
        words.every(word => (preset.label + ' ' + preset.provider + ' ' + preset.model).toLowerCase().includes(word))
    );
}

export function selectedPreset(kind: ModelKind, provider: string, model: string, protocol?: ModelProtocol): ModelPreset | undefined {
    return modelCatalog[kind].find(preset => preset.provider === provider && preset.model === model && preset.protocol === protocol);
}
