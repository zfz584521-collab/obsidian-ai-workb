import type { ImageGenerationSettings, ImageProvider } from '../wechat-images/types';
import { OpenAICompatibleImageProvider } from '../wechat-images/image-provider';
import type { VideoGenerationSettings, VideoProvider } from './types';
import { OpenAICompatibleVideoProvider } from './video-provider';
import { splitVideoClips, estimateClipDuration, type VideoClip } from './clips';
import { extractAvatarCandidates, type AvatarCandidate } from '../digital-human/workflow';
import type { AvatarSource, VoiceSource } from '../digital-human/types';
import {
    extractVideoAssets,
    FfmpegVideoMerger,
    type VideoAssetRef,
    type VideoMerger
} from './merger';

interface WorkflowFile {
    path: string;
    extension: string;
    basename: string;
}

interface WorkflowApp {
    workspace: {
        getActiveFile(): WorkflowFile | null;
        getActiveViewOfType(type: any): unknown;
    };
    vault: {
        read(file: WorkflowFile): Promise<string>;
        modify(file: WorkflowFile, content: string): Promise<void>;
        createFolder?(path: string): Promise<unknown>;
        adapter: {
            exists(path: string): Promise<boolean>;
            writeBinary(path: string, data: ArrayBuffer): Promise<void>;
            readBinary?(path: string): Promise<ArrayBuffer>;
            getBasePath?(): string;
        };
    };
}

interface WorkflowStatus {
    setProcessing(action: string): void;
    setProgress(action: string, completed: number, total: number): void;
    setCompleted(tokens?: number): void;
    setError(error: string): void;
}

export interface PromptBuildOptions {
    /** 是否口播视频：口播模式下每个分镜需配与全文对应的口播文案 */
    voiceover: boolean;
}

export interface VideoPromptBuilder {
    snapshot?(): VideoPromptBuilder;
    build(source: string, options?: PromptBuildOptions): Promise<string>;
}

export interface VideoWorkflowResult {
    success: boolean;
    outputPath?: string;
    error?: string;
}

export interface VideoBatchResult extends VideoWorkflowResult {
    successCount?: number;
    failureCount?: number;
    outputs?: string[];
    errors?: string[];
}

/** 绑定到本次所有片段的人物形象与音色，保证跨片段一致。 */
export interface ClipCharacterBinding {
    avatar?: AvatarSource;
    voice?: VoiceSource;
}

export interface VideoPromptPreparationResult {
    success: boolean;
    file?: WorkflowFile;
    prompt?: string;
    /** 是否口播视频 */
    voiceover?: boolean;
    error?: string;
}

type ProviderFactory = (settings: VideoGenerationSettings) => VideoProvider;
type ImageProviderFactory = (settings: ImageGenerationSettings) => ImageProvider;

const VIDEO_PROMPT_HEADING = 'AI 短视频提示词';
const VIDEO_IMAGE_HEADING = 'AI 短视频参考图';
const VIDEO_OUTPUT_HEADING = 'AI 生成短视频';
const VIDEO_MERGED_HEADING = 'AI 合成长视频';

const PROMPT_VOICEOVER_TAG = '> 口播视频';
const PROMPT_PICTURE_ONLY_TAG = '> 纯画面视频（BGM）';

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateSettings(settings: VideoGenerationSettings): void {
    let url: URL;
    try {
        url = new URL(settings.endpoint);
    } catch {
        throw new Error('视频 API 地址格式无效');
    }
    const localhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localhost)) {
        throw new Error('视频 API 必须使用 HTTPS，本地服务除外');
    }
    if (!settings.apiKey.trim()) throw new Error('请先配置视频 API Key');
    if (!settings.model.trim()) throw new Error('请先配置视频模型');
    if (!settings.size.trim()) throw new Error('请先配置视频尺寸');
    if (settings.duration < 1 || settings.duration > 60) {
        throw new Error('视频时长必须在 1 到 60 秒之间');
    }
}

