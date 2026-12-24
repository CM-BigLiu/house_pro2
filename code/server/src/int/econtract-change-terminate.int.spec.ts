import { DataSource, QueryRunner } from 'typeorm';
import { mkdir, rm } from 'node:fs/promises';
import { GoneException } from '@nestjs/common';
import {
  EcContract,
  EcContractFile,
  EcContractParty,
  EcContractRelation,
} from '../modules/econtract/entities/contract.entity';
import {
  EcContractTemplate,
  EcFile,
  EcSignHole,
} from '../modules/econtract/entities/template.entity';
import {
  EcContractEvent,
  EcNotification,
  EcReminder,
  EcSignRecord,
  EcSignTask,
  EcVerifyLog,
} from '../modules/econtract/entities/sign.entity';
import { ApprovalRecord } from '../modules/system/entities/approval-record.entity';
import { Config } from '../modules/system/entities/config.entity';
import { Employee } from '../modules/system/entities/employee.entity';
import { Store } from '../modules/system/entities/store.entity';
import { City } from '../modules/system/entities/city.entity';
import { EcStorageService } from '../modules/econtract/services/ec-storage.service';
import { EvidenceService } from '../modules/econtract/services/evidence.service';
import { ContractRenderService } from '../modules/econtract/services/contract-render.service';
import { TemplateService } from '../modules/econtract/services/template.service';
import { ContractService } from '../modules/econtract/services/contract.service';
import { NotificationService } from '../modules/econtract/services/notification.service';
import { EcontractConfigService } from '../modules/econtract/services/econtract-config.service';
import { SignService } from '../modules/econtract/services/sign.service';

/**
 * 二期 BK-06 变更/解除联动集成（真实 PostgreSQL）：
 * CAS 并发约束（F2）、协议签署事务回写（F1a）、解除 checkout 回写与财务通知（F3）。
 * 独立事务 + 回滚；文件落 /tmp 测试目录。
 */
