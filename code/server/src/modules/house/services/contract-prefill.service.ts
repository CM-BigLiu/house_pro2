import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, IsNull, Repository } from 'typeorm';
import { RentalSet } from '../entities/rental-set.entity';
import { RentalRoom } from '../entities/rental-room.entity';
import { Deal } from '../entities/deal.entity';
import { Customer } from '../entities/customer.entity';
import { Employee } from '../../system/entities/employee.entity';
import { applyDataScope } from '../../../common/data-scope/data-scope.util';
import { CurrentUserPayload } from '../../../common/decorators/current-user.decorator';

export interface ContractPrefillResult {
  room: Record<string, unknown> | null;
  rentalSet: Record<string, unknown> | null;
  deal: Record<string, unknown> | null;
  customer: Record<string, unknown> | null;
  /** 客户证件号原文（生成合同填空用；缺失时前端要求补齐） */
  idNo: string | null;
  /** 缺失的客户必填项中文标签（姓名/手机号/证件号码） */
  missingFields: string[];
  suggested: {
    title: string;
    customerName: string;
    customerPhone: string;
    idNo: string | null;
    idNoMasked: string | null;
    amount: string | null;
    deposit: string | null;
    startDate: string | null;
    endDate: string | null;
    propertyId: number | null;
    roomId: number | null;
    dealId: number | null;
    customerId: number | null;
  };
  sources: Record<string, string>;
  conflicts: Array<{ field: string; preferred: string; fallback: string; message: string }>;
  canSaveCustomer: boolean;
}

/** 生成合同的业务预填（house 域）：房间 → 成交单 → 客户库逐级取数，冲突不静默 */
@Injectable()
export class ContractPrefillService {
  constructor(
    @InjectRepository(RentalSet)
    private readonly setRepo: Repository<RentalSet>,
    @InjectRepository(RentalRoom)
    private readonly roomRepo: Repository<RentalRoom>,
    @InjectRepository(Deal)
    private readonly dealRepo: Repository<Deal>,
    @InjectRepository(Customer)
    private readonly customerRepo: Repository<Customer>,
  ) {}

  private static maskIdNo(idNo?: string | null): string | null {
    const value = String(idNo || '').trim();
    if (!value) return null;
    return value.length <= 4 ? `****${value}` : `****${value.slice(-4)}`;
  }

  private static money(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(2) : null;
  }

  private static date(value: unknown): string | null {
    if (!value) return null;
    const s = String(value);
    return s.length >= 10 ? s.slice(0, 10) : s;
  }

  private async findScopedSet(id: number, user: CurrentUserPayload): Promise<RentalSet> {
    const qb = this.setRepo
      .createQueryBuilder('rs')
      .leftJoinAndSelect('rs.rooms', 'rooms')
      .leftJoinAndSelect('rs.community', 'community')
      .where('rs.id = :id', { id });
    applyDataScope(qb, user, 'rs', { ownerField: 'creatorId', groupField: 'groupId' });
    const set = await qb.getOne();
    if (!set) throw new ForbiddenException('无权查看该房源或记录不存在');
    return set;
  }

  private async findLatestDeal(roomId: number, setId: number, setBizType?: string): Promise<Deal | null> {
    const active = In(['active', 'termination_pending']);
    const roomDeal = await this.dealRepo.findOne({
      where: { bizType: 'rent', roomId, status: active },
      order: { signedAt: 'DESC', id: 'DESC' },
    });
    if (roomDeal) return roomDeal;
    // 仅整租房源才回退到房源维度（room_id 为空），避免分间房间误取其他房间的成交单
    if (setBizType !== 'entire') return null;
    return this.dealRepo.findOne({
      where: { bizType: 'rent', propertyId: setId, roomId: IsNull(), status: active },
      order: { signedAt: 'DESC', id: 'DESC' },
    });
  }

