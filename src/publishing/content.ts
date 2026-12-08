import {
    PlatformContentOverride,
    PublishContent,
    PublishingPlatform
} from './types';

const IMAGE_EXTENSIONS = new Set(['avif', 'bmp', 'gif', 'jpeg', 'jpg', 'png', 'svg', 'webp']);
const VIDEO_EXTENSIONS = new Set(['avi', 'm4v', 'mkv', 'mov', 'mp4', 'webm']);
const AUDIO_EXTENSIONS = new Set(['aac', 'flac', 'm4a', 'mp3', 'ogg', 'wav', 'wma']);

export interface MediaReference {
    kind: 'image' | 'video' | 'audio';
    path: string;
    source: 'vault' | 'remote';
}

export function stripFrontmatter(markdown: string): string {
    return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
}

export function extractTitle(
    markdown: string,
    basename: string,
    frontmatterTitle?: string
): string {
    return extractTitleOptions(markdown, basename, frontmatterTitle)[0] || basename;
}

export function extractTitleOptions(
    markdown: string,
    basename: string,
    frontmatterTitle?: string
): string[] {
    const options: string[] = [];
    const configuredTitle = frontmatterTitle?.trim();
    if (configuredTitle) options.push(configuredTitle);

    const body = stripFrontmatter(markdown);
    const planningText = textBeforeBodyMarker(body);

    const titleSection = planningText.split(/\r?\n/);
    let inTitleArea = false;
    for (const line of titleSection) {
        const trimmed = line.trim();
        if (!trimmed) {
            if (inTitleArea) continue;
            continue;
        }
        if (isTitleOptionsMarker(trimmed)) {
            inTitleArea = true;
            continue;
        }

        const labeled = trimmed.match(/^(?:#{1,6}\s*)?(?:标题|题目|选题|标题\s*\d+|标题[一二三四五六七八九十]+)\s*[:：]\s*(.+)$/);
        if (labeled) {
            options.push(cleanTitleCandidate(labeled[1]));
            inTitleArea = true;
            continue;
        }

        const listed = trimmed.match(/^(?:[-*+]\s+|\d+[.、]\s*|[一二三四五六七八九十]+[、.]\s*)(.+)$/);
        if (listed && inTitleArea) {
            options.push(cleanTitleCandidate(listed[1]));
        }
    }

    const heading = body.match(/^#\s+(.+?)\s*$/m)?.[1]?.trim();
    if (heading) options.push(cleanTitleCandidate(heading));

    if (options.length === 0) options.push(basename);
    return dedupe(options.map(cleanTitleCandidate).filter(Boolean));
}

export function preparePublishBody(markdown: string): string {
    const body = stripFrontmatter(markdown).trim();
    const lines = body.split(/\r?\n/);
    const markerIndex = lines.findIndex(line => isBodyMarker(line.trim()));
    const contentLines = markerIndex === -1 ? lines : lines.slice(markerIndex + 1);
    let cleaned = stripImageFailureBlocks(contentLines)
        .filter(line => !isStructuralMarker(line.trim()))
        .filter(line => !isMediaAnnotationLine(line.trim()));
    cleaned = stripInternalSections(cleaned);
    return cleaned.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 平台正文形态：图文平台保留正文配图；视频平台正文只留口播/脚本文案。 */
export type PlatformBodyKind = 'article' | 'video';

const PLATFORM_BODY_KIND: Record<PublishingPlatform, PlatformBodyKind> = {
    wechat: 'article',
    xiaohongshu: 'article',
    wechatChannels: 'video',
    douyin: 'video',
    x: 'article',
    youtube: 'video'
};

/**
 * 按发布平台自适应清洗正文：剔除内部工作流小节与当前形态不需要的裸媒体嵌入。
 * 在提交到具体平台前调用；弹窗统一预览仍使用 preparePublishBody。
 */
export function preparePlatformBody(markdown: string, platform: PublishingPlatform): string {
    const body = stripFrontmatter(markdown).trim();
    const lines = body.split(/\r?\n/);
    const markerIndex = lines.findIndex(line => isBodyMarker(line.trim()));
    const contentLines = markerIndex === -1 ? lines : lines.slice(markerIndex + 1);
    const kind = PLATFORM_BODY_KIND[platform];

    let cleaned = stripImageFailureBlocks(contentLines)
        .filter(line => !isStructuralMarker(line.trim()))
        .filter(line => !isMediaAnnotationLine(line.trim()));
    cleaned = stripInternalSections(cleaned);
    cleaned = cleaned.filter(line => !isPlatformEmbedLine(line, kind));
    return cleaned.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function findMediaReferences(markdown: string): MediaReference[] {
    const references: Array<MediaReference & { index: number }> = [];
    const wikiPattern = /!\[\[([^|\]]+)(?:\|[^\]]*)?\]\]/g;
    const markdownPattern = /!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g;

    for (const match of markdown.matchAll(wikiPattern)) {
        addReference(references, match[1], match.index ?? 0);
    }

    for (const match of markdown.matchAll(markdownPattern)) {
        addReference(references, match[1] || match[2], match.index ?? 0);
    }

    return references
        .sort((left, right) => left.index - right.index)
        .map(({ index: _index, ...reference }) => reference);
}

export function applyPlatformOverride(
    content: PublishContent,
    override?: PlatformContentOverride
): PublishContent {
    const resolved: PublishContent = {
        ...content,
        images: [...content.images],
        tags: [...content.tags]
    };

    if (!override) return resolved;
    if (override.title !== undefined) resolved.title = override.title;
    if (override.bodyMarkdown !== undefined) resolved.bodyMarkdown = override.bodyMarkdown;
    if (override.summary !== undefined) resolved.summary = override.summary;
    if (override.cover !== undefined) resolved.cover = override.cover ?? undefined;
    if (override.images !== undefined) resolved.images = [...override.images];
    if (override.video !== undefined) resolved.video = override.video ?? undefined;
    if (override.tags !== undefined) resolved.tags = [...override.tags];
    return resolved;
}

export async function createIdempotencyKey(
    taskId: string,
    platform: PublishingPlatform,
    content: PublishContent
): Promise<string> {
    const serializable = {
        sourcePath: content.sourcePath,
        title: content.title,
        bodyMarkdown: content.bodyMarkdown,
        summary: content.summary,
        cover: mediaIdentity(content.cover),
        images: content.images.map(mediaIdentity),
        video: mediaIdentity(content.video),
        tags: content.tags
    };
    const input = `${taskId}\n${platform}\n${JSON.stringify(serializable)}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    const hash = Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
    return `${taskId}-${platform}-${hash}`;
}

function addReference(
    references: Array<MediaReference & { index: number }>,
    rawPath: string,
    index: number
): void {
    const trimmedPath = rawPath.trim();
    let path = trimmedPath;
    try {
        path = decodeURIComponent(trimmedPath);
    } catch {
        path = trimmedPath;
    }
    const extension = getExtension(path);
    const kind = IMAGE_EXTENSIONS.has(extension)
        ? 'image'
        : VIDEO_EXTENSIONS.has(extension)
            ? 'video'
            : AUDIO_EXTENSIONS.has(extension)
                ? 'audio'
                : null;
    if (!kind) return;

    references.push({
        kind,
        path,
        source: /^https?:\/\//i.test(path) ? 'remote' : 'vault',
        index
    });
}

function getExtension(path: string): string {
    const cleanPath = path.split(/[?#]/, 1)[0];
    const match = cleanPath.match(/\.([a-z0-9]+)$/i);
    return match?.[1]?.toLowerCase() || '';
}

function textBeforeBodyMarker(markdown: string): string {
    const lines = markdown.split(/\r?\n/);
    const markerIndex = lines.findIndex(line => isBodyMarker(line.trim()));
    return (markerIndex === -1 ? lines : lines.slice(0, markerIndex)).join('\n');
}

function isBodyMarker(value: string): boolean {
    return /^(?:#{1,6}\s*)?(?:【\s*(?:正文|开头)\s*】|(?:正文|开头)|-{2,}\s*正文\s*-{2,}|━+\s*正文\s*━+)\s*$/.test(value);
}

function isTitleOptionsMarker(value: string): boolean {
    const normalized = value
        .replace(/^#{1,6}\s*/, '')
        .replace(/^[\s\-—–━─]+/, '')
        .replace(/[\s\-—–━─]+$/, '')
        .trim();
    return /^(?:标题|题目|选题|标题选项|候选标题|标题候选|标题方案)\s*[:：]?$/.test(normalized);
}

function isStructuralMarker(value: string): boolean {
    return /^【\s*(?:开头|结尾|正文)\s*】$/.test(value);
}

const EMOJI_PREFIX = String.raw`(?:\p{Extended_Pictographic}\uFE0F?\s*)?`;
const EMPHASIS = String.raw`(?:[*_]{1,3}\s*)?`;

/** 配图任务标注行：配图编号/位置、图片描述、AI 绘图提示词、放置位置等，不属于可发布正文。 */
const MEDIA_ANNOTATION_PATTERNS: RegExp[] = [
    /^\s*(?:[*_]{1,3}\s*)?【\s*配图[^】]*】\s*(?:[*_]{1,3})?\s*$/u,
    new RegExp(String.raw`^\s*${EMOJI_PREFIX}${EMPHASIS}图片描述\s*${EMPHASIS}[:：]`, 'u'),
    new RegExp(
        String.raw`^\s*${EMOJI_PREFIX}${EMPHASIS}(?:AI(?:绘图|生图)?提示词|绘图提示词|生图提示词)\s*${EMPHASIS}[:：]`,
        'u'
    ),
    new RegExp(
        String.raw`^\s*${EMOJI_PREFIX}${EMPHASIS}(?:放置位置|配图位置|位置)\s*${EMPHASIS}[:：]`,
        'u'
    )
];

function isMediaAnnotationLine(value: string): boolean {
    return MEDIA_ANNOTATION_PATTERNS.some(pattern => pattern.test(value));
}

/** 配图失败提示引用块：首行为警告/失败说明，后续均为 `>` 引用行，整段从发布正文中剔除。 */
function isImageFailureQuoteStart(value: string): boolean {
    return /^>\s*(?:\[!warning\]\s*)?(?:配图生成失败|图片未生成成功|本位置的图片未生成成功)/.test(value);
}

function stripImageFailureBlocks(lines: string[]): string[] {
    const result: string[] = [];
    let skippingFailure = false;
    for (const line of lines) {
        const trimmed = line.trim();
        if (skippingFailure) {
            if (trimmed.startsWith('>')) continue;
            skippingFailure = false;
        }
        if (isImageFailureQuoteStart(trimmed)) {
            skippingFailure = true;
            continue;
        }
        result.push(line);
    }
    return result;
}

/** 插件内部工作流产物小节：提示词、参考图、生成片段、合成视频、兜底配图段，整段不属于发布正文。 */
const INTERNAL_SECTION_PATTERN =
    /^#{1,6}\s*(?:AI\s*短视频提示词|AI\s*短视频参考图|AI\s*生成短视频|AI\s*合成长视频|配图)\s*$/;

/** 剔除匹配内部产物标题的整个小节（到下一个同级或更高级标题为止）。 */
function stripInternalSections(lines: string[]): string[] {
    const result: string[] = [];
    let skipLevel = 0;
    for (const line of lines) {
        const heading = line.trim().match(/^(#{1,6})\s+/);
        if (heading) {
            const level = heading[1].length;
            if (skipLevel > 0 && level <= skipLevel) skipLevel = 0;
            if (skipLevel === 0 && INTERNAL_SECTION_PATTERN.test(line.trim())) {
                skipLevel = level;
                continue;
            }
        }
        if (skipLevel > 0) continue;
        result.push(line);
    }
    return result;
}

const VIDEO_EMBED_PATTERN =
    /!\[\[[^\]]*\.(?:mp4|mov|webm|m4v|mkv|avi)[^\]]*\]\]|!\[[^\]]*\]\([^)]*\.(?:mp4|mov|webm|m4v|mkv|avi)/i;
const IMAGE_EMBED_PATTERN =
    /!\[\[[^\]]*\.(?:avif|bmp|gif|jpeg|jpg|png|svg|webp)[^\]]*\]\]|!\[[^\]]*\]\([^)]*\.(?:avif|bmp|gif|jpeg|jpg|png|svg|webp)/i;

/** 按平台形态剔除正文里不匹配的裸媒体嵌入行；图片由结构化配图字段单独上传。 */
function isPlatformEmbedLine(line: string, kind: PlatformBodyKind): boolean {
    if (kind === 'article') return VIDEO_EMBED_PATTERN.test(line);
    return IMAGE_EMBED_PATTERN.test(line) || VIDEO_EMBED_PATTERN.test(line);
}

function cleanTitleCandidate(value: string): string {
    return value
        .replace(/^["'“”‘’《「『【\s]+/, '')
        .replace(/["'“”‘’》」』】\s]+$/, '')
        .replace(/^标题\s*[:：]\s*/, '')
        .trim();
}

function dedupe(values: string[]): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const value of values) {
        if (seen.has(value)) continue;
        seen.add(value);
        result.push(value);
    }
    return result;
}

function mediaIdentity(media: PublishContent['cover']): object | undefined {
    if (!media) return undefined;
    return {
        kind: media.kind,
        source: media.source,
        path: media.path,
        name: media.name,
        mimeType: media.mimeType,
        remoteUrl: media.remoteUrl
    };
}