describe('电子合同 二期变更/解除 PostgreSQL 集成', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  let contractService: ContractService;
  let signService: SignService;
  let notificationService: NotificationService;
  const storageRoot = `/tmp/zhanlu/ec-int2-storage-${Date.now()}`;
  const user = {
    employeeId: 1001,
    name: '二期集成',
    storeIds: [1],
    groupIds: [11],
    dataScope: 'company',
    permissions: ['*'],
  } as any;
  let leaseTpl = 0;
  let suppTpl = 0;
  const PNG_1PX =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  beforeAll(async () => {
    process.env.ECONTRACT_STORAGE_ROOT = storageRoot;
    process.env.ECONTRACT_SIGN_BASE_URL = 'http://192.168.1.100:5173';
    process.env.ECONTRACT_TOKEN_TTL_MIN = '15';
    process.env.ECONTRACT_APPROVAL_ENABLED = 'false';
    await mkdir(storageRoot, { recursive: true });

    ds = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT || 5432),
      username: process.env.DB_USERNAME || 'postgres',
      password: process.env.DB_PASSWORD || 'postgres',
      database: process.env.DB_DATABASE || 'house_pro',
      entities: [
        EcFile,
        EcContractTemplate,
        EcSignHole,
        EcContract,
        EcContractParty,
        EcContractFile,
        EcContractRelation,
        EcSignTask,
        EcSignRecord,
        EcContractEvent,
        EcReminder,
        EcVerifyLog,
        EcNotification,
        ApprovalRecord,
        Config,
      ],
      synchronize: false,
      logging: false,
    });
    await ds.initialize();
    runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();

    const m = runner.manager;
    const storage = new EcStorageService(m.getRepository(EcFile));
    const evidence = new EvidenceService(storage);
    const templateService = new TemplateService(
      m.getRepository(EcContractTemplate),
      m.getRepository(EcSignHole),
      m.getRepository(EcContract),
      m.getRepository(Employee),
      storage,
    );
    notificationService = new NotificationService(
      m.getRepository(EcNotification),
      m.getRepository(EcReminder),
      m.getRepository(EcContract),
      { emitToUser: () => undefined } as any,
    );
    const configService = new EcontractConfigService(m.getRepository(Config));
    contractService = new ContractService(
      m.getRepository(EcContract),
      m.getRepository(EcContractParty),
      m.getRepository(EcContractFile),
      m.getRepository(EcContractRelation),
      m.getRepository(EcContractEvent),
      m.getRepository(EcContractTemplate),
      m.getRepository(ApprovalRecord),
      { query: async (sql: string, params?: unknown[]) => runner.query(sql, params as never[]) } as never,
      { query: async (sql: string, params?: unknown[]) => runner.query(sql, params as never[]) } as never,
      m.getRepository(EcVerifyLog),
      m.getRepository(EcSignHole),
      storage,
      evidence,
      new ContractRenderService(),
      notificationService,
    );
    signService = new SignService(
      m.getRepository(EcContract),
      m.getRepository(EcContractParty),
      m.getRepository(EcContractFile),
      m.getRepository(EcSignTask),
      m.getRepository(EcSignRecord),
      m.getRepository(EcSignHole),
      storage,
      evidence,
      notificationService,
      contractService,
      configService,
    );

    const kw = `bk06-int-${Date.now()}`;
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    async function mkTemplate(bizType: 'lease' | 'supplement', name: string) {
      const t = await templateService.create(
        { name, bizType, partySlots: ['self_company', 'landlord_1', 'tenant_1'] },
        user.employeeId,
      );
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      doc.addPage([595.28, 841.89]).drawText(bizType, { x: 60, y: 760, size: 20, font });
      const saved = await storage.save('template_pdf', {
        buffer: Buffer.from(await doc.save()),
        originalname: `${name}.pdf`,
        mimetype: 'application/pdf',
      });
      await m.getRepository(EcContractTemplate).update(t.id, {
        pdfFileId: saved.id,
        pdfPageCount: saved.pageCount,
      });
      await templateService.saveHoles(t.id, {
        holes: [
          { partyKey: 'landlord_1', holeType: 'signature', pageNo: 1, x: 100, y: 100, width: 150, height: 60, required: true, sort: 1 },
          { partyKey: 'tenant_1', holeType: 'signature', pageNo: 1, x: 100, y: 200, width: 150, height: 60, required: true, sort: 1 },
        ],
      });
      await templateService.publish(t.id, user.employeeId);
      return t.id;
    }
    leaseTpl = await mkTemplate('lease', `${kw}-租赁`);
    suppTpl = await mkTemplate('supplement', `${kw}-补充`);
  }, 30000);

  afterAll(async () => {
    await runner.rollbackTransaction();
    await runner.release();
    await ds.destroy();
    await rm(storageRoot, { recursive: true, force: true });
  }, 30000);

  async function mkEffective(name: string, phone: string, extra?: Record<string, unknown>) {
    const c = await contractService.create(
      { templateId: leaseTpl, customerName: name, customerPhone: phone, ...extra },
      user,
    );
    await contractService.saveParties(
      c.id,
      {
        parties: [
          { partyKey: 'self_company', partyType: 'self_company', partyName: '示例公司', signOrder: 1 },
          { partyKey: 'landlord_1', partyType: 'landlord', partyName: `${name}房东`, phone: '13900000000', signOrder: 2 },
          { partyKey: 'tenant_1', partyType: 'tenant', partyName: name, phone, signOrder: 3 },
        ],
      },
      user,
    );
    await contractService.submit(c.id, user);
    // 直接 SQL 置 effective（跳过签署细节，测试聚焦回写逻辑）
    await runner.query('UPDATE ec_contract SET status = $1 WHERE id = $2', ['effective', c.id]);
    return c;
  }

  it('F2 并发约束：changing 期间禁止再次变更/续签/作废；解除互斥', async () => {
    const origin = await mkEffective('约束测试', '13600000001', {
      startDate: '2026-01-01',
      endDate: '2027-12-31',
    });
    await contractService.createChange(
      origin.id,
      { templateId: suppTpl, reason: '涨租', amount: '3600.00' },
      user,
    );
    let originRow = await runner.manager.findOne(EcContract, { where: { id: origin.id } });
    expect(originRow!.status).toBe('changing');

    await expect(
      contractService.createChange(origin.id, { templateId: suppTpl, reason: '再变更' }, user),
    ).rejects.toThrow(GoneException);
    await expect(
      contractService.createTerminate(
        origin.id,
        { templateId: suppTpl, terminateDate: '2026-06-30', reason: 'r', settleAmount: '0' },
        user,
      ),
    ).rejects.toThrow(GoneException);
    await expect(
      contractService.renew(origin.id, { startDate: '2027-01-01', endDate: '2027-12-31' }, user),
    ).rejects.toThrow(GoneException);
    await expect(
      contractService.void(origin.id, { reason: 'x' }, user),
    ).rejects.toThrow(GoneException);
  });

  it('变更全链：协议生效→原合同回写 effective+要素同步+事件留痕', async () => {
    const origin = await mkEffective('变更全链', '13600000002', {
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      amount: '3000.00',
    });
    const protocol = await contractService.createChange(
      origin.id,
      { templateId: suppTpl, reason: '月租调整为 3600', amount: '3600.00', endDate: '2028-06-30' },
      user,
    );
    expect(protocol.contractNo).toMatch(/^HT-BC-/);
    await contractService.saveParties(
      protocol.id,
      {
        parties: [
          { partyKey: 'self_company', partyType: 'self_company', partyName: '示例公司', signOrder: 1 },
          { partyKey: 'landlord_1', partyType: 'landlord', partyName: '房东', phone: '13900000000', signOrder: 2 },
          { partyKey: 'tenant_1', partyType: 'tenant', partyName: '租客', phone: '13600000002', signOrder: 3 },
        ],
      },
      user,
    );
    await contractService.submit(protocol.id, user);

    // 真实签署闭环（触发 applyProtocolEffect）
    const task = await signService.createTask(protocol.id, { signMode: 'sequential', expireDays: 7 }, user);
    const png = Buffer.from(PNG_1PX, 'base64');
    for (const p of task.parties as any[]) {
      const saved = await signService['storage'].save('sign_signature', {
        buffer: png,
        originalname: 's.png',
        mimetype: 'image/png',
      });
      const result = await signService.submitSign(p.token, saved.id, '127.0.0.1', 'jest');
      expect(result.partySignStatus).toBe('signed');
    }

    const originRow = await runner.manager.findOne(EcContract, { where: { id: origin.id } });
    expect(originRow!.status).toBe('effective');
    expect(originRow!.amount).toBe('3600.00');
    expect(originRow!.endDate).toBe('2028-06-30');
    const events = await runner.manager.find(EcContractEvent, {
      where: { contractId: origin.id, action: 'change-complete' },
    });
    expect(events.length).toBe(1);
    expect(JSON.stringify(events[0].detail)).toContain('3600.00');
  });

  it('解除全链：协议生效→原合同 terminated + checkout 回写 + 财务通知', async () => {
    const origin = await mkEffective('解除全链', '13600000003', {
      startDate: '2026-01-01',
      endDate: '2027-12-31',
    });
    // 关联退租单（F3 回写目标；列结构对齐 house_checkout 真实表）
    await runner.query(
      `INSERT INTO house_checkout (id, "contractCode", "tenantName", "houseInfo", status, "settlementAmount", store_id, creator_id)
       VALUES (-990001, $1, '租客', '测试房源', 'pending', 0, 1, 1001)`,
      [`bk06-ck-${Date.now()}`],
    );
    await runner.manager.update(EcContract, origin.id, { checkoutId: -990001 });

    const protocol = await contractService.createTerminate(
      origin.id,
      { templateId: suppTpl, terminateDate: '2026-06-30', reason: '提前退租', settleAmount: '1200.00' },
      user,
    );
    expect(protocol.contractNo).toMatch(/^HT-BC-/);
    await contractService.saveParties(
      protocol.id,
      {
        parties: [
          { partyKey: 'self_company', partyType: 'self_company', partyName: '示例公司', signOrder: 1 },
          { partyKey: 'landlord_1', partyType: 'landlord', partyName: '房东', phone: '13900000000', signOrder: 2 },
          { partyKey: 'tenant_1', partyType: 'tenant', partyName: '租客', phone: '13600000003', signOrder: 3 },
        ],
      },
      user,
    );
    await contractService.submit(protocol.id, user);

    const task = await signService.createTask(protocol.id, { signMode: 'sequential', expireDays: 7 }, user);
    const png = Buffer.from(PNG_1PX, 'base64');
    for (const p of task.parties as any[]) {
      const saved = await signService['storage'].save('sign_signature', {
        buffer: png,
        originalname: 's.png',
        mimetype: 'image/png',
      });
      await signService.submitSign(p.token, saved.id, '127.0.0.1', 'jest');
    }

    const originRow = await runner.manager.findOne(EcContract, { where: { id: origin.id } });
    expect(originRow!.status).toBe('terminated');
    const ck = await runner.query(
      'SELECT econtract_id FROM house_checkout WHERE id = -990001',
    );
    expect(Number(ck[0].econtract_id)).toBe(protocol.id);
    const ntf = await runner.manager.find(EcNotification, {
      where: { type: 'contract_terminated_finance' },
    });
    expect(ntf.length).toBeGreaterThanOrEqual(1);
    expect(ntf[ntf.length - 1].title).toContain('已解除');
  });

  it('撤销变更：changing→effective，协议作废；二次撤销被拒', async () => {
    const origin = await mkEffective('撤销测试', '13600000004');
    const protocol = await contractService.createChange(
      origin.id,
      { templateId: suppTpl, reason: '误操作' },
      user,
    );
    const rels = await contractService.relations(origin.id);
    const rel = rels.list.find((r: any) => r.relationType === 'change') as any;
    expect(rel).toBeTruthy();

    const cancelled = await contractService.cancelRelation(origin.id, rel.relationId, false, user);
    expect(cancelled.status).toBe('effective');
    const originRow = await runner.manager.findOne(EcContract, { where: { id: origin.id } });
    expect(originRow!.status).toBe('effective');
    const protocolRow = await runner.manager.findOne(EcContract, { where: { id: protocol.id } });
    expect(protocolRow!.status).toBe('voided');

    await expect(
      contractService.cancelRelation(origin.id, rel.relationId, false, user),
    ).rejects.toThrow(GoneException);
  });

  it('模板限定（F4）：非 supplement 模板发起变更被拒', async () => {
    const origin = await mkEffective('模板限定', '13600000005');
    await expect(
      contractService.createChange(origin.id, { templateId: leaseTpl, reason: 'x' }, user),
    ).rejects.toThrow(GoneException);
  });
});