  async buildRentalPrefill(roomId: number, user: CurrentUserPayload): Promise<ContractPrefillResult> {
    const room = await this.roomRepo.findOne({ where: { id: roomId } });
    if (!room) throw new NotFoundException('房间不存在');
    const set = await this.findScopedSet(room.setId, user);
    const deal = await this.findLatestDeal(room.id, set.id, set.bizType);

    const customerId = deal?.customerId ?? room.tenantId ?? null;
    const customer = customerId ? await this.customerRepo.findOne({ where: { id: customerId } }) : null;

    const sources: Record<string, string> = {};
    const conflicts: ContractPrefillResult['conflicts'] = [];
    // 时间序裁定（D1/Q2）：客户库在成交单签署后有更新 → 客户库优先，否则成交单优先
    const customerFresh = Boolean(
      customer && deal?.signedAt && customer.updatedAt && new Date(customer.updatedAt) > new Date(deal.signedAt),
    );

    const identityPick = (
      field: string,
      customerValue: string | null | undefined,
      dealValue: string | null | undefined,
      fallbackValue: string | null | undefined,
      label: string,
    ): string => {
      const c = (customerValue ?? '').trim();
      const d = (dealValue ?? '').trim();
      const f = (fallbackValue ?? '').trim();
      const preferCustomer = customerFresh || !d;
      const value = preferCustomer ? (c || d || f) : (d || c || f);
      if (!value) {
        sources[field] = 'manual';
        return '';
      }
      sources[field] = preferCustomer && c
        ? (customerFresh ? '客户库（成交后更新）' : '客户库')
        : d
          ? '成交单'
          : c
            ? '客户库'
            : '房间';
      if (c && d && c !== d) {
        conflicts.push({
          field,
          preferred: value,
          fallback: value === c ? d : c,
          message: preferCustomer
            ? `${label}：客户库在成交后更新，已取客户库（与成交单不一致）`
            : `${label}：成交单晚于客户库更新，已取成交单（与客户库不一致）`,
        });
      }
      return value;
    };

    const customerName = identityPick('customerName', customer?.name, deal?.customerName, room.tenantName, '客户姓名');
    const customerPhone = identityPick('customerPhone', customer?.mobile, deal?.customerPhone, room.tenantPhone, '手机号');
    const idNoRaw = (customer?.idCard || room.tenantIdCard || '').trim();
    const idNo = idNoRaw || null;
    sources.idNo = idNo ? (customer?.idCard ? '客户库' : '房间') : 'manual';
    const idNoMasked = ContractPrefillService.maskIdNo(idNo);
    const missingFields: string[] = [];
    if (!customerName) missingFields.push('客户姓名');
    if (!customerPhone) missingFields.push('手机号');
    if (!idNo) missingFields.push('证件号码');

    const amount = ContractPrefillService.money(deal?.amount) ?? ContractPrefillService.money(room.rentPrice)
      ?? ContractPrefillService.money(set.bizType === 'entire' ? set.rent : null);
    sources.amount = deal?.amount != null ? '成交单' : room.rentPrice != null ? '房间' : '房源';
    if (!amount) sources.amount = 'manual';

    const deposit = ContractPrefillService.money(deal?.deposit) ?? ContractPrefillService.money(room.depositAmount)
      ?? ContractPrefillService.money(set.bizType === 'entire' ? set.deposit : null);
    sources.deposit = deal?.deposit != null ? '成交单' : room.depositAmount != null ? '房间' : '房源';
    if (!deposit) sources.deposit = 'manual';

    const startDate = ContractPrefillService.date(deal?.leaseStart) ?? ContractPrefillService.date(room.leaseStart)
      ?? ContractPrefillService.date(set.tenantLeaseStart);
    sources.startDate = deal?.leaseStart ? '成交单' : room.leaseStart ? '房间' : '房源';
    const endDate = ContractPrefillService.date(deal?.leaseEnd) ?? ContractPrefillService.date(room.leaseEnd)
      ?? ContractPrefillService.date(set.tenantLeaseEnd);
    sources.endDate = deal?.leaseEnd ? '成交单' : room.leaseEnd ? '房间' : '房源';

    const address = [set.address, set.building, set.unit, set.roomNo].filter(Boolean).join(' ');
    const roomLabel = room.roomNo || address;
    const title = customerName ? `${customerName} 租赁合同${roomLabel ? `（${roomLabel}）` : ''}` : '';

    return {
      room: {
        id: room.id, setId: room.setId, roomNo: room.roomNo, status: room.status,
        rentPrice: room.rentPrice, depositAmount: room.depositAmount,
        leaseStart: room.leaseStart, leaseEnd: room.leaseEnd,
        tenantName: room.tenantName, tenantPhone: room.tenantPhone,
      },
      rentalSet: {
        id: set.id, code: set.code, address: set.address, bizType: set.bizType,
        landlordName: set.landlordName, landlordPhone: set.landlordPhone,
        rent: set.rent, deposit: set.deposit,
      },
      deal: deal
        ? {
            id: deal.id, contractCode: deal.contractCode, amount: deal.amount, deposit: deal.deposit,
            leaseStart: deal.leaseStart, leaseEnd: deal.leaseEnd, signedAt: deal.signedAt,
          }
        : null,
      customer: customer
        ? { id: customer.id, name: customer.name, mobile: customer.mobile, idCardMasked: ContractPrefillService.maskIdNo(customer.idCard) }
        : null,
      idNo,
      missingFields,
      suggested: {
        title,
        customerName,
        customerPhone,
        idNo,
        idNoMasked,
        amount,
        deposit,
        startDate,
        endDate,
        propertyId: set.id,
        roomId: room.id,
        dealId: deal?.id ?? null,
        customerId: customer?.id ?? null,
      },
      sources,
      conflicts,
      canSaveCustomer: Boolean(user?.permissions?.includes('house:customer:create')),
    };
  }

