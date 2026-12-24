import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { PDFDocument, PDFFont, RGB, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { EcSignHole } from '../entities/template.entity';

/** 中文字体候选路径：优先环境变量，其次各平台常见中文字体 */
const FONT_CANDIDATES = [
  process.env.ECONTRACT_PDF_FONT,
  'C:/Windows/Fonts/simhei.ttf',
  'C:/Windows/Fonts/simsun.ttc',
  'C:/Windows/Fonts/msyh.ttc',
  '/usr/share/fonts/wps-office/FZSSK.TTF',
  '/usr/share/fonts/fonts-gb/GB_ST_GB18030.ttf',
  '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
].filter((p): p is string => Boolean(p));

/**
 * 合同 PDF 文本填充：按模板文本字段孔位坐标把业务值绘制到模板底稿。
 * 坐标口径与孔位一致（PDF 原生 pt，原点左下角）。
 */
@Injectable()
export class ContractRenderService {
  private fontBytes: Buffer | null = null;

  private loadFontBytes(): Buffer {
    if (this.fontBytes) return this.fontBytes;
    for (const path of FONT_CANDIDATES) {
      if (path && existsSync(path)) {
        this.fontBytes = readFileSync(path);
        return this.fontBytes;
      }
    }
    throw new InternalServerErrorException(
      '合同 PDF 渲染失败：未找到可用中文字体，请配置环境变量 ECONTRACT_PDF_FONT 指向 TTF/TTC 字体文件',
    );
  }

  private fitFontSize(
    text: string,
    font: PDFFont,
    boxWidth: number,
    boxHeight: number,
  ): number {
    const maxSize = Math.max(5, Math.min(14, boxHeight * 0.78));
    let size = Math.floor(maxSize);
    while (size > 4) {
      if (font.widthOfTextAtSize(text, size) <= boxWidth) return size;
      size -= 0.5;
    }
    return Math.max(4, Math.floor(size));
  }

  /**
   * @param templatePdf 模板底稿 PDF
   * @param holes 模板孔位（仅 holeType=text 且 fieldKey 有值、且在 values 中有值的会被绘制）
   * @param values fieldKey -> 文本
   */
  async renderText(
    templatePdf: Buffer,
    holes: EcSignHole[],
    values: Record<string, string | null | undefined>,
  ): Promise<{ buffer: Buffer; filled: number }> {
    const textHoles = holes.filter(
      (h) => h.holeType === 'text' && h.fieldKey && String(values[h.fieldKey] ?? '').trim() !== '',
    );
    if (!textHoles.length) {
      return { buffer: templatePdf, filled: 0 };
    }

    const doc = await PDFDocument.load(templatePdf);
    // TTC 集合（如 NotoSansCJK.ttc）需取首个字体，单个 TTF 直接使用
    doc.registerFontkit({
      create: (bytes: Uint8Array) => {
        const font: any = (fontkit as any).create(bytes);
        return font && Array.isArray(font.fonts) ? font.fonts[0] : font;
      },
    } as any);
    const font = await doc.embedFont(this.loadFontBytes(), { subset: true });
    const color = rgb(0, 0, 0);

    const pages = doc.getPages();
    for (const hole of textHoles) {
      const page = pages[hole.pageNo - 1];
      if (!page) continue;
      const text = String(values[hole.fieldKey!] ?? '').trim();
      const size = this.fitFontSize(text, font, hole.width, hole.height);
      // 先以白色底覆盖框内原下划线，再写填充值（框内留空时保持模板原样）
      page.drawRectangle({
        x: hole.x,
        y: hole.y,
        width: hole.width + 1,
        height: hole.height,
        color: rgb(1, 1, 1),
      });
      // 基线位置：框内垂直居中
      const y = hole.y + Math.max(0, (hole.height - size) / 2) + size * 0.16;
      page.drawText(this.sanitize(text), {
        x: hole.x + 1,
        y,
        size,
        font,
        color: color as RGB,
      });
    }

    const out = Buffer.from(await doc.save());
    return { buffer: out, filled: textHoles.length };
  }

  /** 去除不可嵌入的控制字符，避免 pdf-lib 抛错 */
  private sanitize(text: string): string {
    return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  }
}