function validateImageSettings(settings?: ImageGenerationSettings): ImageGenerationSettings {
    if (!settings) throw new Error('请先配置图片生成模型');
    let url: URL;
    try {
        url = new URL(settings.endpoint);
    } catch {
        throw new Error('图片 API 地址格式无效');
    }
    const localhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localhost)) {
        throw new Error('图片 API 必须使用 HTTPS，本地服务除外');
    }
    if (!settings.apiKey.trim()) throw new Error('请先配置图片 API Key');
    if (!settings.model.trim()) throw new Error('请先配置图片模型');
    if (!settings.size.trim()) throw new Error('请先配置图片尺寸');
    return settings;
}

function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
}

function extensionOf(path: string): string {
    const match = /\.([a-z0-9]+)$/i.exec(path);
    return match ? match[1].toLowerCase() : '';
}

function splitPath(path: string): { parent: string; basename: string } {
    const normalized = normalizePath(path);
    const slash = normalized.lastIndexOf('/');
    const parent = slash >= 0 ? normalized.slice(0, slash) : '';
    const filename = slash >= 0 ? normalized.slice(slash + 1) : normalized;
    return { parent, basename: filename.replace(/\.md$/i, '') };
}

function normalizePath(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '');
}

function joinPath(parent: string, child: string): string {
    return parent ? `${parent}/${child}` : child;
}

function relativeEmbedPath(filePath: string, assetPath: string): string {
    const { parent } = splitPath(filePath);
    return parent && assetPath.startsWith(`${parent}/`)
        ? assetPath.slice(parent.length + 1)
        : assetPath;
}

async function resolveAssetPath(
    file: WorkflowFile,
    exists: (path: string) => Promise<boolean>,
    filenamePrefix: string,
    extension: string
): Promise<{ assetDirPath: string; assetPath: string }> {
    const { parent, basename } = splitPath(file.path);
    const assetDirPath = joinPath(parent, `${basename}-assets`);
    for (let counter = 1; counter <= 100; counter++) {
        const assetPath = joinPath(
            assetDirPath,
            `${filenamePrefix}-${String(counter).padStart(2, '0')}.${extension}`
        );
        if (!await exists(assetPath)) return { assetDirPath, assetPath };
    }
    throw new Error('无法创建文件：文件名冲突过多');
}

