import { DEFAULT_SETTINGS, type WorkbenchSettings } from '../types';

export const MODEL_KINDS = ['chat', 'image', 'video'] as const;
export type ModelKind = typeof MODEL_KINDS[number];

export const MODEL_PROTOCOLS = {
    chat: ['compatible', 'responses', 'anthropic'],
    image: ['compatible', 'openai-image', 'gemini-image', 'ark-image', 'wan-image', 'cogview', 'siliconflow-image'],
    video: ['compatible', 'ark-video', 'wan-video', 'minimax-video', 'vidu-video', 'runway-video', 'gemini-video']
} as const;

export type ModelProtocol = typeof MODEL_PROTOCOLS[ModelKind][number];

export interface ModelProfile {
    id: string;
    kind: ModelKind;
    name: string;
    provider: string;
    protocol?: ModelProtocol;
    endpoint: string;
    apiKey: string;
    model: string;
    timeout: number;
    headers: Record<string, string>;
    size?: string;
    duration?: number;
    createdAt: number;
}

export type ModelSettings = Pick<WorkbenchSettings, 'api' | 'images' | 'videos' | 'profiles' | 'activeProfile'>;

export const MODEL_DEFAULTS = {
    chat: { timeout: 60, size: '', duration: 0 },
    image: { timeout: 120, size: '1024x1024', duration: 0 },
    video: { timeout: 600, size: '720x1280', duration: 5 }
};

export function uid(kind: ModelKind): string {
    return 'p_' + kind + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

export function blankProfile(kind: ModelKind): ModelProfile {
    return {
        id: uid(kind), kind, name: '', provider: 'custom', protocol: 'compatible',
        endpoint: '', apiKey: '', model: '', headers: {}, createdAt: Date.now(), ...MODEL_DEFAULTS[kind]
    };
}

export function protocolFor(kind: ModelKind, value: unknown): ModelProtocol {
    return (MODEL_PROTOCOLS[kind] as readonly unknown[]).includes(value) ? value as ModelProtocol : 'compatible';
}

export function activeModel(settings: ModelSettings, kind: ModelKind): ModelProfile | undefined {
    return settings.profiles.find(profile => profile.kind === kind && profile.id === settings.activeProfile[kind]);
}

export function migrateModelSettings(settings: ModelSettings, alreadyMigrated: boolean): void {
    for (const kind of MODEL_KINDS) {
        const source = kind === 'chat' ? settings.api : kind === 'image' ? settings.images : settings.videos;
        const defaults = kind === 'chat' ? DEFAULT_SETTINGS.api : kind === 'image' ? DEFAULT_SETTINGS.images : DEFAULT_SETTINGS.videos;
        const hasCustomConnection = Boolean(source.apiKey?.trim()) || Object.keys(source.headers ?? {}).length > 0 ||
            (Boolean(source.endpoint?.trim()) && source.endpoint !== defaults.endpoint) ||
            (Boolean(source.model?.trim()) && source.model !== defaults.model);
        if (!alreadyMigrated && hasCustomConnection) {
            const profile = {
                ...blankProfile(kind),
                name: source.model || 'Legacy model',
                endpoint: source.endpoint,
                apiKey: source.apiKey,
                model: source.model,
                protocol: protocolFor(kind, source.protocol),
                timeout: source.timeout || MODEL_DEFAULTS[kind].timeout,
                headers: { ...source.headers },
                size: 'size' in source ? source.size : undefined,
                duration: 'duration' in source ? source.duration : undefined
            };
            settings.profiles.push(profile);
            settings.activeProfile[kind] = profile.id;
        } else {
            const profile = activeModel(settings, kind);
            if (!profile) {
                settings.activeProfile[kind] = '';
            } else if (profile.protocol === undefined) {
                // Previous releases only used the compatibility protocol, even for vendor-labeled presets.
                profile.protocol = 'compatible';
                if ((!profile.headers || Object.keys(profile.headers).length === 0) && source.headers) {
                    profile.headers = { ...source.headers };
                }
                if ('size' in source) profile.size ||= source.size;
                if ('duration' in source) profile.duration ||= source.duration;
            }
        }
    }
}

export function saveModelProfile(settings: ModelSettings, profile: ModelProfile): void {
    const index = settings.profiles.findIndex(item => item.kind === profile.kind && item.id === profile.id);
    if (index >= 0) {
        settings.profiles[index] = profile;
        return;
    }
    const first = !settings.profiles.some(item => item.kind === profile.kind);
    settings.profiles.push(profile);
    if (first) settings.activeProfile[profile.kind] = profile.id;
}

export function removeModelProfile(settings: ModelSettings, profile: ModelProfile, replacement?: string): void {
    if (activeModel(settings, profile.kind)?.id === profile.id) {
        const next = settings.profiles.find(item =>
            item.kind === profile.kind && item.id === replacement && item.id !== profile.id);
        settings.activeProfile[profile.kind] = next?.id ?? '';
    }
    settings.profiles = settings.profiles.filter(item => item.kind !== profile.kind || item.id !== profile.id);
}

export function modelConnection(profile: ModelProfile | undefined, kind: ModelKind) {
    return {
        endpoint: profile?.endpoint ?? '',
        apiKey: profile?.apiKey ?? '',
        model: profile?.model ?? '',
        timeout: profile?.timeout || MODEL_DEFAULTS[kind].timeout,
        headers: { ...profile?.headers },
        protocol: protocolFor(kind, profile?.protocol)
    };
}

export function syncActiveProfileToLegacy(settings: ModelSettings): void {
    const chat = activeModel(settings, 'chat');
    const image = activeModel(settings, 'image');
    const video = activeModel(settings, 'video');
    settings.api = { ...settings.api, ...modelConnection(chat, 'chat') };
    settings.images = {
        ...settings.images, ...modelConnection(image, 'image'),
        size: image?.size || MODEL_DEFAULTS.image.size
    };
    settings.videos = {
        ...settings.videos, ...modelConnection(video, 'video'),
        size: video?.size || MODEL_DEFAULTS.video.size,
        duration: video?.duration || MODEL_DEFAULTS.video.duration
    };
}
