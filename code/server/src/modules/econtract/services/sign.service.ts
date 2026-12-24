import {
  BadRequestException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { timingSafeEqual } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { CurrentUserPayload } from '../../../common/decorators/current-user.decorator';
import {
  EcContract,
  EcContractFile,
  EcContractParty,
} from '../entities/contract.entity';
import { EcSignHole } from '../entities/template.entity';
import { EcSignRecord, EcSignTask } from '../entities/sign.entity';
import {
  DEFAULT_DISCLAIMER,
  EC_ERRORS,
  SIGN_TASK_TERMINAL_STATUSES,
} from '../econtract.constants';
import { EcStorageService } from './ec-storage.service';
import { EvidenceService } from './evidence.service';
import { NotificationService } from './notification.service';
import { ContractService } from './contract.service';
import { EcontractConfigService } from './econtract-config.service';
import {
  digestToken,
  generateSignToken,
  signUrlFor,
  TokenDigestEntry,
  tokenTtlMinutes,
} from './sign-token.util';
import { watermarkLines, withWatermark } from '../utils/pdf.util';
import * as QRCode from 'qrcode';
import { CreateSignTaskDto, QrRefreshDto } from '../dto/sign.dto';

/** SignEngine 薄端口一期实现（LocalSignEngine）：本服务即 Provider，可整体替换（需规 D1/7.3） */
/** jsonb 中日期反序列化为字符串的兼容处理 */
function asDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v);
}

@Injectable()
export class SignService {
  private readonly logger = new Logger('EcontractSign');

  constructor(
    @InjectRepository(EcContract) private readonly contractRepo: Repository<EcContract>,
    @InjectRepository(EcContractParty) private readonly partyRepo: Repository<EcContractParty>,
    @InjectRepository(EcContractFile) private readonly fileRepo: Repository<EcContractFile>,
    @InjectRepository(EcSignTask) private readonly taskRepo: Repository<EcSignTask>,
    @InjectRepository(EcSignRecord) private readonly recordRepo: Repository<EcSignRecord>,
    @InjectRepository(EcSignHole) private readonly holeRepo: Repository<EcSignHole>,
    private readonly storage: EcStorageService,
    private readonly evidence: EvidenceService,
    private readonly notification: NotificationService,
    private readonly contractService: ContractService,
    private readonly econtractConfig: EcontractConfigService,
  ) {}

  // ------------------------------------------------ 发起（FR-SIGN-01/02）

