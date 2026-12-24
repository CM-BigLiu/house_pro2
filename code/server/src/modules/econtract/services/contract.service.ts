import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository, In } from 'typeorm';
import { Brackets } from 'typeorm';
import { createHash } from 'node:crypto';
import { CurrentUserPayload } from '../../../common/decorators/current-user.decorator';
import { applyDataScope } from '../../../common/data-scope/data-scope.util';
import {
  EcContract,
  EcContractFile,
  EcContractParty,
  EcContractRelation,
} from '../entities/contract.entity';
import { EcContractEvent } from '../entities/sign.entity';
import { EcVerifyLog } from '../entities/sign.entity';
import { EcContractTemplate, EcFile, EcSignHole } from '../entities/template.entity';
import { ApprovalRecord } from '../../system/entities/approval-record.entity';
import { Employee } from '../../system/entities/employee.entity';
import { Store } from '../../system/entities/store.entity';
import { ECONTRACT_BIZ_CODES, EC_ERRORS } from '../econtract.constants';
import { EcStorageService } from './ec-storage.service';
import { EvidenceService } from './evidence.service';
import { NotificationService } from './notification.service';
import { ContractPrefillService } from '../../house/services/contract-prefill.service';
import { ContractRenderService } from './contract-render.service';
import { watermarkLines, withWatermark } from '../utils/pdf.util';
import {
  assertDateRange,
  assertTransition,
  approvalEnabled,
  isActive,
  normalizeAmount,
} from './contract-state';
import {
  ApproveDto,
  ChangeDto,
  CreateContractDto,
  PartyInputDto,
  RenewDto,
  SavePartiesDto,
  TerminateDto,
  UpdateContractDto,
  VoidDto,
} from '../dto/contract.dto';

const EXPORT_MAX_ROWS = 20000;

/** 合同域服务（契约 2.3 域 A）：实例化 / 状态机 / 台账 / 续签作废归档 / 导出看板 */
@Injectable()
export class ContractService {
  constructor(
    @InjectRepository(EcContract) private readonly contractRepo: Repository<EcContract>,
    @InjectRepository(EcContractParty) private readonly partyRepo: Repository<EcContractParty>,
    @InjectRepository(EcContractFile) private readonly fileRepo: Repository<EcContractFile>,
    @InjectRepository(EcContractRelation) private readonly relationRepo: Repository<EcContractRelation>,
    @InjectRepository(EcContractEvent) private readonly eventRepo: Repository<EcContractEvent>,
    @InjectRepository(EcContractTemplate) private readonly templateRepo: Repository<EcContractTemplate>,
    @InjectRepository(ApprovalRecord) private readonly approvalRepo: Repository<ApprovalRecord>,
    @InjectRepository(Employee) private readonly employeeRepo: Repository<Employee>,
    @InjectRepository(Store) private readonly storeRepo: Repository<Store>,
    @InjectRepository(EcVerifyLog) private readonly verifyRepo: Repository<EcVerifyLog>,
    @InjectRepository(EcSignHole) private readonly holeRepo: Repository<EcSignHole>,
    private readonly storage: EcStorageService,
    private readonly evidence: EvidenceService,
    private readonly render: ContractRenderService,
    private readonly notification?: NotificationService,
    private readonly prefill?: ContractPrefillService,
  ) {}

  // ---------------------------------------------------------------- helpers

  private bizCode(bizType: string): string {
    return ECONTRACT_BIZ_CODES[bizType] || 'ZL';
  }