  /** 房间检索（供电子合同选房，权限只需 econtract:contract:add，数据范围在此收敛） */
  async searchRooms(keyword: string, user: CurrentUserPayload) {
    const qb = this.setRepo
      .createQueryBuilder('rs')
      .innerJoinAndSelect('rs.rooms', 'rooms');
    applyDataScope(qb, user, 'rs', { ownerField: 'creatorId', groupField: 'groupId' });
    const kw = String(keyword || '').trim();
    if (kw) {
      qb.andWhere(new Brackets((sub) => {
        sub.where('rs.address ILIKE :kw', { kw: `%${kw}%` })
          .orWhere('rs.code ILIKE :kw', { kw: `%${kw}%` })
          .orWhere('rooms.roomNo ILIKE :kw', { kw: `%${kw}%` });
      }));
    }
    const sets = await qb.orderBy('rs.id', 'DESC').take(20).getMany();
    const list = sets.flatMap((set) =>
      (set.rooms || []).map((room) => ({
        roomId: room.id,
        setId: set.id,
        roomNo: room.roomNo,
        address: set.address,
        status: room.status,
        rentPrice: room.rentPrice,
        depositAmount: room.depositAmount,
        tenantName: room.tenantName,
      })),
    );
    return { list: list.slice(0, 50), total: list.length };
  }

  /** 身份补全检索：按权限数据范围返回客户候选 */
  async searchCustomers(keyword: string, user: CurrentUserPayload) {
    const qb = this.customerRepo.createQueryBuilder('c');
    if (user.dataScope === 'group' && user.groupIds?.length) {
      qb.leftJoin(Employee, 'owner', 'owner.id = c.creatorId')
        .leftJoin('owner.groups', 'ownerGroup')
        .andWhere('ownerGroup.id IN (:...groupIds)', { groupIds: user.groupIds });
    } else {
      applyDataScope(qb, user, 'c', { ownerField: 'creatorId' });
    }
    const kw = String(keyword || '').trim();
    if (kw) {
      qb.andWhere(new Brackets((sub) => {
        sub.where('c.name ILIKE :kw', { kw: `%${kw}%` })
          .orWhere('c.mobile ILIKE :kw', { kw: `%${kw}%` });
      }));
    }
    const rows = await qb.orderBy('c.id', 'DESC').take(20).getMany();
    return {
      list: rows.map((c) => ({ id: c.id, name: c.name, mobile: c.mobile })),
      total: rows.length,
    };
  }