  async createTask(contractId: number, dto: CreateSignTaskDto, user: CurrentUserPayload) {
    const contract = await this.contractRepo.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('合同不存在');
    if (contract.status !== 'pending_sign') {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：仅待签署合同可发起（当前 ${contract.status}）`);
    }
    const parties = await this.partyRepo.find({
      where: { contractId },
      order: { signOrder: 'ASC' },
    });
    if (!parties.length) throw new BadRequestException(EC_ERRORS.PARTY_INCOMPLETE);

    const batch = ((await this.taskRepo.maximum('batchNo', { contractId })) ?? 0) + 1;
    const taskNo = `SIGN-${contract.contractNo}-${String(batch).padStart(2, '0')}`;
    const expireDays = dto.expireDays ?? 7;
    const expireAt = new Date(Date.now() + expireDays * 86400000);

    const savedTask = await this.taskRepo.save(
      this.taskRepo.create({
        taskNo,
        contractId,
        batchNo: batch,
        status: 'sent',
        signMode: dto.signMode ?? 'sequential',
        expireAt,
        sentAt: new Date(),
        tokenDigests: [],
        createdBy: user.employeeId,
      }),
    );
    await this.contractRepo.update(contractId, { status: 'signing', signStatus: 'signing' });

    // evidence：实例 PDF 入包 + send 动作（发起即开始 WORM 留痕）
    const instance = await this.latestFile(contractId, 'instance');
    if (instance) {
      await this.evidence.ensureInstanceCopy(contract.contractNo, instance.buffer);
    }
    await this.evidence.appendAction({
      contractNo: contract.contractNo,
      action: 'send',
      fileHash: instance?.record.hash,
    });
    await this.recordRepo.insert({
      taskId: savedTask.id,
      contractId,
      action: 'send',
      fileHash: instance?.record.hash ?? null,
    });

    // spec-pm 裁决 A：无孔参与方（我方章随底稿已生效）预置为已签，不进入签署轮次
    const allHoles = await this.holeRepo.find({ where: { templateId: contract.templateId } });
    const holeKeys = new Set(allHoles.map((h) => h.partyKey));
    const now = new Date();
    const signableParties: EcContractParty[] = [];
    for (const p of parties) {
      if (holeKeys.has(p.partyKey)) {
        signableParties.push(p);
        continue;
      }
      await this.partyRepo.update(p.id, { signStatus: 'signed', signedAt: now });
      await this.evidence.appendAction({
        contractNo: contract.contractNo,
        action: 'sign',
        partyKey: p.partyKey,
      });
      await this.recordRepo.insert({
        taskId: savedTask.id,
        contractId,
        partyId: p.id,
        action: 'sign',
      });
    }

    // 一次性生成全部待签参与方 token（C-07）；明文仅本次响应返回
    const ttlMs = tokenTtlMinutes() * 60000;
    const digests: TokenDigestEntry[] = [];
    const partiesOut: unknown[] = [];
    for (const p of signableParties) {
      const token = `${savedTask.id}.${generateSignToken()}`;
      const entry: TokenDigestEntry = {
        partyId: p.id,
        digest: digestToken(token),
        storeId: contract.storeId,
        expiresAt: new Date(Date.now() + ttlMs),
        usedAt: null,
        sessionActive: true,
      };
      digests.push(entry);
      const dataUrl = await QRCode.toDataURL(signUrlFor(token), { width: 320 });
      partiesOut.push({
        partyId: p.id,
        partyKey: p.partyKey,
        partyName: p.partyName,
        signOrder: p.signOrder,
        signStatus: p.signStatus,
        qrActive: true,
        qr: { dataUrl, expiresAt: entry.expiresAt },
        signUrl: signUrlFor(token),
        token, // 明文一次性返回（C-06）
      });
    }

    await this.taskRepo.update(savedTask.id, { tokenDigests: digests });
    return {
      taskId: savedTask.id,
      taskNo,
      status: 'sent',
      signMode: dto.signMode ?? 'sequential',
      expireAt,
      parties: partiesOut,
    };
  }

  private async latestFile(contractId: number, type: string) {
    const rows = await this.fileRepo.find({ where: { contractId, fileType: type } });
    const latest = rows.sort((a, b) => b.id - a.id)[0];
    if (!latest) return null;
    return this.storage.load(latest.fileId);
  }

  // ------------------------------------------------ token 校验（F3）

  /** 按 token 定位任务与参与方：{taskId}.{random} → 主键点查 + timingSafeEqual */
  async resolveToken(token: string): Promise<{
    task: EcSignTask;
    party: EcContractParty;
    entry: TokenDigestEntry;
  }> {
    const sep = token.indexOf('.');
    if (sep <= 0) throw new GoneException(EC_ERRORS.TOKEN_INVALID);
    const taskId = Number(token.slice(0, sep));
    if (!Number.isInteger(taskId) || taskId <= 0) throw new GoneException(EC_ERRORS.TOKEN_INVALID);
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) throw new GoneException(EC_ERRORS.TOKEN_INVALID);
    if (SIGN_TASK_TERMINAL_STATUSES.includes(task.status)) {
      throw new GoneException(`${EC_ERRORS.TOKEN_INVALID}：签署任务已结束（${task.status}）`);
    }
    if (task.expireAt && task.expireAt.getTime() < Date.now()) {
      throw new GoneException(EC_ERRORS.SIGN_TASK_EXPIRED);
    }
    const candidate = Buffer.from(digestToken(token), 'hex');
    let entry: TokenDigestEntry | null = null;
    for (const e of task.tokenDigests) {
      const known = Buffer.from(e.digest, 'hex');
      if (known.length === candidate.length && timingSafeEqual(known, candidate)) {
        entry = e;
        break;
      }
    }
    if (!entry || !entry.sessionActive) throw new GoneException(EC_ERRORS.TOKEN_INVALID);
    if (asDate(entry.expiresAt).getTime() < Date.now()) {
      throw new GoneException(EC_ERRORS.TOKEN_EXPIRED);
    }
    const party = await this.partyRepo.findOne({ where: { id: entry.partyId } });
    if (!party) throw new GoneException(EC_ERRORS.TOKEN_INVALID);
    if (party.signStatus === 'signed') throw new GoneException(`${EC_ERRORS.TOKEN_INVALID}：该方已签署`);
    // sequential 轮次门禁（C-07）
    if (task.signMode === 'sequential') {
      const parties = await this.partyRepo.find({ where: { contractId: task.contractId } });
      const current = parties
        .filter((p) => !['signed', 'declined'].includes(p.signStatus))
        .sort((a, b) => a.signOrder - b.signOrder)[0];
      if (current && current.id !== party.id) {
        throw new GoneException(EC_ERRORS.NOT_YOUR_TURN);
      }
    }
    return { task, party, entry };
  }

  // ------------------------------------------------ H5：上下文 / 文件（FR-SIGN-03）

  async signContext(token: string) {
    const { task, party } = await this.resolveToken(token);
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    if (!contract) throw new NotFoundException('合同不存在');
    const holes = await this.holeRepo.find({ where: { templateId: contract.templateId } });
    // 文本字段孔位（holeType=text）仅用于生成时填空，不下发给签署页
    const mine = holes
      .filter((h) => h.partyKey === party.partyKey && h.holeType !== 'text')
      .sort((a, b) => a.sort - b.sort);
    return {
      contractNo: contract.contractNo,
      title: contract.title,
      bizType: contract.bizType,
      partyKey: party.partyKey,
      partyName: `${String(party.partyName).slice(0, 1)}**`,
      holes: mine.map((h) => ({
        pageNo: h.pageNo,
        x: h.x,
        y: h.y,
        width: h.width,
        height: h.height,
        label: h.label,
        holeType: h.holeType,
      })),
      disclaimer: await this.econtractConfig.getDisclaimer(DEFAULT_DISCLAIMER),
      consentRequired: true,
      taskExpireAt: task.expireAt,
    };
  }

  async signFile(token: string): Promise<Buffer> {
    const { task } = await this.resolveToken(token);
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    const signed = await this.latestFile(task.contractId, 'signed');
    const instance = signed ? null : await this.latestFile(task.contractId, 'instance');
    const src = signed ?? instance;
    if (!src) throw new NotFoundException('合同文件不存在');
    return withWatermark(src.buffer, watermarkLines('E-CONTRACT', contract?.contractNo ?? ''));
  }

  // ------------------------------------------------ 提交签署 + 孔位合成（FR-SIGN-04，F1 行锁）

  async submitSign(token: string, signatureImageId: number, ip: string, ua: string) {
    const { task, party, entry } = await this.resolveToken(token);
    if (entry.usedAt) {
      // 幂等重放：返回当前进度，不重复记录（幂等键=token）
      return {
        partySignStatus: party.signStatus,
        taskStatus: task.status,
        contractStatus: (await this.contractRepo.findOne({ where: { id: task.contractId } }))?.status,
        replay: true,
      };
    }
    const sig = await this.storage.load(signatureImageId);
    if (!sig.record.mime.startsWith('image/')) throw new BadRequestException(EC_ERRORS.SIGNATURE_MISSING);

    // F1：合同行锁内串行合成（以库内最新 signed.pdf 为基线，防丢失更新）
    const result = await this.contractRepo.manager.transaction(async (manager) => {
      await manager.query('SELECT id FROM ec_contract WHERE id = $1 FOR UPDATE', [task.contractId]);
      const contract = await manager.findOne(EcContract, { where: { id: task.contractId } });
      if (!contract) throw new NotFoundException('合同不存在');
      if (contract.status !== 'signing') {
        throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：合同不在签署中（${contract.status}）`);
      }
      const holes = await this.holeRepo.find({
        where: { templateId: contract.templateId, partyKey: party.partyKey },
      });
      if (!holes.length) throw new BadRequestException(`${EC_ERRORS.PARTY_INCOMPLETE}：槽位 ${party.partyKey} 无签署孔位`);