  /** HT-{业务码}-YYYYMMDD-NNNN：当日 MAX+1；唯一索引兜底并发 */
  private async nextContractNo(bizType: string): Promise<string> {
    const prefix = `HT-${this.bizCode(bizType)}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-`;
    const rows = await this.contractRepo
      .createQueryBuilder('c')
      .select('c.contract_no', 'no')
      .where('c.contract_no LIKE :p', { p: `${prefix}%` })
      .getRawMany<{ no: string }>();
    let max = 0;
    for (const r of rows) {
      const n = parseInt(r.no.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  private async getOrThrow(id: number): Promise<EcContract> {
    const c = await this.contractRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException('合同不存在');
    return c;
  }

  private async writeEvent(
    contractId: number,
    action: string,
    operator: CurrentUserPayload | null,
    detail?: Record<string, unknown>,
  ) {
    await this.eventRepo.insert({
      contractId,
      action,
      operatorId: operator?.employeeId ?? 0,
      operatorName: operator?.name ?? '系统',
      detail: detail ?? null,
      ip: null,
    });
  }

  /** 防重：同客户+房源+期间重叠的活跃合同（需规 4.2.5：相同租期；服务层前置校验，库层部分唯一索引兜底） */
  private async assertNotDuplicate(dto: {
    propertyId?: number;
    roomId?: number;
    customerName: string;
    startDate?: string | null;
    endDate?: string | null;
    excludeId?: number;
  }) {
    if (!dto.propertyId && !dto.roomId) return;
    const qb = this.contractRepo
      .createQueryBuilder('c')
      .where('c.party_b_name = :name', { name: dto.customerName })
      .andWhere('c.status IN (:...st)', {
        st: ['draft', 'pending_approval', 'pending_sign', 'signing', 'effective'],
      });
    if (dto.propertyId) qb.andWhere('c.property_id = :p', { p: dto.propertyId });
    if (dto.roomId) qb.andWhere('c.room_id = :r', { r: dto.roomId });
    if (dto.excludeId) qb.andWhere('c.id != :e', { e: dto.excludeId });
    const dup = await qb.getOne();
    if (!dup) return;
    if (dup.startDate && dup.endDate && dto.startDate && dto.endDate) {
      const overlaps = String(dto.startDate) <= String(dup.endDate) && String(dup.startDate) <= String(dto.endDate);
      if (!overlaps) return; // 期间不重叠，允许创建（BUG-009：日期条件参与判定）
      throw new BadRequestException(
        `${EC_ERRORS.DUPLICATE_CONTRACT}：${dup.contractNo}（${dup.status}，期间 ${dup.startDate}~${dup.endDate} 与新建重叠）`,
      );
    }
    throw new BadRequestException(
      `${EC_ERRORS.DUPLICATE_CONTRACT}：${dup.contractNo}（${dup.status}）`,
    );
  }

  // ---------------------------------------------------------------- 实例化（T-S2-01）

  private static readonly ACTIVE_STATUSES = [
    'draft',
    'pending_approval',
    'pending_sign',
    'signing',
    'effective',
    'changing',
  ];

  /** 阻断口径：draft 不计入（允许反复起草），其余活跃态阻断同房间新建 */
  private static readonly BLOCKING_STATUSES = [
    'pending_approval',
    'pending_sign',
    'signing',
    'effective',
    'changing',
  ];

  /** 同房间活跃租约唯一（仅 lease 且非关联链；整租无 roomId 时按 propertyId） */
  private async assertRoomExclusive(dto: {
    bizType?: string;
    roomId?: number;
    propertyId?: number;
    parentContractId?: number;
  }) {
    if (dto.bizType !== 'lease' || dto.parentContractId) return;
    if (!dto.roomId && !dto.propertyId) return;
    const where = dto.roomId
      ? { roomId: dto.roomId }
      : { propertyId: dto.propertyId, roomId: IsNull() };
    const dup = await this.contractRepo.findOne({
      where: { ...where, status: In(ContractService.BLOCKING_STATUSES) },
      order: { id: 'DESC' },
    });
    if (!dup) return;
    throw new BadRequestException(
      `${EC_ERRORS.ROOM_OCCUPIED}：${dup.contractNo}（${dup.status}），请走续签或变更`,
    );
  }

  /** 生成合同预填：房间/成交/客户聚合 + 该房间活跃合同（阻断提示） */
  async getInstantiatePrefill(roomId: number, user: CurrentUserPayload) {
    if (!this.prefill) throw new NotFoundException('预填服务不可用');
    const base = await this.prefill.buildRentalPrefill(roomId, user);
    const propertyId = (base.rentalSet?.id as number | undefined) ?? null;
    // 阻断口径按房间（D5）：整租合同（room_id 为空）只作提示，不阻断分间房间
    const active = await this.contractRepo.find({
      where: { roomId, status: In(ContractService.ACTIVE_STATUSES) },
      order: { id: 'DESC' },
      take: 10,
    });
    const propertyActive = propertyId
      ? await this.contractRepo.find({
          where: { propertyId, roomId: IsNull(), status: In(ContractService.ACTIVE_STATUSES) },
          order: { id: 'DESC' },
          take: 10,
        })
      : [];
    return {
      ...base,
      activeContracts: active.map((c) => ({
        id: c.id,
        contractNo: c.contractNo,
        status: c.status,
        isDraft: c.status === 'draft',
        startDate: c.startDate,
        endDate: c.endDate,
      })),
      propertyActiveContracts: propertyActive.map((c) => ({
        id: c.id,
        contractNo: c.contractNo,
        status: c.status,
        isDraft: c.status === 'draft',
      })),
    };
  }

  /** 身份补全：客户库检索（数据范围由 house 服务收敛） */
  async searchCustomers(keyword: string, user: CurrentUserPayload) {
    if (!this.prefill) return { list: [], total: 0 };
    return this.prefill.searchCustomers(keyword, user);
  }

  /** 选房检索（电子合同操作员无需 house:rent） */
  async searchRooms(keyword: string, user: CurrentUserPayload) {
    if (!this.prefill) return { list: [], total: 0 };
    return this.prefill.searchRooms(keyword, user);
  }

  async create(dto: CreateContractDto, user: CurrentUserPayload, options?: { skipDuplicateCheck?: boolean }) {
    const tpl = await this.templateRepo.findOne({ where: { id: dto.templateId } });
    if (!tpl) throw new NotFoundException('模板不存在');
    if (tpl.status !== 'published') {
      throw new GoneException(EC_ERRORS.TEMPLATE_NOT_PUBLISHED);
    }
    if (!tpl.pdfFileId) {
      throw new GoneException(`${EC_ERRORS.TEMPLATE_NOT_PUBLISHED}：模板缺少 PDF 底稿`);
    }
    assertDateRange(dto.startDate, dto.endDate);
    if (!options?.skipDuplicateCheck) {
      await this.assertNotDuplicate({ ...dto });
    }

    const bizType = dto.bizType ?? tpl.bizType;
    await this.assertRoomExclusive({ bizType, roomId: dto.roomId, propertyId: dto.propertyId, parentContractId: dto.parentContractId });

    // 客户信息完整性：生成合同前必须补齐姓名/手机号/证件号码（续签等内部调用不重复阻断）
    let idNo = String(dto.idNo ?? '').trim();
    if (!idNo && dto.customerId && this.prefill) {
      try {
        idNo = (await this.prefill.getCustomerIdCard(dto.customerId)) ?? '';
      } catch {
        // 客户库读取失败按缺失处理
      }
    }
    if (!options?.skipDuplicateCheck) {
      const missing: string[] = [];
      if (!String(dto.customerName ?? '').trim()) missing.push('客户姓名');
      if (!String(dto.customerPhone ?? '').trim()) missing.push('手机号');
      if (!idNo) missing.push('证件号码');
      if (missing.length) {
        throw new BadRequestException(
          `${EC_ERRORS.CONTRACT_INFO_INCOMPLETE}：请补充 ${missing.join('、')} 后再生成合同`,
        );
      }
    }

    let customerId = dto.customerId ?? null;
    if (!customerId && dto.saveCustomer && this.prefill) {
      try {
        customerId = await this.prefill.ensureCustomer(
          { name: dto.customerName, mobile: dto.customerPhone, idNo: idNo || undefined },
          user,
        );
      } catch {
        customerId = null; // 客户落库失败不阻断合同创建
      }
    }
    const file = await this.storage.fileRecord(tpl.pdfFileId);
    const title =
      dto.title?.trim() || `${tpl.name}（${dto.customerName}）`;

    const contractNo = await this.nextContractNo(bizType);
    const rendered = await this.renderInstanceFile(tpl.id, tpl.pdfFileId, {
      contractNo,
      customerName: dto.customerName,
      customerPhone: dto.customerPhone,
      idNo,
      amount: dto.amount ?? null,
      deposit: dto.deposit ?? null,
      startDate: dto.startDate ?? null,
      endDate: dto.endDate ?? null,
      roomId: dto.roomId ?? null,
      user,
    });
    const contract = await this.contractRepo.manager.transaction(async (manager) => {
      const c = await manager.save(
        manager.create(EcContract, {
          contractNo,
          title,
          bizType,
          contractType: this.deriveContractType(bizType),
          templateId: tpl.id,
          status: 'draft',
          signStatus: 'not_sent',
          propertyId: dto.propertyId ?? null,
          roomId: dto.roomId ?? null,
          customerId,
          dealId: dto.dealId ?? null,
          checkoutId: dto.checkoutId ?? null,
          parentContractId: dto.parentContractId ?? null,
          partyBName: dto.customerName,
          amount: normalizeAmount(dto.amount),
          deposit: normalizeAmount(dto.deposit),
          paymentMethod: dto.paymentMethod ?? null,
          startDate: dto.startDate ?? null,
          endDate: dto.endDate ?? null,
          remark: dto.remark ?? null,
          ownerEmployeeId: user.employeeId,
          storeId: user.storeIds?.[0] ?? 0,
          groupId: user.groupIds?.[0] ?? null,
          createdBy: user.employeeId,
        }),
      );
      // 按模板文本字段渲染实例文件；模板未配置文本字段时退回复制模板底稿
      await manager.insert(EcContractFile, {
        contractId: c.id,
        fileType: 'instance',
        fileId: rendered?.fileId ?? tpl.pdfFileId!,
        fileHash: rendered?.fileHash ?? file?.hash ?? '',
      });
      // 按模板槽位初始化参与方：tenant 槽位带出客户信息，其余待草稿期补录
      const parties = tpl.partySlots.map((slot, idx) => ({
        contractId: c.id,
        partyKey: slot,
        partyType: slot.replace(/_\d+$/, ''),
        partyName: slot.startsWith('tenant') ? dto.customerName : '',
        phone: slot.startsWith('tenant') ? dto.customerPhone : null,
        idNo: slot.startsWith('tenant') ? dto.idNo ?? null : null,
        signOrder: idx + 1,
        signStatus: 'pending',
      }));
      if (parties.length) await manager.insert(EcContractParty, parties);
      // 注意：relation（renew/change/terminate）由调用方（renew/createChange/createTerminate）显式插入，
      // 此处不按 parentContractId 自动建链（否则变更/解除协议会被误挂 renew）
      return c;
    });
    let prefillDetail: Record<string, unknown> = { sourceMode: 'manual' };
    if (dto.roomId && this.prefill) {
      try {
        const pf = await this.prefill.buildRentalPrefill(dto.roomId, user);
        prefillDetail = {
          sourceMode: 'prefill',
          prefillSources: pf.sources,
          prefillConflicts: pf.conflicts,
          roomId: dto.roomId,
          dealId: pf.suggested.dealId,
          prefillCustomerId: pf.suggested.customerId,
        };
      } catch {
        prefillDetail = { sourceMode: 'prefill', roomId: dto.roomId };
      }
    }
    await this.writeEvent(contract.id, 'create', user, {
      contractNo,
      roomId: dto.roomId ?? null,
      dealId: dto.dealId ?? null,
      customerId,
      saveCustomer: Boolean(dto.saveCustomer),
      ...prefillDetail,
    });
    return { id: contract.id, contractNo: contract.contractNo, status: 'draft' };
  }

  /** 渲染合同实例 PDF：模板存在文本字段孔位时按坐标填空，返回生成的文件登记 */
  private async renderInstanceFile(
    templateId: number,
    templatePdfFileId: number,
    input: {
      contractNo: string;
      customerName: string;
      customerPhone: string;
      idNo: string;
      amount: string | null;
      deposit: string | null;
      startDate: string | null;
      endDate: string | null;
      roomId: number | null;
      user: CurrentUserPayload;
    },
  ): Promise<{ fileId: number; fileHash: string } | null> {
    const holes = await this.holeRepo.find({ where: { templateId, holeType: 'text' } });
    if (!holes.some((h) => h.fieldKey)) return null;
    const { buffer: tplBuf } = await this.storage.load(templatePdfFileId);
    let values: Record<string, string>;
    if (this.prefill) {
      values = await this.prefill.buildTextValues({
        roomId: input.roomId,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        idNo: input.idNo,
        amount: input.amount,
        deposit: input.deposit,
        startDate: input.startDate,
        endDate: input.endDate,
        contractNo: input.contractNo,
        user: input.user,
      });
    } else {
      values = {
        contractNo: input.contractNo,
        partyBName: input.customerName ?? '',
        partyBPhone: input.customerPhone ?? '',
        partyBIdNo: input.idNo ?? '',
        monthlyRent: input.amount ?? '',
        deposit: input.deposit ?? '',
        leaseStart: input.startDate ?? '',
        leaseEnd: input.endDate ?? '',
        signDate: new Date().toISOString().slice(0, 10),
      };
    }
    const { buffer, filled } = await this.render.renderText(tplBuf, holes, values);
    if (!filled) return null;
    const saved = await this.storage.registerBuffer(
      'contract_instance',
      buffer,
      `${input.contractNo}.pdf`,
      input.user.employeeId,
    );
    return { fileId: saved.id, fileHash: saved.hash };
  }

  private deriveContractType(bizType: string): string {
    switch (bizType) {
      case 'lease':
        return 'tenant';
      case 'entrust':
        return 'landlord';
      case 'sale':
        return 'sale';
      case 'checkout':
        return 'checkout';
      default:
        return '';
    }
  }

  // ---------------------------------------------------------------- 状态流转（T-S2-02）

  async submit(id: number, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    const next = approvalEnabled() ? 'pending_approval' : 'pending_sign';
    assertTransition(c.status, next);
    await this.assertPartiesComplete(c);
    if (approvalEnabled()) {
      // 开关开：写审批中心记录（entityType='econtract'，审批人待定，result=pending）
      await this.approvalRepo.insert({
        entityType: 'econtract',
        entityId: id,
        action: 'submit',
        fromStatus: c.status,
        toStatus: next,
        operatorId: user.employeeId,
        remark: null,
        result: 'pending',
      });
    }
    await this.contractRepo.update(id, { status: next });
    await this.writeEvent(id, 'submit', user, { from: c.status, to: next });
    return { status: next };
  }

  async approve(id: number, dto: ApproveDto, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (c.status !== 'pending_approval') {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅待审批状态可审批`);
    }
    const next = dto.approved ? 'pending_sign' : 'draft';
    assertTransition(c.status, next);
    // 回写审批中心记录（开关开时存在 pending 记录；不命中无副作用）
    await this.approvalRepo.update(
      { entityType: 'econtract', entityId: id, result: 'pending' },
      {
        result: dto.approved ? 'approved' : 'rejected',
        approverId: user.employeeId,
        ...(dto.remark !== undefined ? { remark: dto.remark } : {}),
      },
    );
    await this.contractRepo.update(id, { status: next });
    await this.writeEvent(id, 'approve', user, { from: c.status, to: next, remark: dto.remark });
    return { status: next };
  }

  async void(id: number, dto: VoidDto, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (c.status === 'effective' && dto.force) {
      // spec-pm QA 裁决 D4：effective 可 force 作废（留痕留档；QA 清理/异常处置通道）
      await this.contractRepo.update(id, { status: 'voided' });
      await this.writeEvent(id, 'void', user, { reason: dto.reason, force: true, from: 'effective' });
      return { status: 'voided' };
    }
    if (!['draft', 'pending_approval', 'pending_sign'].includes(c.status)) {
      throw new GoneException(
        `${EC_ERRORS.CONTRACT_STATUS_INVALID}：当前状态不可作废（effective 合同作废需 force，建议走解除/变更流程）`,
      );
    }
    if (c.status === 'pending_sign' || dto.force) {
      const signed = await this.partyRepo.count({ where: { contractId: id, signStatus: 'signed' } });
      if (signed > 0 && !dto.force) {
        throw new BadRequestException(
          `${EC_ERRORS.CONTRACT_HAS_SIGNED}：已有 ${signed} 方签署，请确认后 force 作废`,
        );
      }
    }
    assertTransition(c.status, 'voided');
    await this.contractRepo.update(id, { status: 'voided' });
    await this.writeEvent(id, 'void', user, { reason: dto.reason, force: !!dto.force });
    return { status: 'voided' };
  }

  async archive(id: number, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    assertTransition(c.status, 'archived');
    await this.contractRepo.update(id, { archiveStatus: 'archived' });
    await this.writeEvent(id, 'archive', user, {});
    return { status: 'archived', contractStatus: c.status };
  }

  // ---------------------------------------------------------------- 续签（T-S2-05）

  async renew(id: number, dto: RenewDto, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (!['effective', 'expiring', 'expired'].includes(c.status)) {
      throw new GoneException(
        `${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅生效中/即将到期/已到期合同可续签`,
      );
    }
    assertDateRange(dto.startDate, dto.endDate);
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    if (dto.startDate < todayStr) {
      throw new BadRequestException(`${EC_ERRORS.RENEW_RANGE_INVALID}：新租期开始日期不能早于今天（${todayStr}）`);
    }
    const originalEnd = c.endDate ? String(c.endDate).slice(0, 10) : null;
    if (originalEnd && dto.startDate <= originalEnd) {
      throw new BadRequestException(`${EC_ERRORS.RENEW_RANGE_OVERLAP}：新租期开始日期须晚于原合同结束日期（${originalEnd}）`);
    }
    const leaseDays = (Date.parse(dto.endDate) - Date.parse(dto.startDate)) / 86400000;
    if (leaseDays > 365 * 20 + 5) {
      throw new BadRequestException(`${EC_ERRORS.RENEW_RANGE_INVALID}：单份租赁合同租期不得超过 20 年，请调整结束日期`);
    }
    const parties = await this.partyRepo.find({ where: { contractId: id } });
    const tenant = parties.find((p) => String(p.partyKey).startsWith('tenant'));
    const created = await this.create(
      {
        templateId: dto.templateId ?? c.templateId,
        title: `${c.title}（续签）`,
        customerName: dto.customerName ?? c.partyBName ?? tenant?.partyName ?? '客户',
        customerPhone: dto.customerPhone ?? tenant?.phone ?? '13800000000',
        idNo: tenant?.idNo ?? undefined,
        propertyId: c.propertyId ?? undefined,
        roomId: c.roomId ?? undefined,
        parentContractId: c.id,
        amount: dto.amount ?? (c.amount ? String(c.amount) : undefined),
        deposit: dto.deposit ?? (c.deposit ? String(c.deposit) : undefined),
        paymentMethod: c.paymentMethod ?? undefined,
        startDate: dto.startDate,
        endDate: dto.endDate,
      },
      user,
      { skipDuplicateCheck: true },
    );
    // 续签链由本方法显式插入（create 不再自动建链）
    await this.relationRepo.insert({
      contractId: c.id,
      relationType: 'renew',
      relatedId: created.id,
    });
    await this.writeEvent(c.id, 'renew', user, { newContractId: created.id, newContractNo: created.contractNo });
    return created;
  }

  // ---------------------------------------------------------------- 台账查询（T-S2-04）

  async findAll(query: Record<string, any>, user: CurrentUserPayload) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const qb = this.contractRepo.createQueryBuilder('c');
    if (query.keyword) {
      qb.andWhere(
        new Brackets((w) => {
          w.where('c.contract_no LIKE :kw', { kw: `%${query.keyword}%` })
            .orWhere('c.title LIKE :kw', { kw: `%${query.keyword}%` })
            .orWhere('c.party_b_name LIKE :kw', { kw: `%${query.keyword}%` });
        }),
      );
    }
    if (query.status) qb.andWhere('c.status = :st', { st: query.status });
    if (query.bizType) qb.andWhere('c.biz_type = :bt', { bt: query.bizType });
    if (query.contractType) qb.andWhere('c.contract_type = :ct', { ct: query.contractType });
    if (query.templateId) qb.andWhere('c.template_id = :t', { t: query.templateId });
    if (query.startDate) qb.andWhere('c.start_date >= :sd', { sd: query.startDate });
    if (query.endDate) qb.andWhere('c.end_date <= :ed', { ed: query.endDate });
    if (query.dueWithinDays) {
      const until = new Date();
      until.setDate(until.getDate() + Number(query.dueWithinDays));
      qb.andWhere('c.end_date <= :until', { until: until.toISOString().slice(0, 10) });
      qb.andWhere('c.status IN (:...st)', { st: ['effective', 'expiring'] });
    }
    applyDataScope(qb, user, 'c', {
      ownerField: 'owner_employee_id',
      storeField: 'store_id',
      groupField: 'group_id',
    });
    qb.orderBy('c.id', 'DESC').skip((page - 1) * pageSize).take(pageSize);
    const [list, total] = await qb.getManyAndCount();

    // BUG-001 修复：列表联表字段批量映射（只读批量查询，跨模块映射与统计模块同类仲裁先例一致）
    const empIds = [...new Set(list.map((c) => c.ownerEmployeeId))];
    const storeIds = [...new Set(list.map((c) => c.storeId))];
    const tplIds = [...new Set(list.map((c) => c.templateId))];
    const cids = list.map((c) => c.id);
    const [empsRaw, storesRaw, tpls, tenantParties] = await Promise.all([
      empIds.length
        ? this.employeeRepo.query('SELECT id, name FROM sys_employee WHERE id = ANY($1)', [empIds])
        : [],
      storeIds.length
        ? this.storeRepo.query('SELECT id, name FROM sys_store WHERE id = ANY($1)', [storeIds])
        : [],
      tplIds.length ? this.templateRepo.find({ where: { id: In(tplIds) } }) : Promise.resolve([]),
      cids.length
        ? this.partyRepo.find({ where: { contractId: In(cids), partyKey: 'tenant_1' } })
        : Promise.resolve([]),
    ]);
    const empRows = empsRaw as Array<{ id: string; name: string }>;
    const storeRows = storesRaw as Array<{ id: string; name: string }>;
    const empName = new Map(empRows.map((e) => [Number(e.id), e.name] as [number, string]));
    const storeName = new Map(storeRows.map((t) => [Number(t.id), t.name] as [number, string]));
    const tplName = new Map(tpls.map((t) => [t.id, t.name] as [number, string]));
    const maskPhone = (raw: string | null) =>
      raw ? `${raw.slice(0, 3)}****${raw.slice(-4)}` : null;
    const tenantPhone = new Map(tenantParties.map((p) => [Number(p.contractId), maskPhone(p.phone)] as [number, string | null]));

    return {
      list: list.map((c) => ({
        ...this.toListitem(c),
        templateName: tplName.get(c.templateId) ?? null,
        ownerName: empName.get(c.ownerEmployeeId) ?? null,
        storeName: storeName.get(c.storeId) ?? null,
        partyBPhone: tenantPhone.get(c.id) ?? null,
      })),
      total,
      page,
      pageSize,
    };
  }

  private toListitem(c: EcContract) {
    const today = new Date().toISOString().slice(0, 10);
    const daysToDue = c.endDate
      ? Math.ceil((new Date(String(c.endDate)).getTime() - new Date(today).getTime()) / 86400000)
      : null;
    return {
      id: c.id,
      contractNo: c.contractNo,
      title: c.title,
      bizType: c.bizType,
      contractType: c.contractType,
      templateId: c.templateId,
      partyBName: c.partyBName,
      partyBPhone: null,
      amount: c.amount,
      deposit: c.deposit,
      startDate: c.startDate,
      endDate: c.endDate,
      status: c.status,
      signStatus: c.signStatus,
      signChannel: c.signChannel,
      daysToDue,
      ownerEmployeeId: c.ownerEmployeeId,
      storeId: c.storeId,
      archiveStatus: c.archiveStatus,
      renewFlag: c.renewFlag,
      updatedAt: c.updatedAt,
    };
  }

  async findOne(id: number, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    const parties = await this.partyRepo.find({
      where: { contractId: id },
      order: { signOrder: 'ASC' },
    });
    const files = await this.fileRepo.find({ where: { contractId: id } });
    const current = files
      .filter((f) => ['instance', 'signed', 'paper'].includes(f.fileType))
      .sort((a, b) => b.id - a.id);
    const pick = (type: string) => {
      const f = current.find((x) => x.fileType === type);
      return f ? { fileId: f.fileId, hash: f.fileHash } : null;
    };
    let parentContractNo: string | null = null;
    if (c.parentContractId) {
      const p = await this.contractRepo.findOne({ where: { id: c.parentContractId } });
      parentContractNo = p?.contractNo ?? null;
    }
    const renewChildren = await this.relationRepo.find({
      where: { contractId: id, relationType: 'renew' },
    });
    const childNos: { contractNo: string; status: string }[] = [];
    for (const rel of renewChildren) {
      const child = await this.contractRepo.findOne({ where: { id: rel.relatedId } });
      if (child) childNos.push({ contractNo: child.contractNo, status: child.status });
    }
    const eventsCount = await this.eventRepo.count({ where: { contractId: id } });
    return {
      ...this.toListitem(c),
      remark: c.remark,
      effectiveDate: c.effectiveDate,
      parentContractId: c.parentContractId,
      parentContractNo,
      renewChildren: childNos,
      eventsCount,
      currentTaskId: null,
      parties: parties.map((p) => ({
        id: p.id,
        partyKey: p.partyKey,
        partyType: p.partyType,
        partyName: p.partyName,
        phone: p.phone ? `${String(p.phone).slice(0, 3)}****${String(p.phone).slice(-4)}` : null,
        idNo: p.idNo ? `${String(p.idNo).slice(0, 4)}**********${String(p.idNo).slice(-2)}` : null,
        signOrder: p.signOrder,
        signStatus: p.signStatus,
        signedAt: p.signedAt,
        declineReason: p.declineReason,
      })),
      files: { instance: pick('instance'), signed: pick('signed'), paper: pick('paper') },
    };
  }

  // ---------------------------------------------------------------- 参与方维护

  async saveParties(id: number, dto: SavePartiesDto, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (c.status !== 'draft') {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅草稿可维护参与方`);
    }
    const tpl = await this.templateRepo.findOne({ where: { id: c.templateId } });
    const slots = tpl?.partySlots ?? [];
    for (const p of dto.parties) {
      if (!slots.includes(p.partyKey)) {
        throw new BadRequestException(`${EC_ERRORS.HOLE_INVALID}：槽位 ${p.partyKey} 不在模板槽位清单`);
      }
    }
    await this.partyRepo.manager.transaction(async (manager) => {
      await manager.delete(EcContractParty, { contractId: id });
      await manager.insert(
        EcContractParty,
        dto.parties.map((p) => ({
          contractId: id,
          partyKey: p.partyKey,
          partyType: p.partyType,
          partyName: p.partyName,
          phone: p.phone ?? null,
          idNo: p.idNo ?? null,
          signOrder: p.signOrder,
          signStatus: 'pending',
        })),
      );
    });
    await this.writeEvent(id, 'save-parties', user, { count: dto.parties.length });
    return { count: dto.parties.length };
  }

  private async assertPartiesComplete(c: EcContract) {
    const tpl = await this.templateRepo.findOne({ where: { id: c.templateId } });
    const parties = await this.partyRepo.find({ where: { contractId: c.id } });
    const missing: string[] = [];
    for (const slot of tpl?.partySlots ?? []) {
      if (slot === 'self_company') continue;
      const p = parties.find((x) => x.partyKey === slot);
      if (!p || !p.partyName || !p.phone) missing.push(slot);
    }
    if (missing.length) {
      throw new BadRequestException(
        `${EC_ERRORS.PARTY_INCOMPLETE}：${missing.join('、')} 缺少姓名或手机号`,
      );
    }
  }

  // ---------------------------------------------------------------- 草稿编辑 / 事件 / 文件 / 导出 / 看板

  async update(id: number, dto: UpdateContractDto, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (c.status !== 'draft') {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅草稿可编辑`);
    }
    assertDateRange(dto.startDate ?? c.startDate, dto.endDate ?? c.endDate);
    if (dto.propertyId !== undefined || dto.roomId !== undefined) {
      await this.assertNotDuplicate({
        propertyId: dto.propertyId ?? c.propertyId ?? undefined,
        roomId: dto.roomId ?? c.roomId ?? undefined,
        customerName: c.partyBName ?? '',
        excludeId: id,
      });
    }
    await this.contractRepo.update(id, {
      ...(dto.title ? { title: dto.title } : {}),
      ...(dto.amount !== undefined ? { amount: normalizeAmount(dto.amount) } : {}),
      ...(dto.deposit !== undefined ? { deposit: normalizeAmount(dto.deposit) } : {}),
      ...(dto.paymentMethod !== undefined ? { paymentMethod: dto.paymentMethod } : {}),
      ...(dto.startDate !== undefined ? { startDate: dto.startDate } : {}),
      ...(dto.endDate !== undefined ? { endDate: dto.endDate } : {}),
      ...(dto.remark !== undefined ? { remark: dto.remark } : {}),
      ...(dto.propertyId !== undefined ? { propertyId: dto.propertyId } : {}),
      ...(dto.roomId !== undefined ? { roomId: dto.roomId } : {}),
    });
    await this.writeEvent(id, 'update', user, {});
    return { id };
  }

  async events(id: number) {
    await this.getOrThrow(id);
    const list = await this.eventRepo.find({
      where: { contractId: id },
      order: { id: 'DESC' },
      take: 200,
    });
    return {
      list: list.map((e) => ({
        id: e.id,
        action: e.action,
        operatorName: e.operatorName,
        detail: e.detail,
        ip: e.ip,
        createdAt: e.createdAt,
      })),
      total: list.length,
      page: 1,
      pageSize: 200,
    };
  }

  /** 合同 PDF：type=signed→paper→instance 兜底；watermark=0 需 downloadOriginal 权限 */
  async getFile(
    id: number,
    type: string | undefined,
    watermark: boolean,
    user: CurrentUserPayload,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const c = await this.getOrThrow(id);
    if (watermark === false) {
      const perms = user.permissions || [];
      if (!perms.includes('*') && !perms.includes('econtract:contract:downloadOriginal')) {
        throw new ForbiddenException('缺少下载无水印原件权限');
      }
    }
    const files = await this.fileRepo.find({ where: { contractId: id } });
    const want = type || (files.some((f) => f.fileType === 'signed') ? 'signed' : 'instance');
    const f = files.filter((x) => x.fileType === want).sort((a, b) => b.id - a.id)[0];
    if (!f) throw new NotFoundException(`无 ${want} 类型文件`);
    const { record, buffer } = await this.storage.load(f.fileId);
    const out = watermark
      ? await withWatermark(buffer, watermarkLines('E-CONTRACT', c.contractNo))
      : buffer;
    void record;
    return { buffer: out, fileName: `${c.contractNo}.pdf` };
  }

  async exportCsv(query: Record<string, any>, user: CurrentUserPayload): Promise<string> {
    const qb = this.contractRepo.createQueryBuilder('c');
    if (query.keyword) {
      qb.andWhere(
        new Brackets((w) => {
          w.where('c.contract_no LIKE :kw', { kw: `%${query.keyword}%` })
            .orWhere('c.title LIKE :kw', { kw: `%${query.keyword}%` })
            .orWhere('c.party_b_name LIKE :kw', { kw: `%${query.keyword}%` });
        }),
      );
    }
    if (query.status) qb.andWhere('c.status = :st', { st: query.status });
    if (query.bizType) qb.andWhere('c.biz_type = :bt', { bt: query.bizType });
    if (query.startDate) qb.andWhere('c.start_date >= :sd', { sd: query.startDate });
    if (query.endDate) qb.andWhere('c.end_date <= :ed', { ed: query.endDate });
    applyDataScope(qb, user, 'c', {
      ownerField: 'owner_employee_id',
      storeField: 'store_id',
      groupField: 'group_id',
    });
    qb.orderBy('c.id', 'DESC').take(EXPORT_MAX_ROWS + 1);
    const list = await qb.getMany();
    if (list.length > EXPORT_MAX_ROWS) {
      throw new BadRequestException(EC_ERRORS.EXPORT_TOO_LARGE);
    }
    const header = ['合同编号', '名称', '业务类型', '客户', '金额', '押金', '开始日期', '结束日期', '状态', '签署状态', '渠道'];
    const rows = list.map((c) => [
      c.contractNo,
      c.title,
      c.bizType,
      c.partyBName ?? '',
      c.amount ?? '',
      c.deposit ?? '',
      c.startDate ?? '',
      c.endDate ?? '',
      c.status,
      c.signStatus,
      c.signChannel,
    ]);
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  }

  // ---------------------------------------------------------------- 验签 + 纸质通道（[B] FR-SIGN-11/12）

  async verify(id: number, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    const checks: { name: string; pass: boolean; expected?: string; actual?: string }[] = [];
    const files = await this.fileRepo.find({ where: { contractId: id, fileType: 'signed' } });
    const latestSigned = files.sort((a, b) => b.id - a.id)[0];
    if (!latestSigned) {
      checks.push({ name: '存在已签署 PDF', pass: false });
    } else {
      try {
        const { record, buffer } = await this.storage.load(latestSigned.fileId);
        const sha = createHash('sha256').update(buffer).digest('hex');
        checks.push({
          name: 'DB 记录哈希一致',
          pass: sha === latestSigned.fileHash,
          expected: latestSigned.fileHash,
          actual: sha,
        });
        void record;
      } catch {
        checks.push({ name: 'signed.pdf 可读', pass: false });
      }
    }
    const offline = await this.evidence.verifyOffline(c.contractNo);
    checks.push(...offline.checks);
    const result = checks.every((x) => x.pass) ? 'pass' : 'fail';
    if (result === 'fail') {
      // BUG-010 修复：验签失败 checks 呈现错误码前缀并站内告警合同管理员（owner 侧管理员无独立账号，告警发起人=店长口径）
      for (const c of checks) {
        if (!c.pass) c.name = `[EC_EVIDENCE_BROKEN] ${c.name}`;
      }
      await this.notification?.notify({
        recipientEmployeeId: c.ownerEmployeeId,
        type: 'sign_declined',
        title: `验签失败告警：合同 ${c.contractNo} 存证包校验未通过`,
        content: `失败项：${checks.filter((x) => !x.pass).map((x) => x.name).join('；')}，请立即核查存证目录`,
        link: '/econtract/contract',
      });
    }
    await this.verifyRepo.insert({ contractId: id, result, checks, verifiedBy: user.employeeId });
    return { result, checks, verifiedAt: new Date().toISOString() };
  }

  /** 纸质通道：扫描件上传 → 审批（固定走审批中心）→ effective（sign_channel=paper） */
  async paperSign(id: number, scanFileId: number, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (c.status !== 'pending_sign') {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅待签署合同可登记纸质签署（当前 ${c.status}）`);
    }
    const file = await this.storage.load(scanFileId);
    await this.fileRepo.insert({
      contractId: id,
      fileType: 'paper',
      fileId: scanFileId,
      fileHash: createHash('sha256').update(file.buffer).digest('hex'),
    });
    await this.approvalRepo.insert({
      entityType: 'econtract_paper',
      entityId: id,
      action: 'paper-sign',
      fromStatus: c.status,
      toStatus: 'effective',
      operatorId: user.employeeId,
      remark: '纸质签署登记',
      result: 'pending',
    });
    await this.writeEvent(id, 'paper-sign-submit', user, { scanFileId });
    return { status: c.status, approval: 'pending' };
  }

  /** 纸质审批通过端点（spec-pm QA 裁决 D1=a）：校验 pending 审批记录 → 通过 → complete */
  async paperSignApprove(id: number, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (c.status !== 'pending_sign') {
      throw new GoneException(
        `${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅待签署合同可完成纸质审批（当前 ${c.status}）`,
      );
    }
    const pending = await this.approvalRepo.findOne({
      where: { entityType: 'econtract_paper', entityId: id, result: 'pending' },
    });
    if (!pending) {
      throw new GoneException('未找到待审批的纸质签署登记记录');
    }
    await this.approvalRepo.update(pending.id, {
      result: 'approved',
      approverId: user.employeeId,
    });
    return this.paperSignComplete(id, user);
  }

  /** 纸质审批通过回调（审批中心确认后调用）：paper → effective */
  async paperSignComplete(id: number, user: CurrentUserPayload) {
    const c = await this.getOrThrow(id);
    if (c.status !== 'pending_sign') {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：当前状态不可完成纸质签署`);
    }
    assertTransition(c.status, 'effective');
    const paper = (await this.fileRepo.find({ where: { contractId: id, fileType: 'paper' } }))
      .sort((a, b) => b.id - a.id)[0];
    if (paper) {
      await this.evidence.ensureInstanceCopy(
        c.contractNo,
        (await this.storage.load(paper.fileId)).buffer,
      );
    }
    await this.evidence.appendAction({
      contractNo: c.contractNo,
      action: 'paper-signed',
      fileHash: paper?.fileHash,
    });
    await this.contractRepo.update(id, {
      status: 'effective',
      signStatus: 'completed',
      signChannel: 'paper',
      effectiveDate: new Date().toISOString().slice(0, 10),
      evidenceStatus: 'generated',
    });
    await this.writeEvent(id, 'paper-sign-complete', user, {});
    return { status: 'effective', signChannel: 'paper' };
  }

  // ---------------------------------------------------------------- 变更/解除（BK-06，C-09，spec-architect F1a/F2）

  /** 行锁 CAS（F2）：仅 effective 可发起派生操作；返回 false=状态不符。
   *  注意：TypeORM pg 驱动 raw query 返回 [rows, rowCount]，取首元素判行 */
  private async casEffectiveToChanging(contractId: number, manager: any): Promise<boolean> {
    const result = await manager.query(
      `UPDATE ec_contract SET status='changing', "updatedAt"=now()
       WHERE id=$1 AND status='effective' RETURNING id`,
      [contractId],
    );
    const rows = Array.isArray(result) ? result[0] : result;
    return Array.isArray(rows) && rows.length === 1;
  }

  /** supplement 模板校验（F4） */
  private async assertSupplementTemplate(templateId: number) {
    const tpl = await this.templateRepo.findOne({ where: { id: templateId } });
    if (!tpl) throw new NotFoundException('模板不存在');
    if (tpl.bizType !== 'supplement') {
      throw new GoneException(
        `${EC_ERRORS.TEMPLATE_NOT_PUBLISHED}：变更/解除仅允许使用补充协议（supplement）模板`,
      );
    }
    if (tpl.status !== 'published' || !tpl.pdfFileId) {
      throw new GoneException(EC_ERRORS.TEMPLATE_NOT_PUBLISHED);
    }
    return tpl;
  }

  /** 发起变更：CAS changing + 协议合同（relation 'change'），新要素写协议、effective 时同步回原合同 */
  async createChange(id: number, dto: ChangeDto, user: CurrentUserPayload) {
    const origin = await this.getOrThrow(id);
    await this.assertSupplementTemplate(dto.templateId);
    assertDateRange(dto.startDate ?? origin.startDate, dto.endDate ?? origin.endDate);

    const protocol = await this.contractRepo.manager.transaction(async (manager) => {
      const ok = await this.casEffectiveToChanging(id, manager);
      if (!ok) {
        throw new GoneException(
          `${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅生效中合同可发起变更（当前可能已 changing/已解除）`,
        );
      }
      const created = await this.create(
        {
          templateId: dto.templateId,
          title: `${origin.title}（变更协议）`,
          bizType: 'supplement',
          customerName: origin.partyBName ?? '客户',
          customerPhone: '13800000000',
          parentContractId: id,
          amount: dto.amount ?? origin.amount?.toString(),
          deposit: dto.deposit ?? origin.deposit?.toString(),
          paymentMethod: dto.paymentMethod ?? origin.paymentMethod ?? undefined,
          startDate: dto.startDate ?? origin.startDate ?? undefined,
          endDate: dto.endDate ?? origin.endDate ?? undefined,
          remark: dto.remark ?? null,
        },
        user,
        { skipDuplicateCheck: true },
      );
      // create 内部嵌套事务与外层同 manager 体系；协议创建后补 relation 与要素留痕
      await manager.insert(EcContractRelation, {
        contractId: id,
        relationType: 'change',
        relatedId: created.id,
      });
      await manager.insert(EcContractEvent, {
        contractId: id,
        action: 'change-start',
        operatorId: user.employeeId,
        operatorName: user.name ?? '系统',
        detail: { protocolId: created.id, protocolNo: created.contractNo, reason: dto.reason, newValues: { amount: dto.amount, deposit: dto.deposit, startDate: dto.startDate, endDate: dto.endDate, paymentMethod: dto.paymentMethod } },
        ip: null,
      });
      return created;
    });
    return protocol;
  }

  /** 发起解除：CAS changing + 解除协议（relation 'terminate'，结算要素留痕） */
  async createTerminate(id: number, dto: TerminateDto, user: CurrentUserPayload) {
    const origin = await this.getOrThrow(id);
    await this.assertSupplementTemplate(dto.templateId);

    const protocol = await this.contractRepo.manager.transaction(async (manager) => {
      const ok = await this.casEffectiveToChanging(id, manager);
      if (!ok) {
        throw new GoneException(
          `${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅生效中合同可发起解除（当前可能已 changing/已解除）`,
        );
      }
      const created = await this.create(
        {
          templateId: dto.templateId,
          title: `${origin.title}（解除协议）`,
          bizType: 'supplement',
          customerName: origin.partyBName ?? '客户',
          customerPhone: '13800000000',
          parentContractId: id,
          remark: `解除日 ${dto.terminateDate}，结算金额 ${dto.settleAmount} 元。原因：${dto.reason}`,
        },
        user,
        { skipDuplicateCheck: true },
      );
      await manager.insert(EcContractRelation, {
        contractId: id,
        relationType: 'terminate',
        relatedId: created.id,
      });
      await manager.insert(EcContractEvent, {
        contractId: id,
        action: 'terminate-start',
        operatorId: user.employeeId,
        operatorName: user.name ?? '系统',
        detail: { protocolId: created.id, protocolNo: created.contractNo, terminateDate: dto.terminateDate, settleAmount: dto.settleAmount, reason: dto.reason },
        ip: null,
      });
      return created;
    });
    return protocol;
  }

  /** 撤销变更/解除（F2 唯一出口）：changing→effective + 协议作废（有签署方需 force） */
  async cancelRelation(id: number, relationId: number, force: boolean | undefined, user: CurrentUserPayload) {
    const rel = await this.relationRepo.findOne({ where: { id: relationId } });
    if (!rel || Number(rel.contractId) !== Number(id)) throw new NotFoundException('关联记录不存在');
    if (!['change', 'terminate'].includes(rel.relationType)) {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：该关联不可撤销`);
    }
    const origin = await this.getOrThrow(id);
    if (origin.status !== 'changing') {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：原合同不在变更中`);
    }
    const protocol = await this.contractRepo.findOne({ where: { id: rel.relatedId } });
    if (!protocol) throw new NotFoundException('协议合同不存在');
    const signedCount = await this.partyRepo.count({
      where: { contractId: protocol.id, signStatus: 'signed' },
    });
    if (signedCount > 0 && !force) {
      throw new BadRequestException(
        `${EC_ERRORS.CONTRACT_HAS_SIGNED}：协议已有 ${signedCount} 方签署，撤销将作废协议，请 force 确认`,
      );
    }
    await this.contractRepo.manager.transaction(async (manager) => {
      const raw = await manager.query(
        `UPDATE ec_contract SET status='effective', "updatedAt"=now()
         WHERE id=$1 AND status='changing' RETURNING id`,
        [id],
      );
      const casRows = Array.isArray(raw) ? raw[0] : raw;
      if (!Array.isArray(casRows) || casRows.length !== 1) {
        throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：状态并发变更，撤销失败`);
      }
      if (['draft', 'pending_sign'].includes(protocol.status)) {
        await manager.update(EcContract, protocol.id, { status: 'voided' });
      } else if (protocol.status !== 'voided') {
        throw new GoneException(
          `${EC_ERRORS.CONTRACT_STATUS_INVALID}：协议状态 ${protocol.status} 不可作废，无法撤销`,
        );
      }
      await manager.insert(EcContractEvent, {
        contractId: id,
        action: rel.relationType === 'change' ? 'change-cancel' : 'terminate-cancel',
        operatorId: user.employeeId,
        operatorName: user.name ?? '系统',
        detail: { protocolId: protocol.id, protocolNo: protocol.contractNo, force: !!force },
        ip: null,
      });
    });
    return { status: 'effective', protocolNo: protocol.contractNo, protocolStatus: 'voided' };
  }

