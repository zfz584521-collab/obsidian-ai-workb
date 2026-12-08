import type { ModelProtocol } from '../services/model-profiles';
import type { AvatarSource, VoiceSource } from '../digital-human/types';

export type VideoProviderType = 'openai-compatible' | 'webhook';

export interface VideoGenerationSettings {
    protocol?: ModelProtocol;
    headers?: Record<string, string>;
    provider: VideoProviderType;
    endpoint: string;
    apiKey: string;
    model: string;
    size: string;
    /** 兜底/纯画面片段时长（秒）；口播片段按文案字数自适应估算 */
    duration: number;
    timeout: number;
    retryCount: number;
    pollInterval: number;
    maxPollAttempts: number;
    /** ffmpeg 可执行文件路径；留空时使用系统 PATH 中的 ffmpeg */
    ffmpegPath: string;
    /** 口播语速（字/秒），用于按文案字数估算片段时长 */
    charsPerSecond: number;
    /** 单个片段自适应时长上限（秒） */
    maxClipDuration: number;
}

export const DEFAULT_VIDEO_SETTINGS: VideoGenerationSettings = {
    provider: 'openai-compatible',
    endpoint: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'video-model',
    size: '1080x1920',
    duration: 5,
    timeout: 600,
    retryCount: 1,
    pollInterval: 5,
    maxPollAttempts: 120,
    ffmpegPath: '',
    charsPerSecond: 4,
    maxClipDuration: 60
};

export interface VideoGenerationRequest {
    prompt: string;
    size: string;
    duration: number;
    /** 口播文案；口播视频时与该段画面提示词对应，供上游配音 / 对口型使用 */
    script?: string;
    /** 绑定的人物形象（照片路径或已训练形象 ID），跨片段保持一致 */
    avatar?: AvatarSource;
    /** 绑定的音色（声音样本路径或已克隆音色 ID），跨片段保持一致 */
    voice?: VoiceSource;
}

export interface GeneratedVideo {
    bytes: Uint8Array;
    extension: 'mp4' | 'webm' | 'mov';
    mimeType: 'video/mp4' | 'video/webm' | 'video/quicktime';
}

export interface VideoProvider {
    generate(request: VideoGenerationRequest): Promise<GeneratedVideo>;
}
