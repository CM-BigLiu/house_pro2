import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

/**
 * 电子合同 PDF 工具。
 * 水印说明：pdf-lib 标准字体为 WinAnsi 编码，不支持中文；一期水印统一使用 ASCII 文本
 * （PREVIEW / 合同号 / 日期 / 员工ID），中文水印需内嵌 TTF（fontkit），列入部署演练项
 * （T-S5-03：拷贝服务器 NotoSansCJK 后启用），见 07 task 变更记录。
 */
export async function withWatermark(pdfBuf: Buffer, lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.load(pdfBuf);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    lines.slice(0, 3).forEach((text, i) => {
      const size = 32;
      const textWidth = font.widthOfTextAtSize(text, size);
      page.drawText(text, {
        x: (width - textWidth) / 2 - i * 10,
        y: height / 2 - i * 48,
        size,
        font,
        color: rgb(0.78, 0.78, 0.78),
        opacity: 0.45,
        rotate: degrees(30),
      });
    });
  }
  return Buffer.from(await doc.save());
}

/** 读取每页尺寸（pt），用于发布时校验孔位越界（数据模型检查单：孔不越界） */
export async function readPageSizes(
  pdfBuf: Buffer,
): Promise<{ width: number; height: number }[]> {
  const doc = await PDFDocument.load(pdfBuf);
  return doc.getPages().map((p) => p.getSize());
}

/** 水印文本：仅 ASCII（中文限制见文件头注释） */
export function watermarkLines(...parts: (string | number | undefined)[]): string[] {
  const main = parts.filter((p) => p !== undefined && p !== null && p !== '').join(' ');
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const line = (main || 'E-CONTRACT').replace(/[^\x20-\x7E]/g, '*');
  return [line.toUpperCase(), stamp];
}
