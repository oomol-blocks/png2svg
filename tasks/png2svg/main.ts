//#region generated meta
type Inputs = {
    logo: any[];
    outputDir: string;
};
type Outputs = {
    output: any;
};
//#endregion

import type { Context } from "@oomol/types/oocana";
import * as fs from 'fs';
import * as path from 'path';
import { createCanvas, loadImage } from 'canvas';
import { v4 as uuidv4 } from 'uuid';

interface Pixel {
    r: number;
    g: number;
    b: number;
    a: number;
}

interface ConversionResult {
    input: string;
    output: string;
    originalSize: string;
    outputSize: string;
    compressionRatio: string;
    dimensions: string;
}

function getPixel(data: Uint8ClampedArray, idx: number): Pixel {
    return {
        r: data[idx],
        g: data[idx + 1],
        b: data[idx + 2],
        a: data[idx + 3],
    };
}

function pixelToRgb(pixel: Pixel): string {
    return `rgb(${pixel.r},${pixel.g},${pixel.b})`;
}

function generateSvgHeader(width: number, height: number): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
}

/**
 * 使用路径数据生成 SVG（大幅减小文件大小）
 */
function generatePathBasedSvg(
    data: Uint8ClampedArray,
    width: number,
    height: number
): string {
    const colorGroups = new Map<string, Array<{ x: number; y: number }>>();

    // 按颜色分组像素
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            const pixel = getPixel(data, idx);

            if (pixel.a > 128) {
                const color = pixelToRgb(pixel);
                if (!colorGroups.has(color)) {
                    colorGroups.set(color, []);
                }
                colorGroups.get(color)!.push({ x, y });
            }
        }
    }

    let content = '';

    // 为每种颜色生成路径
    for (const [color, pixels] of colorGroups) {
        const rects = mergePixelsToRects(pixels, width, height);

        if (rects.length > 0) {
            content += `\n  <g fill="${color}">`;
            for (const rect of rects) {
                content += `\n    <rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}"/>`;
            }
            content += '\n  </g>';
        }
    }

    return content;
}

/**
 * 将像素合并成矩形（水平合并相邻像素）
 */
function mergePixelsToRects(
    pixels: Array<{ x: number; y: number }>,
    width: number,
    height: number
): Array<{ x: number; y: number; w: number; h: number }> {
    if (pixels.length === 0) return [];

    // 按 y 然后 x 排序
    pixels.sort((a, b) => a.y - b.y || a.x - b.x);

    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const processed = new Set<string>();

    for (const pixel of pixels) {
        const key = `${pixel.x},${pixel.y}`;
        if (processed.has(key)) continue;

        let width_count = 1;
        let x = pixel.x;

        // 水平方向合并相邻像素
        while (x + width_count < width) {
            const nextKey = `${x + width_count},${pixel.y}`;
            if (pixels.some(p => p.x === x + width_count && p.y === pixel.y) && !processed.has(nextKey)) {
                width_count++;
            } else {
                break;
            }
        }

        // 标记已使用像素
        for (let i = 0; i < width_count; i++) {
            processed.add(`${x + i},${pixel.y}`);
        }

        rects.push({
            x: pixel.x,
            y: pixel.y,
            w: width_count,
            h: 1,
        });
    }

    return rects;
}

function prepareOutput(outputDir: string, inputFileName: string, index?: number): string {
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    const baseName = path.basename(inputFileName, path.extname(inputFileName));
    const suffix = index !== undefined ? `-${index + 1}` : '';
    const fileName = `${baseName}${suffix}-${uuidv4().slice(0, 8)}.svg`;
    return path.join(outputDir, fileName);
}

