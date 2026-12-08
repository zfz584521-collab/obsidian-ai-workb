import { createAvatarProvider } from './avatar-provider';
import type {
    AvatarGenerationSettings,
    AvatarProvider,
    AvatarSource,
    VoiceSource
} from './types';

interface WorkflowFile {
    path: string;
    extension: string;
    basename: string;
}

interface WorkflowApp {
    workspace: {
        getActiveFile(): WorkflowFile | null;
    };
    vault: {
        read(file: WorkflowFile): Promise<string>;
        modify(file: WorkflowFile, content: string): Promise<void>;
        createFolder?(path: string): Promise<unknown>;
        adapter: {
            exists(path: string): Promise<boolean>;
            writeBinary(path: string, data: ArrayBuffer): Promise<void>;
            readBinary?(path: string): Promise<ArrayBuffer>;
        };
    };
}

interface WorkflowStatus {
    setProcessing(action: string): void;
    setProgress(action: string, completed: number, total: number): void;
    setCompleted(tokens?: number): void;
    setError(error: string): void;
}

export interface AvatarCandidate {
    kind: 'image' | 'audio';
    path: string;
    name: string;
    index: number;
}

export interface AvatarWorkflowResult {
    success: boolean;
    outputPath?: string;
    audioPath?: string;
    error?: string;
}

const AVATAR_OUTPUT_HEADING = 'AI 数字人口播';

const IMAGE_EXTENSIONS = new Set(['avif', 'bmp', 'gif', 'jpeg', 'jpg', 'png', 'svg', 'webp']);
const AUDIO_EXTENSIONS = new Set(['aac', 'flac', 'm4a', 'mp3', 'ogg', 'wav', 'wma']);

type ProviderFactory = (settings: AvatarGenerationSettings) => AvatarProvider;

function normalizePath(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '');
}

function splitPath(path: string): { parent: string; basename: string } {
    const normalized = normalizePath(path);
    const slash = normalized.lastIndexOf('/');
    const parent = slash >= 0 ? normalized.slice(0, slash) : '';
    const filename = slash >= 0 ? normalized.slice(slash + 1) : normalized;
    return { parent, basename: filename.replace(/\.md$/i, '') };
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

/** 从笔记嵌入中识别可作为形象照片的图片与作为声音样本的音频。 */
export function extractAvatarCandidates(markdown: string, notePath: string): AvatarCandidate[] {
    const candidates: AvatarCandidate[] = [];
    const pattern = /!\[\[([^|\]]+)(?:\|[^\]]*)?\]\]/g;
    let order = 0;
    for (const match of markdown.matchAll(pattern)) {
        const embed = (match[1] || '').trim();
        const ext = extensionOf(embed);
        const kind = IMAGE_EXTENSIONS.has(ext) ? 'image' : AUDIO_EXTENSIONS.has(ext) ? 'audio' : undefined;
        if (!kind) continue;
        const { parent } = splitPath(notePath);
        const resolved = embed.includes('/') ? embed : joinPath(parent, embed);
        candidates.push({
            kind,
            path: resolved,
            name: embed.split('/').pop() || resolved,
            index: order++
        });
    }
    return candidates;
}

async function resolveAssetPath(
    file: WorkflowFile,
    exists: (path: string) => Promise<boolean>,
    prefix: string,
    extension: string
): Promise<{ assetDirPath: string; assetPath: string }> {
    const { parent, basename } = splitPath(file.path);
    const assetDirPath = joinPath(parent, `${basename}-assets`);
    for (let counter = 1; counter <= 100; counter += 1) {
        const assetPath = joinPath(assetDirPath, `${prefix}-${String(counter).padStart(2, '0')}.${extension}`);
        if (!await exists(assetPath)) return { assetDirPath, assetPath };
    }
    throw new Error('无法创建文件：文件名冲突过多');
}

export class AvatarWorkflow {
    private running = false;

