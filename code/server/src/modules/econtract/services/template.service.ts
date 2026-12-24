import {
  BadRequestException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import {
  EcContract,
  EcContractTemplate,
  EcFile,
  EcSignHole,
  ECONTRACT_BIZ_CODES,
  EC_ERRORS,
  EC_TEXT_FIELDS,
} from '../econtract.constants';
import { Employee } from '../../system/entities/employee.entity';
import { EcStorageService } from './ec-storage.service';
import { readPageSizes, watermarkLines, withWatermark } from '../utils/pdf.util';
import { CreateTemplateDto, SaveHoleDto, SaveHolesDto, UpdateTemplateDto } from '../dto/template.dto';

/** 模板域服务（契约 2.2，域 A）：PDF 底稿 + 打孔位；发布后不可变 */
@Injectable()
export class TemplateService {
  constructor(
    @InjectRepository(EcContractTemplate)
    private readonly templateRepo: Repository<EcContractTemplate>,
    @InjectRepository(EcSignHole) private readonly holeRepo: Repository<EcSignHole>,
    @InjectRepository(EcContract) private readonly contractRepo: Repository<EcContract>,
    @InjectRepository(Employee) private readonly employeeRepo: Repository<Employee>,
    private readonly storage: EcStorageService,
  ) {}

  /** TPL-{业务码}-NNN：同前缀最大尾号+1，唯一索引兜底并发 */
  private async nextCode(bizType: string): Promise<string> {
    const bizCode = ECONTRACT_BIZ_CODES[bizType] || 'ZL';
    const prefix = `TPL-${bizCode}-`;
    const rows = await this.templateRepo
      .createQueryBuilder('t')
      .select('t.code', 'code')
      .where('t.code LIKE :p', { p: `${prefix}%` })
      .getRawMany<{ code: string }>();
    let max = 0;
    for (const row of rows) {
      const n = parseInt(row.code.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(3, '0')}`;
  }

  private async getOrThrow(id: number): Promise<EcContractTemplate> {
    const tpl = await this.templateRepo.findOne({ where: { id } });
    if (!tpl) throw new NotFoundException('模板不存在');
    return tpl;
  }

  private ensureDraft(tpl: EcContractTemplate) {
    if (tpl.status !== 'draft') {
      throw new GoneException(EC_ERRORS.TEMPLATE_STATUS_INVALID);
    }
  }

  async create(dto: CreateTemplateDto, operatorId: number) {
    const dup = await this.templateRepo.findOne({
      where: { name: dto.name, bizType: dto.bizType },
    });
    if (dup) throw new BadRequestException(`模板名称已存在：${dto.name}`);
    const code = await this.nextCode(dto.bizType);
    const saved = await this.templateRepo.save(
      this.templateRepo.create({
        code,
        name: dto.name,
        bizType: dto.bizType,
        category: dto.category ?? null,
        description: dto.description ?? null,
        partySlots: dto.partySlots,
        createdBy: operatorId,
      }),
    );
    return { id: saved.id, code: saved.code };
  }

  async update(id: number, dto: UpdateTemplateDto, operatorId: number) {
    const tpl = await this.getOrThrow(id);
    if (tpl.status !== 'draft') {
      // 已发布/停用模板仅允许修改展示信息（名称/分类/描述），槽位结构不可改
      if (dto.partySlots !== undefined) throw new GoneException(EC_ERRORS.TEMPLATE_STATUS_INVALID);
      if (dto.name && dto.name !== tpl.name) {
        const dup = await this.templateRepo.findOne({ where: { name: dto.name, bizType: tpl.bizType } });
        if (dup && dup.id !== id) throw new BadRequestException(`模板名称已存在：${dto.name}`);
      }
      await this.templateRepo.update(id, {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
      });
      void operatorId;
      return { id };
    }
    this.ensureDraft(tpl);
    await this.templateRepo.update(id, {
      ...(dto.name ? { name: dto.name } : {}),
      ...(dto.category !== undefined ? { category: dto.category } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.partySlots ? { partySlots: dto.partySlots } : {}),
    });
    void operatorId;
    return { id };
  }

  async findAll(query: {
    page?: number;
    pageSize?: number;
    keyword?: string;
    bizType?: string;
    status?: string;
    category?: string;
  }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const qb = this.templateRepo.createQueryBuilder('t');
    if (query.keyword) {
      qb.andWhere('(t.name LIKE :kw OR t.code LIKE :kw)', { kw: `%${query.keyword}%` });
    }
    if (query.bizType) qb.andWhere('t.bizType = :bt', { bt: query.bizType });
    if (query.status) qb.andWhere('t.status = :st', { st: query.status });
    if (query.category) qb.andWhere('t.category = :cg', { cg: query.category });
    qb.orderBy('t.id', 'DESC').skip((page - 1) * pageSize).take(pageSize);
    const [list, total] = await qb.getManyAndCount();
    const ids = list.map((t) => t.id);
    const holeCounts = new Map<number, number>();
    const contractCounts = new Map<number, number>();
    if (ids.length) {
      const holes = await this.holeRepo
        .createQueryBuilder('h')
        .select('h.template_id', 'templateId')
        .addSelect('COUNT(*)', 'cnt')
        .where('h.template_id IN (:...ids)', { ids })
        .groupBy('h.template_id')
        .getRawMany<{ templateId: string; cnt: string }>();
      holes.forEach((r) => holeCounts.set(Number(r.templateId), Number(r.cnt)));
      const contracts = await this.contractRepo
        .createQueryBuilder('c')
        .select('c.template_id', 'templateId')
        .addSelect('COUNT(*)', 'cnt')
        .where('c.template_id IN (:...ids)', { ids })
        .groupBy('c.template_id')
        .getRawMany<{ templateId: string; cnt: string }>();
      contracts.forEach((r) => contractCounts.set(Number(r.templateId), Number(r.cnt)));
    }
    // BUG-001 修复：updatedByName 批量映射
    const empIds = [...new Set(list.map((t) => t.createdBy))];
    const empRows: Array<{ id: string; name: string }> = empIds.length
      ? await this.employeeRepo.query('SELECT id, name FROM sys_employee WHERE id = ANY($1)', [empIds])
      : [];
    const empName = new Map(empRows.map((e) => [Number(e.id), e.name] as [number, string]));
    return {
      list: list.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        bizType: t.bizType,
        category: t.category,
        status: t.status,
        pageCount: t.pdfPageCount,
        partySlots: t.partySlots,
        holeCount: holeCounts.get(t.id) || 0,
        contractCount: contractCounts.get(t.id) || 0,
        updatedByName: empName.get(t.createdBy) ?? null,
        updatedAt: t.updatedAt,
      })),
      total,
      page,
      pageSize,
    };
  }

  async findOne(id: number) {
    const tpl = await this.getOrThrow(id);
    const holes = await this.holeRepo.find({
      where: { templateId: id },
      order: { sort: 'ASC', id: 'ASC' },
    });
    const file = tpl.pdfFileId
      ? await this.storage.fileRecord(tpl.pdfFileId)
      : null;
    return {
      id: tpl.id,
      code: tpl.code,
      name: tpl.name,
      bizType: tpl.bizType,
      category: tpl.category,
      description: tpl.description,
      partySlots: tpl.partySlots,
      status: tpl.status,
      pdfFileHash: file?.hash ?? null,
      pageCount: tpl.pdfPageCount,
      holes: holes.map((h) => ({
        id: h.id,
        partyKey: h.partyKey,
        holeType: h.holeType,
        fieldKey: h.fieldKey,
        pageNo: h.pageNo,
        x: h.x,
        y: h.y,
        width: h.width,
        height: h.height,
        required: h.required,
        label: h.label,
        sort: h.sort,
      })),
      createdAt: tpl.createdAt,
      updatedAt: tpl.updatedAt,
    };
  }

  /** 上传/替换 PDF（仅 draft）：先校验已有孔与新页数，后替换（原子，不留越界悬空孔） */
  async uploadPdf(id: number, file: { buffer: Buffer; originalname?: string; mimetype?: string }) {
    const tpl = await this.getOrThrow(id);
    this.ensureDraft(tpl);
    const saved = await this.storage.save('template_pdf', file);
    const existing = await this.holeRepo.find({ where: { templateId: id } });
    const overflow = existing.filter((h) => h.pageNo > (saved.pageCount ?? 0));
    if (overflow.length) {
      throw new GoneException(
        `${EC_ERRORS.HOLE_INVALID}：新 PDF 共 ${saved.pageCount} 页，已有 ${overflow.length} 个孔超出页码范围，请先清理孔位`,
      );
    }
    await this.templateRepo.update(id, {
      pdfFileId: saved.id,
      pdfPageCount: saved.pageCount,
    });
    return { pdfFileHash: saved.hash, pageCount: saved.pageCount };
  }

  /** 批量保存孔位（全量替换，仅 draft）：槽位/页码/尺寸校验 */
  async saveHoles(id: number, dto: SaveHolesDto) {
    const tpl = await this.getOrThrow(id);
    this.ensureDraft(tpl);
    if (!tpl.pdfFileId || !tpl.pdfPageCount) {
      throw new BadRequestException(`${EC_ERRORS.HOLE_INVALID}：请先上传模板 PDF`);
    }
    const errors: string[] = validateHoles(dto.holes, tpl.partySlots, tpl.pdfPageCount);
    // BUG-007 修复：坐标/宽高越出页面边界的孔在保存期拦截（此前仅发布期校验）
    if (tpl.pdfFileId) {
      try {
        const { buffer } = await this.storage.load(tpl.pdfFileId);
        const sizes = await readPageSizes(buffer);
        dto.holes.forEach((h, i) => {
          const size = sizes[h.pageNo - 1];
          if (size && (h.x < 0 || h.y < 0 || h.x + h.width > size.width || h.y + h.height > size.height)) {
            errors.push(`第${i + 1}个孔越出页面边界（页 ${h.pageNo} ${Math.round(size.width)}x${Math.round(size.height)}pt）`);
          }
        });
      } catch {
        // PDF 读取失败不阻断保存（发布期会再校验）
      }
    }
    if (errors.length) {
      throw new BadRequestException(`${EC_ERRORS.HOLE_INVALID}：${errors.join('；')}`);
    }
    await this.holeRepo.manager.transaction(async (manager) => {
      await manager.delete(EcSignHole, { templateId: id });
      let i = 0;
      for (const h of dto.holes) {
        i += 1;
        await manager.insert(EcSignHole, {
          templateId: id,
          partyKey: h.partyKey,
          holeType: h.holeType,
          fieldKey: h.holeType === 'text' ? (h.fieldKey ?? null) : null,
          pageNo: h.pageNo,
          x: h.x,
          y: h.y,
          width: h.width,
          height: h.height,
          required: h.required ?? true,
          label: h.label ?? null,
          sort: h.sort ?? i,
        });
      }
    });
    return { holeCount: dto.holes.length };
  }

  /** 发布校验（需规 FR-TMPL-05）：PDF 存在 / 每个非 self_company 槽位 ≥1 个必签签名孔 / 无越界孔 */
  async publish(id: number, operatorId: number) {
    const tpl = await this.getOrThrow(id);
    this.ensureDraft(tpl);
    const problems: string[] = [];
    if (!tpl.pdfFileId || !tpl.pdfPageCount) problems.push('模板 PDF 未上传');
    const holes = await this.holeRepo.find({ where: { templateId: id } });
    for (const slot of tpl.partySlots) {
      if (slot === 'self_company') continue;
      const has = holes.some((h) => h.partyKey === slot && h.holeType === 'signature' && h.required);
      if (!has) problems.push(`槽位 ${slot} 缺少必签签名孔`);
    }
    if (tpl.pdfFileId && !problems.length) {
      const { buffer } = await this.storage.load(tpl.pdfFileId);
      const sizes = await readPageSizes(buffer);
      for (const h of holes) {
        const size = sizes[h.pageNo - 1];
        if (!size) {
          problems.push(`孔(${h.partyKey} P${h.pageNo}) 页码超限`);
          continue;
        }
        if (h.x < 0 || h.y < 0 || h.x + h.width > size.width || h.y + h.height > size.height) {
          problems.push(`孔(${h.partyKey} P${h.pageNo}) 越出页面边界`);
        }
      }
    }
    if (problems.length) {
      throw new BadRequestException(`${EC_ERRORS.TEMPLATE_PUBLISH_INVALID}：${problems.join('；')}`);
    }
    await this.templateRepo.update(id, { status: 'published' });
    void operatorId;
    return { status: 'published' };
  }

  async disable(id: number, reason: string) {
    const tpl = await this.getOrThrow(id);
    if (tpl.status !== 'published') {
      throw new GoneException(EC_ERRORS.TEMPLATE_STATUS_INVALID);
    }
    await this.templateRepo.update(id, { status: 'disabled', disableReason: reason });
    return { status: 'disabled' };
  }

  async copy(id: number, operatorId: number) {
    const tpl = await this.getOrThrow(id);
    const code = await this.nextCode(tpl.bizType);
    let name = `${tpl.name}-副本`;
    while (await this.templateRepo.findOne({ where: { name, bizType: tpl.bizType } })) {
      name = `${name}1`;
    }
    const created = await this.templateRepo.save(
      this.templateRepo.create({
        code,
        name,
        bizType: tpl.bizType,
        category: tpl.category,
        description: tpl.description,
        partySlots: tpl.partySlots,
        pdfFileId: tpl.pdfFileId,
        pdfPageCount: tpl.pdfPageCount,
        createdBy: operatorId,
      }),
    );
    const holes = await this.holeRepo.find({ where: { templateId: id } });
    if (holes.length) {
      await this.holeRepo.insert(
        holes.map((h) => ({
          templateId: created.id,
          partyKey: h.partyKey,
          holeType: h.holeType,
          fieldKey: h.fieldKey,
          pageNo: h.pageNo,
          x: h.x,
          y: h.y,
          width: h.width,
          height: h.height,
          required: h.required,
          label: h.label,
          sort: h.sort,
        })),
      );
    }
    return { id: created.id, code: created.code };
  }

  async remove(id: number) {
    const tpl = await this.getOrThrow(id);
    // BUG-008 修复：先判引用（被引用模板必然非 draft，先撞状态校验会让 IN_USE 分支永不可达）
    const count = await this.contractRepo.count({ where: { templateId: id } });
    if (count > 0) throw new GoneException(EC_ERRORS.TEMPLATE_IN_USE);
    this.ensureDraft(tpl);
    await this.holeRepo.delete({ templateId: id });
    await this.templateRepo.delete(id);
    return { id };
  }

  /** 模板 PDF 流；watermark=1 时叠加 ASCII 水印（中文水印限制见 pdf.util） */
  async getPdf(id: number, watermark: boolean): Promise<Buffer> {
    const tpl = await this.getOrThrow(id);
    if (!tpl.pdfFileId) throw new NotFoundException('模板 PDF 未上传');
    const { record, buffer } = await this.storage.load(tpl.pdfFileId);
    void record;
    return watermark ? withWatermark(buffer, watermarkLines('PREVIEW', tpl.code)) : buffer;
  }
}

/** 孔位校验（导出供单测复用）：槽位、页码、尺寸 */
export function validateHoles(
  holes: SaveHoleDto[],
  partySlots: string[],
  pageCount: number,
): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  holes.forEach((h, i) => {
    const tag = `第${i + 1}个孔`;
    if (!partySlots.includes(h.partyKey)) errors.push(`${tag} 槽位 ${h.partyKey} 不在模板槽位清单`);
    if (h.pageNo > pageCount) errors.push(`${tag} 页码 ${h.pageNo} 超出总页数 ${pageCount}`);
    if (h.x < 0 || h.y < 0) errors.push(`${tag} 坐标不得为负`);
    if (h.width <= 0 || h.height <= 0) errors.push(`${tag} 宽高必须大于 0`);
    if (h.holeType === 'text') {
      if (!h.fieldKey) errors.push(`${tag} 文本字段未选择字段`);
      else if (!EC_TEXT_FIELDS[h.fieldKey]) errors.push(`${tag} 文本字段 ${h.fieldKey} 不在字段词典内`);
    }
    const key = `${h.partyKey}:${h.sort ?? i}`;
    if (seen.has(key)) errors.push(`${tag} 槽位内 sort 重复`);
    seen.add(key);
  });
  return errors;
}
