import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { ImageDimensionInfo } from './types.js';

export async function inspectImageFile(
  filePath: string,
): Promise<{ bytes: number; info: ImageDimensionInfo }> {
  const buffer = await readFile(filePath);
  const ext = extname(filePath).toLowerCase();
  const info = parseImageDimensions(buffer, ext);
  return { bytes: buffer.byteLength, info };
}

export function parseImageDimensions(buffer: Buffer, extHint = ''): ImageDimensionInfo {
  if (extHint === '.svg' || isSvg(buffer)) {
    return parseSvgDimensions(buffer);
  }
  if (buffer.byteLength >= 24 && buffer.toString('ascii', 1, 4) === 'PNG') {
    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
      format: 'png',
    };
  }
  if (buffer.byteLength >= 10 && buffer.toString('ascii', 0, 3) === 'GIF') {
    return {
      width: buffer.readUInt16LE(6),
      height: buffer.readUInt16LE(8),
      format: 'gif',
    };
  }
  if (
    buffer.byteLength >= 30 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const webp = parseWebp(buffer);
    if (webp) return webp;
  }
  if (buffer.byteLength >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    const jpeg = parseJpeg(buffer);
    if (jpeg) return jpeg;
  }
  if (buffer.byteLength >= 16 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const avif = parseAvifIspe(buffer);
    if (avif) return avif;
  }

  return { width: 0, height: 0, format: 'unknown' };
}

function parseWebp(buffer: Buffer): ImageDimensionInfo | undefined {
  const chunk = buffer.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buffer.byteLength >= 30) {
    const width = 1 + (buffer[24]! | (buffer[25]! << 8) | (buffer[26]! << 16));
    const height = 1 + (buffer[27]! | (buffer[28]! << 8) | (buffer[29]! << 16));
    return { width, height, format: 'webp' };
  }
  if (chunk === 'VP8 ' && buffer.byteLength >= 30) {
    const width = buffer.readUInt16LE(26) & 0x3fff;
    const height = buffer.readUInt16LE(28) & 0x3fff;
    return { width, height, format: 'webp' };
  }
  if (chunk === 'VP8L' && buffer.byteLength >= 25) {
    const bits = buffer.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height, format: 'webp' };
  }
  return undefined;
}

function parseJpeg(buffer: Buffer): ImageDimensionInfo | undefined {
  let offset = 2;
  while (offset + 9 < buffer.byteLength) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1]!;
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3 ||
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb
    ) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height, format: 'jpeg' };
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) {
      offset += 2;
      continue;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2) break;
    offset += 2 + segmentLength;
  }
  return undefined;
}

function parseAvifIspe(buffer: Buffer): ImageDimensionInfo | undefined {
  const brand = buffer.toString('ascii', 8, 12).toLowerCase();
  if (!brand.includes('avif') && !brand.includes('avis') && !brand.includes('mif1')) {
    return undefined;
  }
  const index = buffer.indexOf('ispe', 0, 'ascii');
  if (index !== -1 && index + 16 <= buffer.byteLength) {
    const width = buffer.readUInt32BE(index + 8);
    const height = buffer.readUInt32BE(index + 12);
    return { width, height, format: 'avif' };
  }
  return { width: 0, height: 0, format: 'avif' };
}

function isSvg(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 256).toString('utf8').trimStart();
  return sample.startsWith('<svg') || (sample.startsWith('<?xml') && sample.includes('<svg'));
}

function parseSvgDimensions(buffer: Buffer): ImageDimensionInfo {
  const text = buffer.subarray(0, 1024).toString('utf8');
  const widthMatch = text.match(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)/i);
  const heightMatch = text.match(/\bheight\s*=\s*["'](\d+(?:\.\d+)?)/i);
  if (widthMatch && heightMatch) {
    return {
      width: Math.round(Number(widthMatch[1])),
      height: Math.round(Number(heightMatch[1])),
      format: 'svg',
    };
  }
  const viewBox = text.match(/\bviewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/i);
  if (viewBox) {
    return {
      width: Math.round(Number(viewBox[1])),
      height: Math.round(Number(viewBox[2])),
      format: 'svg',
    };
  }
  return { width: 0, height: 0, format: 'svg' };
}
