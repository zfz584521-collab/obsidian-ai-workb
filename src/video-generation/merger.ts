/**
 * 视频片段拼接：解析笔记中已生成的视频嵌入，并通过 ffmpeg 合成为一个长视频。
 * 解析逻辑为纯函数，便于单元测试；实际拼接通过可注入的 runner 调用 ffmpeg。
 */

import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';

/** 笔记中引用的一个已生成视频片段 */
export interface VideoAssetRef {
    /** vault 相对路径 */
    path: string;
    /** 展示用文件名 */
    name: string;
    /** 在笔记中的出现顺序（0 起） */
    index: number;
}

const VIDEO_EXTENSION = /\.(mp4|webm|mov|m4v)$/i;
const EMBED_PATTERN = /!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

function splitNoteParent(notePath: string): string {
    const normalized = notePath.replace(/\\/g, '/');
    const slash = normalized.lastIndexOf('/');
    return slash >= 0 ? normalized.slice(0, slash) : '';
}

/** 把嵌入链接解析为 vault 相对路径（嵌入路径均相对笔记所在目录）。 */
function resolveEmbedPath(embed: string, notePath: string): string {
    const clean = embed.trim().replace(/^\.\//, '');
    const parent = splitNoteParent(notePath);
    return parent ? `${parent}/${clean}` : clean;
}

/**
 * 按笔记中的出现顺序提取视频嵌入。
 * 遇到 `excludeHeading`（默认“AI 合成长视频”）小节后停止收集，
 * 避免把上一次合成的长视频再次纳入拼接。
 */
export function extractVideoAssets(
    markdown: string,
    notePath: string,
    excludeHeading = 'AI 合成长视频'
): VideoAssetRef[] {
    const assets: VideoAssetRef[] = [];
    const lines = markdown.split(/\r?\n/);
    let inExcludedSection = false;
    let order = 0;

    for (const line of lines) {
        const heading = /^#{1,4}\s+/.test(line.trim());
        if (heading) {
            inExcludedSection = line.trim().replace(/^#{1,4}\s*/, '').trim() === excludeHeading;
        }
        if (inExcludedSection) continue;

        const matches = line.matchAll(EMBED_PATTERN);
        for (const match of matches) {
            const embed = match[1] || '';
            if (!VIDEO_EXTENSION.test(embed)) continue;
            const resolved = resolveEmbedPath(embed, notePath);
            assets.push({
                path: resolved,
                name: embed.split('/').pop() || resolved,
                index: order++
            });
        }
    }

    return assets;
}

/** ffmpeg 进程运行器：退出码非 0 时 reject。便于测试替换。 */
export type FfmpegRunner = (
    command: string,
    args: string[],
    options: { cwd?: string }
) => Promise<number>;

export interface VideoMerger {
    /** 按 inputs 顺序拼接，输出到 output（均为文件系统绝对路径）。 */
    merge(inputs: string[], output: string): Promise<void>;
}

function defaultRunner(command: string, args: string[], options: { cwd?: string }): Promise<number> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd: options.cwd,
            windowsHide: true
        });
        let stderr = '';
        child.stderr?.on('data', chunk => {
            stderr += String(chunk);
        });
        child.on('error', error => reject(error));
        child.on('close', code => {
            if (code === 0) resolve(code);
            else reject(new Error(`ffmpeg 退出码 ${code}：${stderr.trim().slice(-500)}`));
        });
    });
}

/** concat 清单条目的路径转义：统一正斜杠，单引号转义。 */
function escapeConcatPath(filePath: string): string {
    return filePath.replace(/\\/g, '/').replace(/'/g, "'\\''");
}

export class FfmpegVideoMerger implements VideoMerger {
    constructor(
        private ffmpegPath: string,
        private runner: FfmpegRunner = defaultRunner
    ) {}

    async merge(inputs: string[], output: string): Promise<void> {
        if (inputs.length < 2) throw new Error('至少需要 2 个视频片段才能合成');

        const command = this.ffmpegPath.trim() || 'ffmpeg';
        const outputDir = path.dirname(output);
        await fs.mkdir(outputDir, { recursive: true });

        const listPath = path.join(outputDir, `.concat-${path.basename(output)}.txt`);
        const listBody = inputs
            .map(input => `file '${escapeConcatPath(path.resolve(input))}'`)
            .join('\n');
        await fs.writeFile(listPath, listBody, 'utf8');

        try {
            // 优先流拷贝（不重编码，速度快）；编码参数不一致时回退重编码。
            const copyArgs = [
                '-y',
                '-f', 'concat',
                '-safe', '0',
                '-i', listPath,
                '-c', 'copy',
                output
            ];
            try {
                await this.runner(command, copyArgs, { cwd: outputDir });
                return;
            } catch (copyError) {
                const reencodeArgs = [
                    '-y',
                    '-f', 'concat',
                    '-safe', '0',
                    '-i', listPath,
                    '-map', '0:v?',
                    '-map', '0:a?',
                    '-c:v', 'libx264',
                    '-preset', 'veryfast',
                    '-c:a', 'aac',
                    output
                ];
                await this.runner(command, reencodeArgs, { cwd: outputDir });
                void copyError;
            }
        } finally {
            await fs.rm(listPath, { force: true }).catch(() => undefined);
        }
    }
}