async function pngToSvg(
    inputPath: string,
    outputPath: string
): Promise<{ width: number; height: number; originalSize: number; outputSize: number }> {
    if (!fs.existsSync(inputPath)) {
        throw new Error(`Input file not found: ${inputPath}`);
    }

    const image = await loadImage(inputPath);
    const width = image.width;
    const height = image.height;

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    let svgContent = generateSvgHeader(width, height);
    svgContent += generatePathBasedSvg(data, width, height);
    svgContent += '\n</svg>';

    fs.writeFileSync(outputPath, svgContent, 'utf-8');

    const inputSize = fs.statSync(inputPath).size;
    const outputSize = fs.statSync(outputPath).size;

    return {
        width,
        height,
        originalSize: inputSize,
        outputSize,
    };
}

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default async function (
    params: Inputs,
    context: Context<Inputs, Outputs>
): Promise<Partial<Outputs> | undefined | void> {
    try {
        // 验证输入
        if (!params.logo) {
            throw new Error('Logo file path is required');
        }

        if (!params.outputDir || params.outputDir.trim() === '') {
            throw new Error('Output directory is required');
        }

        // 批量处理
        if (Array.isArray(params.logo)) {
            if (params.logo.length === 0) {
                throw new Error('At least one PNG file is required for batch processing');
            }

            if (params.logo.length > 100) {
                throw new Error('Batch processing is limited to 100 files maximum');
            }

            const outputPaths: string[] = [];
            const conversionResults: ConversionResult[] = [];

            for (let i = 0; i < params.logo.length; i++) {
                const inputPath = params.logo[i];

                if (!inputPath || inputPath.trim() === '') {
                    throw new Error(`PNG file path at index ${i} is empty`);
                }

                if (!fs.existsSync(inputPath)) {
                    throw new Error(`Input file not found at index ${i}: ${inputPath}`);
                }

                const outputPath = prepareOutput(params.outputDir, inputPath, i);

                try {
                    const result = await pngToSvg(inputPath, outputPath);

                    outputPaths.push(outputPath);

                    const compressionRatio = ((1 - result.outputSize / result.originalSize) * 100).toFixed(2);

                    conversionResults.push({
                        input: path.basename(inputPath),
                        output: outputPath,
                        originalSize: formatFileSize(result.originalSize),
                        outputSize: formatFileSize(result.outputSize),
                        compressionRatio: `${compressionRatio}%`,
                        dimensions: `${result.width}x${result.height}`,
                    });
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                    throw new Error(`Failed to convert file ${i + 1} (${inputPath}): ${errorMessage}`);
                }
            }

            context.logJSON({
                batchResults: conversionResults,
                totalProcessed: outputPaths.length,
                successRate: `${((outputPaths.length / params.logo.length) * 100).toFixed(2)}%`,
            });

            return {
                output: {
                    success: true,
                    batchMode: true,
                    outputPaths: outputPaths,
                    results: conversionResults,
                    totalProcessed: outputPaths.length,
                    message: `Successfully converted ${outputPaths.length} PNG files to SVG`,
                },
            };
        } else {
            // 单文件处理
            if (!fs.existsSync(params.logo)) {
                throw new Error(`Input file not found: ${params.logo}`);
            }

            const outputPath = prepareOutput(params.outputDir, params.logo);

            const result = await pngToSvg(params.logo, outputPath);

            if (!fs.existsSync(outputPath)) {
                throw new Error('Failed to create SVG file');
            }

            const compressionRatio = ((1 - result.outputSize / result.originalSize) * 100).toFixed(2);

            context.logJSON({
                outputPath,
                originalSize: formatFileSize(result.originalSize),
                outputSize: formatFileSize(result.outputSize),
                compressionRatio: `${compressionRatio}%`,
                dimensions: `${result.width}x${result.height}`,
            });

            return {
                output: {
                    success: true,
                    batchMode: false,
                    outputPath: outputPath,
                    originalSize: result.originalSize,
                    outputSize: result.outputSize,
                    compressionRatio: `${compressionRatio}%`,
                    dimensions: `${result.width}x${result.height}`,
                    message: `Successfully converted PNG to SVG: ${outputPath}`,
                },
            };
        }
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);

        context.logJSON({
            error: errorMessage,
            inputParams: {
                logoType: Array.isArray(params.logo) ? 'batch' : 'single',
                logoCount: Array.isArray(params.logo) ? params.logo.length : 1,
                outputDir: params.outputDir,
            },
        });

        return {
            output: {
                success: false,
                batchMode: Array.isArray(params.logo),
                error: errorMessage,
            },
        };
    }
}