    constructor(
        private app: WorkflowApp,
        private status: WorkflowStatus,
        private settings: AvatarGenerationSettings,
        private providerFactory: ProviderFactory = settings => createAvatarProvider(settings)
    ) {}

    updateSettings(settings: AvatarGenerationSettings): void {
        this.settings = { ...settings };
    }

    /** 解析当前笔记中可用的形象照片与声音样本候选。 */
    async resolveCandidates(file?: WorkflowFile): Promise<{
        success: boolean;
        file?: WorkflowFile;
        candidates?: AvatarCandidate[];
        markdown?: string;
        error?: string;
    }> {
        const target = file || this.app.workspace.getActiveFile();
        if (!target || target.extension !== 'md') {
            return { success: false, error: '请先打开一篇 Markdown 笔记' };
        }
        const markdown = await this.app.vault.read(target);
        const candidates = extractAvatarCandidates(markdown, target.path);
        if (candidates.length === 0) {
            return { success: false, error: '笔记素材目录中还没有形象照片或声音样本，请先准备素材' };
        }
        return { success: true, file: target, candidates, markdown };
    }

    /** 用本人形象照片与克隆声音生成口播视频片段，并回写当前笔记。 */
    async generate(
        file: WorkflowFile,
        avatar: AvatarSource,
        voice: VoiceSource,
        script: string
    ): Promise<AvatarWorkflowResult> {
        if (this.running) return { success: false, error: '数字人口播任务正在运行' };
        this.running = true;
        try {
            if (!script.trim()) throw new Error('口播文案不能为空');

            this.status.setProgress('正在生成数字人口播', 0, 1);
            const provider = this.providerFactory(this.settings);
            const video = await provider.generate({
                script: script.trim(),
                avatar,
                voice,
                aspectRatio: this.settings.aspectRatio,
                duration: this.settings.duration
            });

            const videoOutput = await resolveAssetPath(
                file,
                path => this.app.vault.adapter.exists(path),
                'avatar',
                video.extension
            );
            if (!await this.app.vault.adapter.exists(videoOutput.assetDirPath)) {
                await this.app.vault.createFolder?.(videoOutput.assetDirPath);
            }
            await this.app.vault.adapter.writeBinary(videoOutput.assetPath, exactArrayBuffer(video.bytes));

            let audioPath: string | undefined;
            let audioEmbed = '';
            if (video.audio) {
                const audioOutput = await resolveAssetPath(
                    file,
                    path => this.app.vault.adapter.exists(path),
                    'voice',
                    video.audio.extension
                );
                await this.app.vault.adapter.writeBinary(audioOutput.assetPath, exactArrayBuffer(video.audio.bytes));
                audioPath = audioOutput.assetPath;
                audioEmbed = `\n![[${relativeEmbedPath(file.path, audioOutput.assetPath)}]]`;
            }

            const markdown = await this.app.vault.read(file);
            const videoEmbed = `![[${relativeEmbedPath(file.path, videoOutput.assetPath)}]]`;
            const entry = `${videoEmbed}${audioEmbed}`;
            const nextContent = appendEntry(markdown.trimEnd(), AVATAR_OUTPUT_HEADING, entry);
            await this.app.vault.modify(file, nextContent);

            this.status.setProgress('正在生成数字人口播', 1, 1);
            this.status.setCompleted();
            return { success: true, outputPath: videoOutput.assetPath, audioPath };
        } catch (error) {
            const message = error instanceof Error ? error.message : '数字人口播生成失败';
            this.status.setError(message);
            return { success: false, error: message };
        } finally {
            this.running = false;
        }
    }
}

function appendEntry(markdown: string, heading: string, entry: string): string {
    const headingRe = new RegExp('^##\\s+' + escapeRegExp(heading) + '\\s*$', 'm');
    if (headingRe.test(markdown)) return `${markdown}\n${entry}`;
    return `${markdown}\n\n## ${heading}\n\n${entry}`;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
