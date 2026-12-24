import { DataSource, QueryRunner } from 'typeorm';
import { PDFDocument, StandardFonts } from 'pdf-lib';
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
import { Employee } from '../modules/system/entities/employee.entity';
import { Store } from '../modules/system/entities/store.entity';
import { City } from '../modules/system/entities/city.entity';
import { EcStorageService } from '../modules/econtract/services/ec-storage.service';
import { EvidenceService } from '../modules/econtract/services/evidence.service';
import { ContractRenderService } from '../modules/econtract/services/contract-render.service';
import { TemplateService } from '../modules/econtract/services/template.service';
import { ContractService } from '../modules/econtract/services/contract.service';
import { NotificationService } from '../modules/econtract/services/notification.service';

/**
 * 电子合同一期收尾集成（真实 PostgreSQL）：
 * 覆盖 07 task 标注"随联调补"的遗留断言——模板 listAll/findOne/update、
 * 合同 void/renew/archive 端到端、审批开路径、到期提醒 Cron、纸质通道。
 * 独立事务 + 负数 ID，所有库内数据最终回滚；文件落 /tmp 测试目录。
 */
describe('电子合同 一期收尾 PostgreSQL 集成', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  let storage: EcStorageService;
  let templateService: TemplateService;
  let contractService: ContractService;
  let notificationService: NotificationService;
  const storageRoot = `/tmp/zhanlu/ec-int-storage-${Date.now()}`;
  const user = {
    employeeId: 1001,
    name: '集成测试',
    storeIds: [1],
    groupIds: [11],
    dataScope: 'company',
    permissions: ['*'],
  } as any;
  let tplId = 0;

  beforeAll(async () => {
    process.env.ECONTRACT_STORAGE_ROOT = storageRoot;
    process.env.ECONTRACT_SIGN_BASE_URL = 'http://192.168.1.100:5173';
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
      ],
      synchronize: false,
      logging: false,
    });
    await ds.initialize();
    runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();

    const m = runner.manager;
    storage = new EcStorageService(m.getRepository(EcFile));
    const evidence = new EvidenceService(storage);
    templateService = new TemplateService(
      m.getRepository(EcContractTemplate),
      m.getRepository(EcSignHole),
      m.getRepository(EcContract),
      m.getRepository(Employee),
      storage,
    );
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
      null,
    );
    notificationService = new NotificationService(
      m.getRepository(EcNotification),
      m.getRepository(EcReminder),
      m.getRepository(EcContract),
      { emitToUser: () => undefined } as any,
    );

    // 模板：真实流程创建（create→uploadPdf→saveHoles→publish），后续用例复用
    const kw = `ec-int-${Date.now()}`;
    const created = await templateService.create(
      { name: `${kw}租赁模板`, bizType: 'lease', partySlots: ['self_company', 'landlord_1', 'tenant_1'] },
      user.employeeId,
    );
    tplId = created.id;
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([595.28, 841.89]).drawText('Lease', { x: 60, y: 760, size: 20, font });
    doc.addPage([595.28, 841.89]).drawText('Sign here', { x: 60, y: 400, size: 12, font });
    const pdfBuf = Buffer.from(await doc.save());
    const savedPdf = await storage.save('template_pdf', {
      buffer: pdfBuf,
      originalname: `${kw}.pdf`,
      mimetype: 'application/pdf',
    });
    await m.getRepository(EcContractTemplate).update(tplId, {
      pdfFileId: savedPdf.id,
      pdfPageCount: savedPdf.pageCount,
    });
    await templateService.saveHoles(tplId, {
      holes: [
        { partyKey: 'landlord_1', holeType: 'signature', pageNo: 1, x: 100, y: 100, width: 150, height: 60, required: true, sort: 1 },
        { partyKey: 'tenant_1', holeType: 'signature', pageNo: 1, x: 100, y: 200, width: 150, height: 60, required: true, sort: 1 },
      ],
    });
    await templateService.publish(tplId, user.employeeId);
  }, 30000);

  afterAll(async () => {
    await runner.rollbackTransaction();
    await runner.release();
    await ds.destroy();
    await rm(storageRoot, { recursive: true, force: true });
  }, 30000);

  it('模板 listAll 筛选分页 / findOne 聚合 / 非 draft 编辑拒绝（T-S1-04 补齐）', async () => {
    const all = await templateService.findAll({ page: 1, pageSize: 50, status: 'published' });
    expect(all.total).toBeGreaterThanOrEqual(1);
    const mine = all.list.find((t) => t.id === tplId)!;
    expect(mine.holeCount).toBe(2);
    expect(mine.pageCount).toBe(2);

    const byBiz = await templateService.findAll({ page: 1, pageSize: 50, bizType: 'sale' });
    expect(byBiz.list.some((t) => t.id === tplId)).toBe(false);

    const detail = await templateService.findOne(tplId);
    expect(detail.holes).toHaveLength(2);
    expect(detail.pdfFileHash).toMatch(/^[0-9a-f]{64}$/);

    await expect(
      templateService.update(tplId, { name: 'x' }, user.employeeId),
    ).rejects.toThrow(GoneException); // published 不可编辑
  });

  /** 造一份可直接 submit 的合同（create 后补齐参与方，同真实 API 流程） */
  async function mkContract(name: string, phone: string, extra?: Record<string, unknown>) {
    const c = await contractService.create(
      { templateId: tplId, customerName: name, customerPhone: phone, ...extra },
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
    return c;
  }

  it('合同作废与归档端到端（S2 遗留）', async () => {
    const c = await mkContract('作废测试', '13800000001');
    await contractService.submit(c.id, user);
    await contractService.void(c.id, { reason: '集成测试作废' }, user);
    const after = await runner.manager.findOne(EcContract, { where: { id: c.id } });
    expect(after!.status).toBe('voided');
    // voided → archived 合法
    const archived = await contractService.archive(c.id, user);
    expect(archived.contractStatus).toBe('voided');
    // 归档后只读：再作废被拒
    await expect(
      contractService.void(c.id, { reason: 'x' }, user),
    ).rejects.toThrow(GoneException);
  });

  it('审批开路径：submit→pending_approval→驳回→draft→再提交→通过（S2 遗留）', async () => {
    process.env.ECONTRACT_APPROVAL_ENABLED = 'true';
    try {
      const c = await mkContract('审批测试', '13800000002');
      await contractService.submit(c.id, user);
      let row = await runner.manager.findOne(EcContract, { where: { id: c.id } });
      expect(row!.status).toBe('pending_approval');
      let rec = await runner.manager.findOne(ApprovalRecord, {
        where: { entityType: 'econtract', entityId: c.id, result: 'pending' },
      });
      expect(rec).toBeTruthy();

      await contractService.approve(c.id, { approved: false, remark: '要素有误' }, user);
      row = await runner.manager.findOne(EcContract, { where: { id: c.id } });
      expect(row!.status).toBe('draft');
      rec = await runner.manager.findOne(ApprovalRecord, { where: { entityId: c.id } });
      expect(rec!.result).toBe('rejected');

      await contractService.submit(c.id, user);
      await contractService.approve(c.id, { approved: true, remark: 'ok' }, user);
      row = await runner.manager.findOne(EcContract, { where: { id: c.id } });
      expect(row!.status).toBe('pending_sign');
      const rec2 = await runner.manager.findOne(ApprovalRecord, {
        where: { entityType: 'econtract', entityId: c.id, result: 'approved' },
      });
      expect(rec2!.approverId).toBe(user.employeeId);
    } finally {
      process.env.ECONTRACT_APPROVAL_ENABLED = 'false';
    }
  });

  it('续签端到端：effective 合同 → 新合同关联 + relation（S2 遗留）', async () => {
    const base = await mkContract('续签测试', '13800000003', {
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });
    await runner.manager.update(EcContract, base.id, { status: 'effective' });
    const renewed = await contractService.renew(
      base.id,
      { startDate: '2027-01-01', endDate: '2027-12-31' },
      user,
    );
    expect(renewed.contractNo).not.toBe(base.contractNo);
    const newOne = await runner.manager.findOne(EcContract, { where: { id: renewed.id } });
    expect(Number(newOne!.parentContractId)).toBe(base.id);
    const rel = await runner.manager.findOne(EcContractRelation, {
      where: { contractId: base.id, relationType: 'renew', relatedId: renewed.id },
    });
    expect(rel).toBeTruthy();
  });

  it('到期提醒 Cron：节点写入通知 + (contract,node) 防重（S4 遗留）', async () => {
    const today = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const in7 = new Date(today); in7.setDate(in7.getDate() + 7);
    const ids: number[] = [];
    const endDates: string[] = [fmt(today), fmt(in7)];
    for (let i = 0; i < endDates.length; i += 1) {
      const c = await mkContract(`到期测试${i}`, `1380000000${4 + i}`, {
        endDate: endDates[i],
      });
      ids.push(c.id);
      await runner.manager.update(EcContract, c.id, { status: 'effective' });
    }
    const sent = await notificationService.dueReminders();
    expect(sent).toBeGreaterThanOrEqual(2);
    const reminders = await runner.manager.find(EcReminder, {
      where: { contractId: ids[0] },
    });
    expect(reminders.map((r) => r.node)).toContain('0');
    const notified = await runner.manager.find(EcNotification, {
      where: { recipientEmployeeId: user.employeeId, type: 'contract_expire' },
    });
    expect(notified.length).toBeGreaterThanOrEqual(2);

    // 再次跑批验证防重：PG 事务内唯一冲突会 abort 共享测试事务并使后续查询抛错，
    // 故用 SAVEPOINT 包裹并吞冲突（生产为独立短事务，冲突单条跳过，无此问题）
    await runner.query('SAVEPOINT dedup_sp');
    try {
      await notificationService.dueReminders();
    } catch {
      // 预期路径：冲突后事务 aborted，由下方 ROLLBACK TO SAVEPOINT 恢复
    }
    await runner.query('ROLLBACK TO SAVEPOINT dedup_sp');
    const remindersAgain = await runner.manager.count(EcReminder, {
      where: { contractId: ids[0] },
    });
    expect(remindersAgain).toBe(1);
  });

  it('纸质通道端到端：扫描件上传→登记审批→完成→paper 生效 + 存证留档（S3 遗留）', async () => {
    const c = await mkContract('纸质测试', '13800000009');
    await contractService.submit(c.id, user);
    const doc = await PDFDocument.create();
    const scanBuf = Buffer.from(await doc.save());
    const scanFile = await storage.save('paper_scan', {
      buffer: scanBuf,
      originalname: 'scan.pdf',
      mimetype: 'application/pdf',
    });

    await contractService.paperSign(c.id, scanFile.id, user);
    let rec = await runner.manager.findOne(ApprovalRecord, {
      where: { entityType: 'econtract_paper', entityId: c.id, result: 'pending' },
    });
    expect(rec).toBeTruthy();

    const done = await contractService.paperSignComplete(c.id, user);
    expect(done).toEqual({ status: 'effective', signChannel: 'paper' });
    const row = await runner.manager.findOne(EcContract, { where: { id: c.id } });
    expect(row!.signChannel).toBe('paper');
    expect(row!.status).toBe('effective');
    const paperFiles = await runner.manager.find(EcContractFile, {
      where: { contractId: c.id, fileType: 'paper' },
    });
    expect(paperFiles.length).toBe(1);
    const ev = await runner.manager.findOne(EcContract, { where: { id: c.id } });
    const { existsSync } = await import('node:fs');
    expect(existsSync(`${storageRoot}/evidence/${ev!.contractNo}/instance.pdf`)).toBe(true);
  });
});