  /** 勾选「同时保存到客户库」时落库；无权限或已存在则返回已有 id */
  async ensureCustomer(
    data: { name: string; mobile: string; idNo?: string | null },
    user: CurrentUserPayload,
  ): Promise<number | null> {
    if (!user?.permissions?.includes('house:customer:create')) return null;
    const name = String(data.name || '').trim();
    const mobile = String(data.mobile || '').trim();
    if (!name || !mobile) return null;
    const existed = await this.searchCustomers(mobile, user);
    const hit = existed.list.find((c) => c.mobile === mobile && c.name === name);
    if (hit) return hit.id;
    const created = await this.customerRepo.save(
      this.customerRepo.create({
        name,
        mobile,
        idCard: data.idNo || null,
        customerType: 'tenant',
        sourceChannel: 'econtract',
        status: 'active',
        storeId: user.storeIds?.[0] ?? null,
        creatorId: user.employeeId,
      }),
    );
    return created.id;
  }

  /** 客户库证件号（生成合同时缺省补全用） */
  async getCustomerIdCard(customerId: number): Promise<string | null> {
    const c = await this.customerRepo.findOne({ where: { id: customerId } });
    const id = (c?.idCard || '').trim();
    return id || null;
  }

  /**
   * 合同文本字段取值（供 PDF 精确填空）：
   * 客户/金额/租期优先取本次表单，房屋与出租方信息取房间 → 房源，未取到返回空串。
   */
  async buildTextValues(input: {
    roomId?: number | null;
    customerName?: string | null;
    customerPhone?: string | null;
    idNo?: string | null;
    amount?: string | null;
    deposit?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    contractNo?: string | null;
    user?: CurrentUserPayload;
  }): Promise<Record<string, string>> {
    let room: RentalRoom | null = null;
    let set: RentalSet | null = null;
    if (input.roomId) {
      room = await this.roomRepo.findOne({ where: { id: input.roomId } });
      if (room) {
        try {
          set = input.user
            ? await this.findScopedSet(room.setId, input.user)
            : await this.setRepo.findOne({ where: { id: room.setId } });
        } catch {
          set = await this.setRepo.findOne({ where: { id: room.setId } });
        }
      }
    }
    const money = (v: unknown) => ContractPrefillService.money(v) ?? '';
    const addressParts = [set?.address, set?.building, set?.unit, room?.roomNo || set?.roomNo].filter(Boolean);
    const amount = input.amount ?? room?.rentPrice ?? set?.rent ?? null;
    const deposit = input.deposit ?? room?.depositAmount ?? set?.deposit ?? null;
    const startDate = ContractPrefillService.date(input.startDate ?? room?.leaseStart ?? null);
    const endDate = ContractPrefillService.date(input.endDate ?? room?.leaseEnd ?? null);
    let leaseMonths = '';
    if (startDate && endDate) {
      const s = new Date(startDate).getTime();
      const e = new Date(endDate).getTime();
      if (Number.isFinite(s) && Number.isFinite(e) && e >= s) {
        leaseMonths = String(Math.max(1, Math.round((e - s) / (1000 * 60 * 60 * 24 * 30))));
      }
    }
    const usageMap: Record<string, string> = { 住宅: '住宅', 商业: '商业', 办公: '办公', residential: '住宅', commercial: '办公' };
    const usage = usageMap[set?.propertyType ?? ''] || '住宅';
    const toCnDate = (iso: string | null | undefined) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
      return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : '';
    };

    return {
      contractNo: input.contractNo ?? '',
      partyBName: (input.customerName ?? '').trim(),
      partyBIdNo: (input.idNo ?? '').trim(),
      partyBPhone: (input.customerPhone ?? '').trim(),
      partyAName: (set?.landlordName ?? '').trim(),
      partyAIdNo: (set?.landlordIdCard ?? '').trim(),
      partyAPhone: (set?.landlordPhone ?? '').trim(),
      propertyAddress: addressParts.join(' '),
      propertyArea:
        set?.buildingArea != null
          ? String(set.buildingArea)
          : room?.interiorArea != null
            ? String(room.interiorArea)
            : '',
      propertyLayout: (set?.layout ?? room?.roomType ?? '').trim(),
      propertyUsage: usage,
      leaseStart: startDate ?? '',
      leaseEnd: endDate ?? '',
      leaseStartCn: toCnDate(startDate),
      leaseEndCn: toCnDate(endDate),
      leaseMonths,
      monthlyRent: money(amount),
      deposit: money(deposit),
      signDate: new Date().toISOString().slice(0, 10),
    };
  }
}
