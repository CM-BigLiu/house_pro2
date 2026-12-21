import { validateHoles } from './template.service';
import { SaveHoleDto } from '../dto/template.dto';
import { readPageSizes, watermarkLines, withWatermark } from '../utils/pdf.util';
import { PDFDocument, StandardFonts } from 'pdf-lib';

function hole(partial: Partial<SaveHoleDto>): SaveHoleDto {
  return {
    partyKey: 'tenant_1',
    holeType: 'signature',
    pageNo: 1,
    x: 100,
    y: 100,
    width: 120,
    height: 60,
    ...partial,
  } as SaveHoleDto;
}

const SLOTS = ['self_company', 'landlord_1', 'tenant_1'];

describe('模板孔位校验（validateHoles）', () => {
  it('合法孔位无错误', () => {
    const errors = validateHoles(
      [hole({ partyKey: 'landlord_1' }), hole({ partyKey: 'tenant_1', sort: 2 })],
      SLOTS,
      5,
    );
    expect(errors).toHaveLength(0);
  });

  it('槽位不在清单、页码超限、负坐标、非正宽高均被拒绝（AC-TMPL-02）', () => {
    const errors = validateHoles(
      [
        hole({ partyKey: 'not_in_slots' }),
        hole({ pageNo: 99, partyKey: 'tenant_1' }),
        hole({ x: -5, partyKey: 'tenant_1' }),
        hole({ width: 0, partyKey: 'tenant_1' }),
      ],
      SLOTS,
      5,
    );
    expect(errors.join(';')).toContain('not_in_slots');
    expect(errors.join(';')).toContain('页码 99');
    expect(errors.join(';')).toContain('坐标不得为负');
    expect(errors.join(';')).toContain('宽高必须大于 0');
  });

  it('同槽位 sort 重复被拒绝', () => {
    const errors = validateHoles(
      [hole({ sort: 1 }), hole({ sort: 1, partyKey: 'tenant_1' })],
      SLOTS,
      5,
    );
    expect(errors.join(';')).toContain('sort 重复');
  });
});

async function buildSamplePdf(pages = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage([595.28, 841.89]);
    page.drawText(`Page ${i + 1}`, { x: 50, y: 700, size: 24, font });
  }
  return Buffer.from(await doc.save());
}

describe('PDF 工具（pdf.util）', () => {
  it('readPageSizes 返回每页 pt 尺寸（A4）', async () => {
    const sizes = await readPageSizes(await buildSamplePdf(2));
    expect(sizes).toHaveLength(2);
    expect(Math.round(sizes[0].width)).toBe(595);
    expect(Math.round(sizes[0].height)).toBe(842);
  });

  it('withWatermark 保持页数且输出可再次解析（水印不破坏 PDF）', async () => {
    const origin = await buildSamplePdf(2);
    const marked = await withWatermark(origin, watermarkLines('PREVIEW', 'TPL-ZL-001'));
    const reloaded = await readPageSizes(marked);
    expect(reloaded).toHaveLength(2);
  });

  it('watermarkLines 过滤非 ASCII 字符并附时间戳（中文水印限制）', () => {
    const lines = watermarkLines('预览', 'TPL-ZL-001');
    expect(lines[0]).toBe('** TPL-ZL-001'); // 预览 → **，仅 ASCII 进入水印
    expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});
