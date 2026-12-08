import { createImageProvider, createVideoProvider } from './media-models';
import { modelConnection, type ModelProfile, type ModelSettings } from './model-profiles';
import { selectedPreset } from './model-catalog';
import { errorForStatus, ModelRequestError, validateConnection } from './model-http';
import { requestText } from './text-model';
import { ImageProviderError } from '../wechat-images/image-provider';
import { VideoProviderError } from '../video-generation/video-provider';
import type { GeneratedImage } from '../wechat-images/types';
import type { GeneratedVideo } from '../video-generation/types';

export type TestStage = 'requesting' | 'waiting' | 'downloading';
export type TestResult =
    | { kind: 'chat'; text: string }
    | { kind: 'image'; media: GeneratedImage }
    | { kind: 'video'; media: GeneratedVideo };

export class ModelTester {
    private pending = new Set<string>();

    constructor(private fetchFn: typeof fetch) {}

    async run(
        profile: ModelProfile,
        settings: Pick<ModelSettings, 'images' | 'videos'>,
        confirm: (duration?: number) => boolean,
        progress: (stage: TestStage) => void = () => {}
    ): Promise<TestResult | undefined> {
        if (this.pending.has(profile.id)) return;
        const connection = modelConnection(profile, profile.kind);
        validateConnection(connection);
        const preset = selectedPreset(profile.kind, profile.provider, profile.model, profile.protocol);
        const duration = profile.kind === 'video' ? preset?.minimumDuration ?? profile.duration : undefined;
        if (profile.kind !== 'chat' && !confirm(duration)) return;
        this.pending.add(profile.id);

        try {
            progress('requesting');
            if (profile.kind === 'chat') {
                const result = await requestText(connection, 'Reply briefly and exactly as requested.',
                    'Reply with the exact phrase: AI Workbench OK', this.fetchFn, true);
                const secrets = [connection.apiKey, ...Object.values(connection.headers)].filter(Boolean);
                const text = secrets.reduce((value, secret) => value.split(secret).join('••••'), result.content ?? '');
                return { kind: 'chat', text: text.trim().slice(0, 220) };
            }
            if (profile.kind === 'image') {
                const provider = createImageProvider({ ...settings.images, ...connection, retryCount: 0 }, this.fetchFn);
                const media = await provider.generate({
                    prompt: 'A small blue ceramic sphere on a pale grey background, soft studio lighting.',
                    size: profile.size || settings.images.size
                });
                return { kind: 'image', media };
            }
            const provider = createVideoProvider({ ...settings.videos, ...connection, retryCount: 0 }, this.fetchFn, progress);
            const media = await provider.generate({
                prompt: 'A blue ceramic sphere rolls gently across a pale grey table. Static camera, soft studio lighting.',
                size: profile.size || settings.videos.size,
                duration: duration || settings.videos.duration
            });
            return { kind: 'video', media };
        } catch (error) {
            if (error instanceof ModelRequestError) throw error;
            if (error instanceof ImageProviderError || error instanceof VideoProviderError) {
                if (error.status) throw errorForStatus(error.status);
                if (error instanceof ImageProviderError && error.causeCode) throw new ModelRequestError(error.causeCode);
                if (/超时/.test(error.message)) throw new ModelRequestError('timeout');
                if (/网络/.test(error.message)) throw new ModelRequestError('network');
                if (/任务失败/.test(error.message)) throw new ModelRequestError('task');
                throw new ModelRequestError('format');
            }
            throw new ModelRequestError('network');
        } finally {
            this.pending.delete(profile.id);
        }
    }
}