  /** 关联链列表（C-09） */
  async relations(id: number) {
    await this.getOrThrow(id);
    const rels = await this.relationRepo.find({ where: { contractId: id } });
    const out: Array<Record<string, unknown>> = [];
    for (const r of rels) {
      const child = await this.contractRepo.findOne({ where: { id: r.relatedId } });
      out.push({
        relationId: r.id,
        relationType: r.relationType,
        relatedId: r.relatedId,
        relatedNo: child?.contractNo ?? null,
        relatedStatus: child?.status ?? null,
        createdAt: r.createdAt,
      });
    }
    return { list: out, total: out.length };
  }

  /**
   * 协议 effective 回写（SignService.submitSign 事务内调用，F1a）：
   * 行锁原合同，按 relationType 二次校验后回写；change 同步要素；terminate 回写 checkout 列。
   * manager=submitSign 事务 manager（禁止裸 SQL 之外的连接）。
   */
  async applyProtocolEffect(protocolId: number, manager: any): Promise<void> {
    const protocol = await manager.findOne(EcContract, { where: { id: protocolId } });
    if (!protocol || !protocol.parentContractId) return;
    // 按 relationType 过滤（防 renew 等其他关系误命中；取唯一 change/terminate 链）
    const rel = await manager.findOne(EcContractRelation, {
      where: {
        contractId: protocol.parentContractId,
        relatedId: protocolId,
        relationType: In(['change', 'terminate']),
      },
    });
    if (!rel || !['change', 'terminate'].includes(rel.relationType)) return;

    const origin = await manager.findOne(EcContract, {
      where: { id: protocol.parentContractId },
    });
    if (!origin) return;
    // 行锁原合同，二次校验 changing 在场（F2 幂等防乱序）
    await manager.query('SELECT id FROM ec_contract WHERE id = $1 FOR UPDATE', [origin.id]);
    if (origin.status !== 'changing') {
      throw new GoneException(
        `${EC_ERRORS.CONTRACT_STATUS_INVALID}：原合同状态 ${origin.status} 与协议生效回写不符`,
      );
    }

    if (rel.relationType === 'change') {
      // 变更要素同步覆盖原合同（event 留痕前后值）
      const before = {
        amount: origin.amount,
        deposit: origin.deposit,
        paymentMethod: origin.paymentMethod,
        startDate: origin.startDate,
        endDate: origin.endDate,
      };
      await manager.update(EcContract, origin.id, {
        status: 'effective',
        amount: protocol.amount ?? origin.amount,
        deposit: protocol.deposit ?? origin.deposit,
        paymentMethod: protocol.paymentMethod ?? origin.paymentMethod,
        startDate: protocol.startDate ?? origin.startDate,
        endDate: protocol.endDate ?? origin.endDate,
      });
      await manager.insert(EcContractEvent, {
        contractId: origin.id,
        action: 'change-complete',
        operatorId: 0,
        operatorName: '系统',
        detail: { protocolId, protocolNo: protocol.contractNo, before, after: { amount: protocol.amount, deposit: protocol.deposit, paymentMethod: protocol.paymentMethod, startDate: protocol.startDate, endDate: protocol.endDate } },
        ip: null,
      });
    } else {
      await manager.update(EcContract, origin.id, { status: 'terminated' });
      // F3：解除协议回写退租单联动列（原子零延迟，仅当原合同关联退租单）
      if (origin.checkoutId) {
        await manager.query('UPDATE house_checkout SET econtract_id=$1 WHERE id=$2', [
          protocolId,
          origin.checkoutId,
        ]);
      }
      await manager.insert(EcContractEvent, {
        contractId: origin.id,
        action: 'terminate-complete',
        operatorId: 0,
        operatorName: '系统',
        detail: { protocolId, protocolNo: protocol.contractNo, settleInfo: protocol.remark },
        ip: null,
      });
    }
  }

