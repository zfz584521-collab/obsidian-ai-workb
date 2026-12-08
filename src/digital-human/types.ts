import type { ModelProtocol } from '../services/model-profiles';

/** 数字人形象来源：本人照片（vault 路径）或上游已训练的形象 ID。 */
export interface AvatarSource {
    kind: 'photo' | 'avatarId';
    /** 照片在 vault 中的相对路径 */
    path?: string;
    /** 上游已训练数字人形象 ID */
    avatarId?: string;
}

/** 声音来源：本人声音样本（vault 路径）或上游已克隆音色 ID。 */
export interface VoiceSource {
    kind: 'sample' | 'voiceId';
    /** 声音样本在 vault 中的相对路径 */
    path?: string;
    /** 上游已克隆音色 ID */
    voiceId?: string;
}

/** 一次数字人口播任务的输入。 */
export interface AvatarGenerationRequest {
    /** 口播文案 */
    script: string;
    avatar: AvatarSource;
    voice: VoiceSource;
    aspectRatio: string;
    duration: number;
}

export interface GeneratedAvatarAudio {
    bytes: Uint8Array;
    extension: 'mp3' | 'wav' | 'm4a';
    mimeType: string;
}

export interface GeneratedAvatarVideo {
    bytes: Uint8Array;
    extension: 'mp4' | 'webm' | 'mov';
    mimeType: string;
    /** 上游单独返回的克隆配音音频（可选） */
    audio?: GeneratedAvatarAudio;
}

export interface AvatarProvider {
    generate(request: AvatarGenerationRequest): Promise<GeneratedAvatarVideo>;
}

export interface AvatarGenerationSettings {
    protocol?: ModelProtocol;
    headers?: Record<string, string>;
    endpoint: string;
    apiKey: string;
    model: string;
    aspectRatio: string;
    duration: number;
    timeout: number;
    retryCount: number;
    pollInterval: number;
    maxPollAttempts: number;
    /** 默认已训练形象 ID；任务未指定照片时使用 */
    defaultAvatarId: string;
    /** 默认已克隆音色 ID */
    defaultVoiceId: string;
}

export const DEFAULT_AVATAR_SETTINGS: AvatarGenerationSettings = {
    endpoint: '',
    apiKey: '',
    model: '',
    aspectRatio: '1080x1920',
    duration: 15,
    timeout: 600,
    retryCount: 1,
    pollInterval: 5,
    maxPollAttempts: 120,
    defaultAvatarId: '',
    defaultVoiceId: ''
};