function parsePromptBlock(markdown: string): { prompt: string; voiceover: boolean } | undefined {
    const lines = markdown.split(/\r?\n/);
    const headingIndex = lines.findIndex(line =>
        /^##\s+AI\s*短视频提示词\s*$/.test(line.trim())
    );
    if (headingIndex < 0) return undefined;
    const body: string[] = [];
    let voiceover = false;
    for (let index = headingIndex + 1; index < lines.length; index++) {
        const line = lines[index];
        if (/^##\s+/.test(line.trim())) break;
        const trimmed = line.trim();
        if (trimmed === PROMPT_VOICEOVER_TAG) { voiceover = true; continue; }
        if (trimmed === PROMPT_PICTURE_ONLY_TAG) { voiceover = false; continue; }
        body.push(line);
    }
    const prompt = body.join('\n').trim();
    if (!prompt) return undefined;
    return { prompt, voiceover };
}

function extractPromptBlock(markdown: string): string | undefined {
    return parsePromptBlock(markdown)?.prompt;
}

interface PromptTextClient {
    chat(prompt: string, content: string): Promise<{ success: boolean; content?: string; error?: string }>;
    snapshot?(): PromptTextClient;
}

export class AIShortVideoPromptBuilder implements VideoPromptBuilder {
    constructor(private textClient: PromptTextClient) {}

    snapshot(): VideoPromptBuilder {
        return new AIShortVideoPromptBuilder(this.textClient.snapshot?.() ?? this.textClient);
    }

    async build(source: string, options?: PromptBuildOptions): Promise<string> {
        const voiceover = options?.voiceover ?? false;
        const prompt = voiceover
            ? [
                '请把下面的文章或脚本改写成适合 AI 视频生成模型的竖屏短视频分镜提示词。',
                '每个分镜必须同时给出：【画面】画面提示词，包含主体、场景、动作、光线、风格和节奏；【口播】与本段画面对应的口播文案。',
                '口播文案要承接文章全文的逻辑和顺序，符合原文事实与观点，口语自然、长度与该段画面匹配，不要添加原文没有的信息。',
                '如果原文已经是分镜脚本，请保留分镜结构并压缩成可直接生成视频的提示词与对应口播。',
                '只返回分镜提示词和口播文案，不要解释。'
            ].join('\n')
            : [
                '请把下面的短视频文案或脚本改写成适合 AI 视频生成模型的中文提示词。',
                '要求：竖屏短视频，镜头语言清晰，包含主体、场景、动作、光线、风格和节奏；成片以画面配乐和 BGM 为主，不需要口播文案。',
                '如果原文已经是分镜脚本，请保留分镜结构并压缩成可直接生成视频的提示词。',
                '只返回提示词，不要解释。'
            ].join('\n');
        const response = await this.textClient.chat(prompt, source);
        if (!response.success || !response.content?.trim()) {
            throw new Error(response.error || '视频提示词生成失败');
        }
        return response.content.trim();
    }
}

export class VideoGenerationWorkflow {
    private running = false;

    constructor(
        private app: WorkflowApp,
        private status: WorkflowStatus,
        private promptBuilder: VideoPromptBuilder,
        private settings: VideoGenerationSettings,
        private providerFactory: ProviderFactory =
            value => new OpenAICompatibleVideoProvider(value),
        private markdownViewType?: unknown,
        private imageSettings?: ImageGenerationSettings,
        private imageProviderFactory: ImageProviderFactory =
            value => new OpenAICompatibleImageProvider(value),
        private mergerFactory: (settings: VideoGenerationSettings) => VideoMerger =
            value => new FfmpegVideoMerger(value.ffmpegPath)
    ) {
        this.merger = this.mergerFactory(this.settings);
    }

    private merger: VideoMerger;

    updateSettings(settings: VideoGenerationSettings): void {
        this.settings = { ...settings };
        this.merger = this.mergerFactory(this.settings);
    }

    updateImageSettings(settings: ImageGenerationSettings): void {
        this.imageSettings = { ...settings };
    }

    async run(file?: WorkflowFile): Promise<VideoWorkflowResult> {
        return this.runInternal(file);
    }

    async preparePrompt(file?: WorkflowFile, voiceover = false): Promise<VideoPromptPreparationResult> {
        if (this.running) {
            return { success: false, error: '短视频生成任务正在运行' };
        }
        this.running = true;

        const promptBuilder = this.promptBuilder.snapshot?.() ?? this.promptBuilder;
        try {
            const { target, source } = await this.resolveSource(file);
            this.status.setProcessing(voiceover ? '正在生成口播视频提示词' : '正在生成视频提示词');
            const prompt = await promptBuilder.build(source, { voiceover });
            this.status.setCompleted();
            return { success: true, file: target, prompt, voiceover };
        } catch (error) {
            const message = error instanceof Error ? error.message : '视频提示词生成失败';
            this.status.setError(message);
            return { success: false, error: message };
        } finally {
            this.running = false;
        }
    }

    async writePrompt(prompt: string = '', file?: WorkflowFile, voiceover = false): Promise<VideoWorkflowResult> {
        if (this.running) {
            return { success: false, error: '短视频生成任务正在运行' };
        }
        this.running = true;

        try {
            const value = prompt.trim();
            if (!value) throw new Error('视频提示词不能为空');
            const { target, markdown } = await this.resolveSource(file);
            const modeTag = voiceover
                ? PROMPT_VOICEOVER_TAG
                : PROMPT_PICTURE_ONLY_TAG;
            const nextContent = `${markdown.trimEnd()}\n\n## ${VIDEO_PROMPT_HEADING}\n\n${modeTag}\n\n${value}\n`;
            await this.app.vault.modify(target, nextContent);
            this.status.setCompleted();
            return { success: true };
        } catch (error) {
            const message = error instanceof Error ? error.message : '视频提示词写入失败';
            this.status.setError(message);
            return { success: false, error: message };
        } finally {
            this.running = false;
        }
    }

    async generateImage(file?: WorkflowFile): Promise<VideoWorkflowResult> {
        if (this.running) {
            return { success: false, error: '短视频生成任务正在运行' };
        }
        this.running = true;

        try {
            const imageSettings = validateImageSettings(this.imageSettings);
            const { target, markdown, source } = await this.resolveSource(file);
            const prompt = extractPromptBlock(markdown) || source;
            if (!prompt.trim()) throw new Error('视频图片提示词不能为空');

            this.status.setProgress('正在生成短视频参考图', 0, 1);
            const image = await this.imageProviderFactory(imageSettings).generate({
                prompt,
                size: imageSettings.size
            });
            const output = await resolveAssetPath(
                target,
                path => this.app.vault.adapter.exists(path),
                'video-reference',
                image.extension
            );
            if (!await this.app.vault.adapter.exists(output.assetDirPath)) {
                await this.app.vault.createFolder?.(output.assetDirPath);
            }
            await this.app.vault.adapter.writeBinary(
                output.assetPath,
                exactArrayBuffer(image.bytes)
            );

            const embedPath = relativeEmbedPath(target.path, output.assetPath);
            const nextContent = `${markdown.trimEnd()}\n\n## ${VIDEO_IMAGE_HEADING}\n\n![[${embedPath}]]\n`;
            await this.app.vault.modify(target, nextContent);

            this.status.setProgress('正在生成短视频参考图', 1, 1);
            this.status.setCompleted();
            return { success: true, outputPath: output.assetPath };
        } catch (error) {
            const message = error instanceof Error ? error.message : '短视频参考图生成失败';
            this.status.setError(message);
            return { success: false, error: message };
        } finally {
            this.running = false;
        }
    }

    /** 读取当前笔记并解析出可选片段，不发起生成请求，供选择弹窗使用。 */
    async resolveClips(file?: WorkflowFile): Promise<{
        success: boolean;
        clips?: VideoClip[];
        file?: WorkflowFile;
        prompt?: string;
        voiceover?: boolean;
        avatarCandidates?: AvatarCandidate[];
        voiceCandidates?: AvatarCandidate[];
        error?: string;
    }> {
        const target = file || this.app.workspace.getActiveFile();
        if (!target || target.extension !== 'md') {
            return { success: false, error: '请先打开一篇 Markdown 笔记' };
        }
        const markdown = await this.app.vault.read(target);
        const selected = this.getSelection(target);
        const source = (selected || markdown).trim();
        const parsed = parsePromptBlock(markdown);
        const prompt = parsed?.prompt || source;
        if (!prompt.trim()) return { success: false, error: '短视频文案或脚本为空' };

        const clips = splitVideoClips(prompt);
        if (clips.length === 0) return { success: false, error: '未能解析出可生成的片段' };

        const allCandidates = extractAvatarCandidates(markdown, target.path);
        const avatarCandidates = allCandidates.filter(candidate => candidate.kind === 'image');
        const voiceCandidates = allCandidates.filter(candidate => candidate.kind === 'audio');
        return {
            success: true,
            clips,
            file: target,
            prompt,
            voiceover: parsed?.voiceover ?? false,
            avatarCandidates,
            voiceCandidates
        };
    }

    /** 上传本地形象照片或声音样本，写入当前笔记素材目录并返回候选。 */
    async importAsset(
        file: { name: string; data: ArrayBuffer },
        kind: 'image' | 'audio'
    ): Promise<AvatarCandidate> {
        const target = this.app.workspace.getActiveFile();
        if (!target || target.extension !== 'md') {
            throw new Error('请先打开一篇 Markdown 笔记');
        }
        const ext = extensionOf(file.name) || (kind === 'image' ? 'png' : 'mp3');
        const prefix = kind === 'image' ? 'avatar' : 'voice';
        const output = await resolveAssetPath(
            target,
            path => this.app.vault.adapter.exists(path),
            prefix,
            ext
        );
        if (!await this.app.vault.adapter.exists(output.assetDirPath)) {
            await this.app.vault.createFolder?.(output.assetDirPath);
        }
        await this.app.vault.adapter.writeBinary(output.assetPath, file.data);
        return { kind, path: output.assetPath, name: file.name, index: 0 };
    }

    /** 按选中片段逐张生成参考图，部分失败不中断其余片段。 */
    async generateImagesForClips(file: WorkflowFile, clips: VideoClip[]): Promise<VideoBatchResult> {
        if (this.running) {
            return { success: false, error: '短视频生成任务正在运行' };
        }
        this.running = true;
        const outputs: string[] = [];
        const errors: string[] = [];
        try {
            const imageSettings = validateImageSettings(this.imageSettings);
            const { target, markdown } = await this.resolveSource(file);
            if (clips.length === 0) throw new Error('未选择生成片段');

            let content = markdown.trimEnd();
            this.status.setProgress('正在生成短视频参考图', 0, clips.length);
            for (let index = 0; index < clips.length; index++) {
                const clip = clips[index];
                try {
                    const image = await this.imageProviderFactory(imageSettings).generate({
                        prompt: clip.prompt,
                        size: imageSettings.size
                    });
                    const output = await resolveAssetPath(
                        target,
                        path => this.app.vault.adapter.exists(path),
                        'video-reference',
                        image.extension
                    );
                    if (!await this.app.vault.adapter.exists(output.assetDirPath)) {
                        await this.app.vault.createFolder?.(output.assetDirPath);
                    }
                    await this.app.vault.adapter.writeBinary(
                        output.assetPath,
                        exactArrayBuffer(image.bytes)
                    );
                    const embedPath = relativeEmbedPath(target.path, output.assetPath);
                    content = this.appendMediaEntry(content, VIDEO_IMAGE_HEADING, this.mediaEntry(clip, embedPath));
                    await this.app.vault.modify(target, content);
                    outputs.push(output.assetPath);
                } catch (error) {
                    errors.push(this.clipError(clip, error));
                }
                this.status.setProgress('正在生成短视频参考图', index + 1, clips.length);
            }
            this.status.setCompleted();
            return {
                success: outputs.length > 0,
                outputPath: outputs[0],
                successCount: outputs.length,
                failureCount: errors.length,
                outputs,
                errors
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : '短视频参考图生成失败';
            this.status.setError(message);
            return { success: false, error: message, successCount: 0, failureCount: clips.length, errors };
        } finally {
            this.running = false;
        }
    }

    /** 按选中片段逐段生成视频，部分失败不中断其余片段。 */
    async runForClips(
        file: WorkflowFile,
        clips: VideoClip[],
        binding?: ClipCharacterBinding
    ): Promise<VideoBatchResult> {
        if (this.running) {
            return { success: false, error: '短视频生成任务正在运行' };
        }
        this.running = true;
        const settings = this.settings;
        const outputs: string[] = [];
        const errors: string[] = [];
        try {
            const { target, markdown } = await this.resolveSource(file, settings);
            if (clips.length === 0) throw new Error('未选择生成片段');

            let content = markdown.trimEnd();
            this.status.setProgress('正在生成短视频', 0, clips.length);
            for (let index = 0; index < clips.length; index++) {
                const clip = clips[index];
                try {
                    const duration = estimateClipDuration(clip.script, {
                        charsPerSecond: settings.charsPerSecond,
                        minDuration: settings.duration,
                        maxDuration: settings.maxClipDuration
                    });
                    const video = await this.providerFactory(settings).generate({
                        prompt: clip.prompt,
                        size: settings.size,
                        duration,
                        script: clip.script,
                        avatar: binding?.avatar,
                        voice: binding?.voice
                    });
                    const output = await resolveAssetPath(
                        target,
                        path => this.app.vault.adapter.exists(path),
                        'video',
                        video.extension
                    );
                    if (!await this.app.vault.adapter.exists(output.assetDirPath)) {
                        await this.app.vault.createFolder?.(output.assetDirPath);
                    }
                    await this.app.vault.adapter.writeBinary(
                        output.assetPath,
                        exactArrayBuffer(video.bytes)
                    );
                    const embedPath = relativeEmbedPath(target.path, output.assetPath);
                    content = this.appendMediaEntry(content, VIDEO_OUTPUT_HEADING, this.mediaEntry(clip, embedPath));
                    await this.app.vault.modify(target, content);
                    outputs.push(output.assetPath);
                } catch (error) {
                    errors.push(this.clipError(clip, error));
                }
                this.status.setProgress('正在生成短视频', index + 1, clips.length);
            }
            this.status.setCompleted();
            return {
                success: outputs.length > 0,
                outputPath: outputs[0],
                successCount: outputs.length,
                failureCount: errors.length,
                outputs,
                errors
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : '短视频生成失败';
            this.status.setError(message);
            return { success: false, error: message, successCount: 0, failureCount: clips.length, errors };
        } finally {
            this.running = false;
        }
    }

    /** 读取当前笔记中已生成的视频片段（不含已合成的长视频），供合成弹窗选择。 */
    async resolveMergeCandidates(file?: WorkflowFile): Promise<{
        success: boolean;
        assets?: VideoAssetRef[];
        file?: WorkflowFile;
        error?: string;
    }> {
        const target = file || this.app.workspace.getActiveFile();
        if (!target || target.extension !== 'md') {
            return { success: false, error: '请先打开一篇 Markdown 笔记' };
        }
        const markdown = await this.app.vault.read(target);
        const assets = extractVideoAssets(markdown, target.path, VIDEO_MERGED_HEADING);
        if (assets.length === 0) {
            return { success: false, error: '笔记中还没有可合成的视频片段，请先生成片段' };
        }
        return { success: true, assets, file: target };
    }

    /** 把选中的多个片段按顺序合成为一个长视频，并嵌入当前笔记。 */
    async mergeClips(file: WorkflowFile, assets: VideoAssetRef[]): Promise<VideoWorkflowResult> {
        if (this.running) {
            return { success: false, error: '短视频合成任务正在运行' };
        }
        this.running = true;
        try {
            if (assets.length < 2) throw new Error('至少需要选择 2 个视频片段才能合成');

            const markdown = await this.app.vault.read(file);
            const basePath = (this.app.vault.adapter.getBasePath?.() || '').replace(/\\/g, '/');
            const resolveAbs = (vaultPath: string) =>
                basePath ? `${basePath}/${vaultPath}` : vaultPath;

            const output = await resolveAssetPath(
                file,
                path => this.app.vault.adapter.exists(path),
                'video-merged',
                'mp4'
            );
            if (!await this.app.vault.adapter.exists(output.assetDirPath)) {
                await this.app.vault.createFolder?.(output.assetDirPath);
            }

            this.status.setProgress('正在合成短视频', 0, 1);
            await this.merger.merge(
                assets.map(asset => resolveAbs(asset.path)),
                resolveAbs(output.assetPath)
            );

            const embedPath = relativeEmbedPath(file.path, output.assetPath);
            const nextContent = this.appendMediaEntry(
                markdown.trimEnd(),
                VIDEO_MERGED_HEADING,
                `![[${embedPath}]]`
            );
            await this.app.vault.modify(file, nextContent);

            this.status.setProgress('正在合成短视频', 1, 1);
            this.status.setCompleted();
            return { success: true, outputPath: output.assetPath };
        } catch (error) {
            const message = error instanceof Error ? error.message : '短视频合成失败';
            this.status.setError(message);
            return { success: false, error: message };
        } finally {
            this.running = false;
        }
    }

    private mediaEntry(clip: VideoClip, embedPath: string): string {
        const label = clip.title ? `**片段 ${clip.index + 1}：${clip.title}**\n` : '';
        const scriptLine = clip.script ? `> 口播：${clip.script}\n` : '';
        return `${label}${scriptLine}![[${embedPath}]]`;
    }

    private clipError(clip: VideoClip, error: unknown): string {
        const message = error instanceof Error ? error.message : '生成失败';
        return `片段 ${clip.index + 1}（${clip.title}）：${message}`;
    }

    private appendMediaEntry(markdown: string, heading: string, entry: string): string {
        const normalized = markdown.trimEnd();
        const headingRe = new RegExp('^##\\s+' + escapeRegExp(heading) + '\\s*$', 'm');
        if (headingRe.test(normalized)) return normalized + '\n' + entry;
        return `${normalized}\n\n## ${heading}\n\n${entry}`;
    }

    async runWithPrompt(prompt: string, file?: WorkflowFile): Promise<VideoWorkflowResult> {
        return this.runInternal(file, prompt);
    }

    private async runInternal(file?: WorkflowFile, confirmedPrompt?: string): Promise<VideoWorkflowResult> {
        if (this.running) {
            return { success: false, error: '短视频生成任务正在运行' };
        }
        this.running = true;

        const settings = this.settings;
        const promptBuilder = this.promptBuilder.snapshot?.() ?? this.promptBuilder;
        try {
            const { target, markdown, source } = await this.resolveSource(file, settings);
            let prompt = confirmedPrompt?.trim() || extractPromptBlock(markdown);
            if (!prompt) {
                this.status.setProcessing('正在生成视频提示词');
                prompt = await promptBuilder.build(source);
            }
            if (!prompt) throw new Error('视频提示词不能为空');

            this.status.setProgress('正在生成短视频', 0, 1);
            const video = await this.providerFactory(settings).generate({
                prompt,
                size: settings.size,
                duration: settings.duration
            });
            const output = await resolveAssetPath(
                target,
                path => this.app.vault.adapter.exists(path),
                'video',
                video.extension
            );
            if (!await this.app.vault.adapter.exists(output.assetDirPath)) {
                await this.app.vault.createFolder?.(output.assetDirPath);
            }
            await this.app.vault.adapter.writeBinary(
                output.assetPath,
                exactArrayBuffer(video.bytes)
            );

            const embedPath = relativeEmbedPath(target.path, output.assetPath);
            const nextContent = `${markdown.trimEnd()}\n\n## ${VIDEO_OUTPUT_HEADING}\n\n![[${embedPath}]]\n`;
            await this.app.vault.modify(target, nextContent);

            this.status.setProgress('正在生成短视频', 1, 1);
            this.status.setCompleted();
            return { success: true, outputPath: output.assetPath };
        } catch (error) {
            const message = error instanceof Error ? error.message : '短视频生成失败';
            this.status.setError(message);
            return { success: false, error: message };
        } finally {
            this.running = false;
        }
    }

    private async resolveSource(file?: WorkflowFile, settings?: VideoGenerationSettings): Promise<{
        target: WorkflowFile;
        markdown: string;
        source: string;
    }> {
        const target = file || this.app.workspace.getActiveFile();
        if (!target || target.extension !== 'md') {
            throw new Error('请先打开一篇 Markdown 笔记');
        }

        if (settings) validateSettings(settings);
        const markdown = await this.app.vault.read(target);
        const selected = this.getSelection(target);
        const source = (selected || markdown).trim();
        if (!source) throw new Error('短视频文案或脚本为空');
        return { target, markdown, source };
    }

    private getSelection(file: WorkflowFile): string | undefined {
        const view = this.app.workspace.getActiveViewOfType(this.markdownViewType) as {
            file?: WorkflowFile; editor?: { getSelection(): string };
        } | null;
        if (view?.file?.path !== file.path) return undefined;
        const selection = view.editor?.getSelection();
        return selection?.trim() || undefined;
    }
}