  /** 解除完成的财务/发起人通知（submitSign 事务外调用，F3：通知留痕不生成账单） */
  async notifyProtocolEffect(protocolId: number): Promise<void> {
    const protocol = await this.contractRepo.findOne({ where: { id: protocolId } });
    if (!protocol || !protocol.parentContractId) return;
    const rel = await this.relationRepo.findOne({
      where: { contractId: protocol.parentContractId, relatedId: protocolId },
    });
    if (!rel) return;
    const origin = await this.contractRepo.findOne({ where: { id: protocol.parentContractId } });
    if (!origin) return;
    if (rel.relationType === 'change') {
      await this.notification?.onSignEvent(origin.id, 'completed', origin.ownerEmployeeId, origin.contractNo);
    } else {
      await this.notification?.protocolTerminated(origin, protocol);
    }
  }

  // ---------------------------------------------------------------- 看板（FR-CT-12）
  async dashboard(user: CurrentUserPayload) {
    const base = () => {
      const qb = this.contractRepo.createQueryBuilder('c');
      applyDataScope(qb, user, 'c', {
        ownerField: 'owner_employee_id',
        storeField: 'store_id',
        groupField: 'group_id',
      });
      return qb;
    };
    const today = new Date().toISOString().slice(0, 10);
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 60);
    const dueUntil = dueDate.toISOString().slice(0, 10);

