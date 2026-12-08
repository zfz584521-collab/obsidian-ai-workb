/**
 * 把一段短视频提示词 / 分镜脚本拆成多个可独立生成的片段。
 * 纯文本解析，不依赖 Obsidian 运行时，便于单元测试。
 */

export interface VideoClip {
    /** 在全量片段中的序号（0 起），落盘文件名按此序号编排 */
    index: number;
    /** 片段标题（分镜标记或首行摘要），用于选择弹窗展示 */
    title: string;
    /** 送入生图 / 生视频模型的画面提示词正文 */
    prompt: string;
    /** 对应本段画面的口播文案；仅口播视频存在，与文章全文对应 */
    script?: string;
}

/** 镜头 / 场景 / 片段等分镜标记（不含括号标签） */
const HEADING_MARK = /镜头\s*\d+|场景\s*\d+|片段\s*\d+|第\s*\d+\s*(?:幕|镜|段|节)|shot\s*\d+|prompt\s*\d+/i;

/** 有序列表项起始：1. / 1、 / 1) / ① */
const ORDERED_ITEM = /^\s*(?:\d+\s*[.、)]\s*|[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮]\s*)/;

/** 画面类标签（送入生成模型）；文案 / 台词类标签不送入 */
const VISUAL_LABEL = /^(?:画面|画面描述|场景|镜头|片段|AI\s*画面提示词|AI\s*提示词|提示词|画面提示词|参考画面|视觉)/;
const SCRIPT_LABEL = /^(?:文案|口播|台词|字幕|旁白|配音)/;

/** 判断一行是否为分镜标题行：画面类括号标签或镜头/场景标记；文案标签不作为切块边界。 */
function isHeadingLine(line: string): boolean {
    const bracket = /^\s*(?:#{1,4}\s*)?【([^】]*)】/.exec(line);
    if (bracket) return VISUAL_LABEL.test(bracket[1].trim());
    return HEADING_MARK.test(line);
}

function cleanTitle(line: string): string {
    return line
        .replace(/^#{1,4}\s*/, '')
        .replace(/^[\s*\-—]+/, '')
        .replace(/【([^】]*)】/g, '$1')
        .trim();
}

function summarize(text: string, max = 40): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
}

/** 从一个分镜块中提取画面提示词与口播文案；画面标签进 prompt，文案标签进 script。 */
function extractVisualPrompt(block: string): { title: string; prompt: string; script?: string } {
    const lines = block.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length === 0) return { title: '', prompt: '' };

    const firstHeading = isHeadingLine(lines[0]) ? cleanTitle(lines[0]) : '';
    const visualParts: string[] = [];
    const scriptParts: string[] = [];
    const plainLines: string[] = [];

    for (const line of lines) {
        const labelMatch = /^【([^】]+)】\s*(.*)$/.exec(line);
        if (labelMatch) {
            const label = labelMatch[1].trim();
            const value = labelMatch[2].trim();
            if (VISUAL_LABEL.test(label)) visualParts.push(value);
            else if (SCRIPT_LABEL.test(label)) scriptParts.push(value);
            else plainLines.push(value);
            continue;
        }
        plainLines.push(line);
    }

    const promptSource = visualParts.length > 0 ? visualParts : plainLines;
    const prompt = promptSource.join('\n').trim();
    const script = scriptParts.join('\n').trim() || undefined;
    const title = firstHeading || summarize(visualParts[0] || plainLines[0] || prompt);
    return { title, prompt, script };
}

/** 按显式分镜标题行切块；返回 null 表示未识别到足够的标题。 */
function splitByHeading(text: string): string[] | null {
    const lines = text.split(/\r?\n/);
    const headingIndexes: number[] = [];
    lines.forEach((line, index) => {
        if (isHeadingLine(line)) headingIndexes.push(index);
    });
    if (headingIndexes.length < 2) return null;

    const blocks: string[] = [];
    headingIndexes.forEach((start, i) => {
        const end = i + 1 < headingIndexes.length ? headingIndexes[i + 1] : lines.length;
        blocks.push(lines.slice(start, end).join('\n'));
    });
    return blocks;
}

/** 按有序列表项切块；返回 null 表示不足两项。 */
function splitByOrderedList(text: string): string[] | null {
    const lines = text.split(/\r?\n/);
    const itemIndexes: number[] = [];
    lines.forEach((line, index) => {
        if (ORDERED_ITEM.test(line)) itemIndexes.push(index);
    });
    if (itemIndexes.length < 2) return null;

    const blocks: string[] = [];
    itemIndexes.forEach((start, i) => {
        const end = i + 1 < itemIndexes.length ? itemIndexes[i + 1] : lines.length;
        blocks.push(lines.slice(start, end).join('\n'));
    });
    return blocks;
}

/** 按空行分段；返回 null 表示只有一段。 */
function splitByBlankLine(text: string): string[] | null {
    const blocks = text.split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
    return blocks.length >= 2 ? blocks : null;
}

export interface DurationEstimateOptions {
    /** 口播语速（字/秒） */
    charsPerSecond: number;
    /** 最小时长（秒），兜底与纯画面片段使用 */
    minDuration: number;
    /** 最大时长（秒） */
    maxDuration: number;
}

/** 统计口播文案的有效字数（去除空白与标点）。 */
export function countSpokenChars(script: string | undefined): number {
    return (script || '').replace(/[\s\p{P}]/gu, '').length;
}

/**
 * 按口播文案字数估算片段时长：字数 ÷ 语速，向上取整并夹在 [最小时长, 最大时长] 区间。
 * 无口播文案时返回最小时长。
 */
export function estimateClipDuration(script: string | undefined, options: DurationEstimateOptions): number {
    const { charsPerSecond, minDuration, maxDuration } = options;
    const chars = countSpokenChars(script);
    const min = minDuration > 0 ? minDuration : 5;
    const max = maxDuration > min ? maxDuration : 60;
    if (chars === 0) return min;
    const perSecond = charsPerSecond > 0 ? charsPerSecond : 4;
    const estimated = Math.ceil(chars / perSecond);
    return Math.min(max, Math.max(min, estimated));
}

/**
 * 拆分短视频片段。
 * 识别顺序：显式分镜标题 → 有序列表 → 空行分段 → 单段兜底。
 */
export function splitVideoClips(input: string): VideoClip[] {
    const text = (input || '').trim();
    if (!text) return [];

    const blocks = splitByHeading(text)
        ?? splitByOrderedList(text)
        ?? splitByBlankLine(text)
        ?? [text];

    const clips: VideoClip[] = [];
    blocks.forEach((block, index) => {
        const { title, prompt, script } = extractVisualPrompt(block);
        const body = prompt || title;
        if (!body) return;
        clips.push({
            index,
            title: title || summarize(body),
            prompt: body,
            script
        });
    });

    return clips;
}