      // 基线：最新 signed-*.pdf，无则 instance
      const signedRows = await manager.find(EcContractFile, {
        where: { contractId: task.contractId, fileType: 'signed' },
      });
      let baseBuf: Buffer;
      if (signedRows.length) {
        const latest = signedRows.sort((a, b) => b.id - a.id)[0];
        baseBuf = (await this.storage.load(latest.fileId)).buffer;
      } else {
        const instance = await this.latestFile(task.contractId, 'instance');
        if (!instance) throw new NotFoundException('实例 PDF 缺失');
        baseBuf = instance.buffer;
      }

      // pdf-lib 合成：签名 PNG 嵌入 signature 孔；date 孔填时间文本
      const doc = await PDFDocument.load(baseBuf);
      const png = await doc.embedPng(sig.buffer);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pages = doc.getPages();
      const now = new Date();
      const stamp = `${now.toISOString().slice(0, 10)} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      for (const h of holes) {
        const page = pages[h.pageNo - 1];
        if (!page) continue;
        if (h.holeType === 'signature') {
          // 等比缩放至孔位内（不拉伸变形）
          const scale = Math.min(h.width / png.width, h.height / png.height);
          const w = png.width * scale;
          const hh = png.height * scale;
          page.drawImage(png, {
            x: h.x + (h.width - w) / 2,
            y: h.y + (h.height - hh) / 2,
            width: w,
            height: hh,
          });
        } else if (h.holeType === 'date') {
          const size = 10;
          page.drawText(stamp, { x: h.x, y: h.y + h.height / 2 - size / 2, size, font });
        }
        // holeType=text 为模板文本字段（生成时已填充），签署阶段不改写
      }
      const outBuf = Buffer.from(await doc.save());

      // 存证：版本化 signed-{seq}.pdf + 哈希链动作（F2）
      const seq = (await this.evidence.signedVersionCount(contract.contractNo)) + 1;
      const written = await this.evidence.writeSignedVersion(contract.contractNo, seq, outBuf);
      await this.evidence.appendAction({
        contractNo: contract.contractNo,
        action: 'sign',
        partyKey: party.partyKey,
        ip,
        ua,
        fileHash: written.hash,
      });

      // DB：签署版 PDF 登记为 ec_file（供下载/验签/下一签基线），evidence 同步留档
      const registered = await this.storage.registerBuffer(
        'contract_attachment',
        outBuf,
        `${contract.contractNo}-signed-${String(seq).padStart(3, '0')}.pdf`,
        task.createdBy,
      );
      const fileRow = manager.create(EcContractFile, {
        contractId: task.contractId,
        fileType: 'signed',
        fileId: registered.id,
        fileHash: written.hash,
      });
      await manager.insert(EcContractFile, fileRow);
      const digests = task.tokenDigests.map((e) =>
        e.partyId === party.id ? { ...e, usedAt: new Date(), sessionActive: false } : e,
      );
      await manager.update(EcSignTask, task.id, { tokenDigests: digests });
      await manager.update(EcContractParty, party.id, {
        signStatus: 'signed',
        signedAt: new Date(),
      });
      await manager.insert(EcSignRecord, {
        taskId: task.id,
        contractId: task.contractId,
        partyId: party.id,
        action: 'sign',
        ip,
        userAgent: ua.slice(0, 500),
        fileHash: written.hash,
      });

      // 全部签完？任务 completed、合同 effective、终版 pack
      const parties = await manager.find(EcContractParty, { where: { contractId: task.contractId } });
      const allSigned = parties.every((p) => p.signStatus === 'signed');
      let contractStatus = contract.status;
      let taskStatus = task.status;
      if (allSigned) {
        taskStatus = 'completed';
        contractStatus = 'effective';
        await manager.update(EcSignTask, task.id, {
          status: 'completed',
          completedAt: new Date(),
        });
        await manager.update(EcContract, task.contractId, {
          status: 'effective',
          signStatus: 'completed',
          effectiveDate: now.toISOString().slice(0, 10),
          evidenceStatus: 'generated',
        });
        await this.evidence.writePack(contract.contractNo, seq);
        // BK-06：变更/解除协议生效 → 事务内行锁回写原合同（普通合同 no-op）
        await this.contractService.applyProtocolEffect(task.contractId, manager);
      } else {
        taskStatus = 'partial_signed';
        await manager.update(EcSignTask, task.id, { status: 'partial_signed' });
        await this.evidence.writePack(contract.contractNo, seq);
      }
      return {
        partySignStatus: 'signed',
        taskStatus,
        contractStatus,
        replay: false,
      };
    });
    // 事务提交后通知发起人（FR-NTF-04；通知失败不影响签署结果）
    if (result.taskStatus === 'completed') {
      const c = await this.contractRepo.findOne({ where: { id: task.contractId } });
      if (c) {
        if (c.parentContractId) {
          // 变更/解除协议：回写原合同通知（含财务提示）
          await this.contractService.notifyProtocolEffect(c.id);
        } else {
          await this.notification.onSignEvent(c.id, 'completed', c.ownerEmployeeId, c.contractNo);
        }
      }
    }
    return result;
  }

  // ------------------------------------------------ 拒签 / 撤回 / 催签（FR-SIGN-05/06/09）

  async decline(token: string, reason: string, ip: string, ua: string) {
    const { task, party } = await this.resolveToken(token);
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    await this.partyRepo.update(party.id, {
      signStatus: 'declined',
      declineReason: reason,
    });
    await this.taskRepo.update(task.id, { status: 'declined' });
    await this.contractRepo.update(task.contractId, { status: 'pending_sign', signStatus: 'declined' });
    await this.evidence.appendAction({
      contractNo: contract!.contractNo,
      action: 'decline',
      partyKey: party.partyKey,
      ip,
      ua,
    });
    await this.recordRepo.insert({
      taskId: task.id,
      contractId: task.contractId,
      partyId: party.id,
      action: 'decline',
      ip,
      userAgent: ua.slice(0, 500),
    });
    await this.notification.onSignEvent(
      task.contractId,
      'declined',
      (await this.contractRepo.findOne({ where: { id: task.contractId } }))?.ownerEmployeeId ?? 0,
      contract!.contractNo,
    );
    return { partySignStatus: 'declined', taskStatus: 'declined', contractStatus: 'pending_sign' };
  }

  async revoke(taskId: number, reason: string, force: boolean | undefined, user: CurrentUserPayload) {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) throw new NotFoundException('签署任务不存在');
    if (SIGN_TASK_TERMINAL_STATUSES.includes(task.status)) {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：任务已终态（${task.status}）`);
    }
    const signedCount = await this.partyRepo.count({ where: { contractId: task.contractId, signStatus: 'signed' } });
    if (signedCount > 0 && !force) {
      throw new BadRequestException(
        `${EC_ERRORS.CONTRACT_HAS_SIGNED}：已有 ${signedCount} 方签署，撤回将作废已签文件`,
      );
    }
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    await this.taskRepo.update(task.id, { status: 'revoked', revokeReason: reason });
    await this.contractRepo.update(task.contractId, { status: 'pending_sign', signStatus: 'revoked' });
    await this.evidence.appendAction({
      contractNo: contract!.contractNo,
      action: 'revoke',
      fileHash: undefined,
    });
    await this.recordRepo.insert({
      taskId: task.id,
      contractId: task.contractId,
      action: 'revoke',
    });
    void user;
    return { status: 'revoked' };
  }

  private remindCounter = new Map<string, number[]>(); // partyId:当日时间戳（24h ≤3 次）

  async remind(taskId: number, partyId: number | undefined) {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    // BUG2-001 修复：催签目标=全部未签署参与方（pending/notified；'notified' 全模块无赋值路径，原查询恒空）
    const targets = partyId
      ? await this.partyRepo.find({ where: { contractId: task.contractId, id: partyId } })
      : await this.partyRepo.find({
          where: { contractId: task.contractId, signStatus: In(['pending', 'notified']) },
        });
    const dayAgo = Date.now() - 86400000;
    const limit = await this.econtractConfig.getRemindLimit(3);
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    for (const p of targets) {
      const key = `${p.id}`;
      const history = (this.remindCounter.get(key) ?? []).filter((t) => t > dayAgo);
      if (history.length >= limit) {
        throw new BadRequestException(
          `[EC_SIGN_REMIND_LIMIT] 参与方 ${p.partyKey} 24 小时内催签已达 ${limit} 次上限`,
        );
      }
      history.push(Date.now());
      this.remindCounter.set(key, history);
    }
    if (contract) {
      await this.notification.notify({
        recipientEmployeeId: contract.ownerEmployeeId,
        type: 'sign_remind',
        title: `催签提醒：合同 ${contract.contractNo} 参与方 ${targets.map((t) => t.partyKey).join('、')} 待签署`,
        content: '请门店工作人员联系参与方尽快扫码完成签署。',
        link: '/econtract/sign',
      });
    }
    return { reminded: targets.length };
  }

  async refreshQr(taskId: number, dto: QrRefreshDto) {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    if (SIGN_TASK_TERMINAL_STATUSES.includes(task.status)) {
      throw new GoneException(`${EC_ERRORS.CONTRACT_STATUS_INVALID}：任务已终态`);
    }
    const party = await this.partyRepo.findOne({ where: { id: dto.partyId, contractId: task.contractId } });
    if (!party) throw new NotFoundException('参与方不存在');
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    if (!contract) throw new NotFoundException('合同不存在');
    const ttlMs = tokenTtlMinutes() * 60000;
    const token = `${task.id}.${generateSignToken()}`;
    const digests = task.tokenDigests.map((e) =>
      e.partyId === party.id ? { ...e, sessionActive: false } : e,
    );
    digests.push({
      partyId: party.id,
      digest: digestToken(token),
      storeId: contract.storeId,
      expiresAt: new Date(Date.now() + ttlMs),
      usedAt: null,
      sessionActive: true,
    });
    await this.taskRepo.update(task.id, { tokenDigests: digests });
    const dataUrl = await QRCode.toDataURL(signUrlFor(token), { width: 320 });
    return { dataUrl, expiresAt: new Date(Date.now() + ttlMs), signUrl: signUrlFor(token), token };
  }

  // ------------------------------------------------ 过期扫描（FR-SIGN-07，@Cron）

  @Cron('*/5 * * * *')
  async expireScan() {
    const tasks = await this.taskRepo
      .createQueryBuilder('t')
      .where("t.status IN ('sent','viewed','partial_signed')")
      .andWhere('t.expire_at < :now', { now: new Date() })
      .getMany();
    for (const task of tasks) {
      await this.taskRepo.manager.transaction(async (manager) => {
        await manager.query('SELECT id FROM ec_sign_task WHERE id = $1 FOR UPDATE', [task.id]);
        const fresh = await manager.findOne(EcSignTask, { where: { id: task.id } });
        if (!fresh || !['sent', 'viewed', 'partial_signed'].includes(fresh.status)) return;
        const contract = await manager.findOne(EcContract, { where: { id: fresh.contractId } });
        if (contract && contract.status === 'signing') {
          await manager.update(EcContract, contract.id, {
            status: 'pending_sign',
            signStatus: 'expired',
          });
        }
        await manager.update(EcSignTask, fresh.id, { status: 'expired' });
        if (contract) {
          await this.evidence.appendAction({ contractNo: contract.contractNo, action: 'expire' });
        }
      });
    }
    if (tasks.length) this.logger.log(`过期扫描处理 ${tasks.length} 个任务`);
  }

  async contractNoOfTask(taskId: number): Promise<string> {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) throw new NotFoundException('签署任务不存在');
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    if (!contract) throw new NotFoundException('合同不存在');
    return contract.contractNo;
  }

  // ------------------------------------------------ 列表/详情（契约 2.4）

  async findTasks(query: Record<string, any>) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const qb = this.taskRepo.createQueryBuilder('t');
    if (query.contractId) qb.andWhere('t.contract_id = :c', { c: query.contractId });
    if (query.status) qb.andWhere('t.status = :s', { s: query.status });
    qb.orderBy('t.id', 'DESC').skip((page - 1) * pageSize).take(pageSize);
    const [list, total] = await qb.getManyAndCount();
    // BUG-001 修复：列表补 contractNo/contractTitle（契约 2.4）
    const cids = [...new Set(list.map((t) => t.contractId))];
    const contracts = cids.length
      ? await this.contractRepo.find({ where: { id: In(cids) } })
      : [];
    const cMap = new Map(contracts.map((c) => [Number(c.id), c] as [number, typeof c]));
    return {
      list: list.map((t) => ({
        id: t.id,
        taskNo: t.taskNo,
        contractId: t.contractId,
        contractNo: cMap.get(t.contractId)?.contractNo ?? null,
        contractTitle: cMap.get(t.contractId)?.title ?? null,
        status: t.status,
        signMode: t.signMode,
        expireAt: t.expireAt,
        completedAt: t.completedAt,
        createdAt: t.createdAt,
      })),
      total,
      page,
      pageSize,
    };
  }

  async findTask(taskId: number) {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    const contract = await this.contractRepo.findOne({ where: { id: task.contractId } });
    const parties = await this.partyRepo.find({
      where: { contractId: task.contractId },
      order: { signOrder: 'ASC' },
    });
    return {
      id: task.id,
      taskNo: task.taskNo,
      contractId: task.contractId,
      contractNo: contract?.contractNo,
      contractTitle: contract?.title,
      status: task.status,
      signMode: task.signMode,
      expireAt: task.expireAt,
      completedAt: task.completedAt,
      revokeReason: task.revokeReason,
      createdAt: task.createdAt,
      parties: parties.map((p) => ({
        partyId: p.id,
        partyKey: p.partyKey,
        partyName: p.partyName,
        signOrder: p.signOrder,
        signStatus: p.signStatus,
        signedAt: p.signedAt,
        declineReason: p.declineReason,
        qrActive: task.tokenDigests.some(
          (e) =>
            e.partyId === p.id &&
            e.sessionActive &&
            asDate(e.expiresAt).getTime() > Date.now() &&
            !e.usedAt,
        ),
        tokenExpiresAt: (() => {
          const e = task.tokenDigests
            .filter((x) => x.partyId === p.id && x.sessionActive)
            .sort((a, b) => asDate(b.expiresAt).getTime() - asDate(a.expiresAt).getTime())[0];
          return e ? asDate(e.expiresAt) : null;
        })(),
      })),
    };
  }
}