    const count = async (where: (qb: any) => void) => {
      const qb = base();
      where(qb);
      const r = await qb.select('COUNT(1)', 'cnt').getRawOne<{ cnt: string }>();
      return Number(r?.cnt ?? 0);
    };
    const byType = async (types: string[]) => ({
      pendingSign: await count((qb) =>
        qb.where('c.status IN (:...s) AND c.contract_type IN (:...t)', {
          s: ['pending_sign', 'signing'],
          t: types,
        }),
      ),
      active: await count((qb) =>
        qb.where("c.status = 'effective' AND (c.end_date IS NULL OR c.end_date >= :today)", {
          today,
          t: types,
        }).andWhere('c.contract_type IN (:...t)', { t: types }),
      ),
      expiring: await count((qb) =>
        qb.where("c.status IN ('effective','expiring') AND c.end_date BETWEEN :today AND :until", {
          today,
          until: dueUntil,
        }).andWhere('c.contract_type IN (:...t)', { t: types }),
      ),
      expired: await count((qb) =>
        qb.where("c.status IN ('expired','expiring') AND c.end_date < :today AND c.renew_flag = false AND c.archive_status = 'none'", {
          today,
        }).andWhere('c.contract_type IN (:...t)', { t: types }),
      ),
    });
    return {
      pendingSign: await count((qb) => qb.where('c.status IN (:...s)', { s: ['pending_sign', 'signing'] })),
      active: await count((qb) =>
        qb.where("c.status = 'effective' AND (c.end_date IS NULL OR c.end_date >= :today)", { today }),
      ),
      expiring: await count((qb) =>
        qb.where("c.status IN ('effective','expiring') AND c.end_date BETWEEN :today AND :until", { today, until: dueUntil }),
      ),
      expiredDue: await count((qb) =>
        qb.where("c.status IN ('expired','expiring') AND c.end_date < :today AND c.renew_flag = false AND c.archive_status = 'none'", { today }),
      ),
      byTab: {
        tenant: await byType(['tenant']),
        landlord: await byType(['landlord']),
      },
    };
  }
}
