import { Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, LessThan, MoreThan } from 'typeorm';
import { EcContract } from '../entities/contract.entity';
import { EcNotification, EcReminder } from '../entities/sign.entity';
import { EventsGateway } from '../../events/events.gateway';

export type NtfType =
  | 'sign_completed'
  | 'sign_declined'
  | 'approval_pending'
  | 'approval_result'
  | 'contract_expire'
  | 'contract_changed'
  | 'contract_terminated_finance'
  | 'sign_remind'
  | 'seal_approval';

/** 站内通知 + WebSocket 触达 + 到期提醒 Cron（FR-NTF-01~04，全部站内无短信） */
@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(EcNotification) private readonly ntfRepo: Repository<EcNotification>,
    @InjectRepository(EcReminder) private readonly reminderRepo: Repository<EcReminder>,
    @InjectRepository(EcContract) private readonly contractRepo: Repository<EcContract>,
    private readonly events: EventsGateway,
  ) {}

  /** 写通知并即时推送（幂等：同收件人+类型+链接 10s 内去重） */
  async notify(input: {
    recipientEmployeeId: number;
    type: NtfType;
    title: string;
    content?: string;
    link?: string;
  }) {
    const recent = await this.ntfRepo.findOne({
      where: {
        recipientEmployeeId: input.recipientEmployeeId,
        type: input.type,
        ...(input.link ? { link: input.link } : {}),
        createdAt: MoreThan(new Date(Date.now() - 10000)),
      },
    });
    if (recent) return recent;
    const saved = await this.ntfRepo.save(this.ntfRepo.create(input));
    try {
      this.events.emitToUser(input.recipientEmployeeId, 'econtract:notification', {
        id: saved.id,
        type: saved.type,
        title: saved.title,
        link: saved.link,
        createdAt: saved.createdAt,
      });
    } catch {
      // 在线推送失败不影响持久化（下次登录弹层可见）
    }
    return saved;
  }

  /** 未读数（C-11：登录基线/已读后校准；COUNT 走 recipient 索引前缀） */
  async unreadCount(employeeId: number): Promise<{ count: number }> {
    const count = await this.ntfRepo.count({
      where: { recipientEmployeeId: employeeId, readAt: IsNull() },
    });
    return { count };
  }

  /** 我的站内通知（契约 2.6） */
  async findMine(query: {
    employeeId: number;
    page?: number;
    pageSize?: number;
    type?: string;
    unreadOnly?: boolean | string;
  }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const qb = this.ntfRepo.createQueryBuilder('n')
      .where('n.recipient_employee_id = :u', { u: query.employeeId });
    if (query.type) qb.andWhere('n.type = :t', { t: query.type });
    if (query.unreadOnly === '1' || query.unreadOnly === true) {
      qb.andWhere('n.read_at IS NULL');
    }
    // 未读优先、时间倒序（跨页一致，由数据库排序保证）
    qb.addSelect('CASE WHEN n.readAt IS NULL THEN 0 ELSE 1 END', 'unread_rank')
      .orderBy('unread_rank', 'ASC')
      .addOrderBy('n.id', 'DESC')
      .skip((page - 1) * pageSize).take(pageSize);
    const [list, total] = await qb.getManyAndCount();
    return { list, total, page, pageSize };
  }

  async markRead(id: number, employeeId: number) {
    const n = await this.ntfRepo.findOne({ where: { id, recipientEmployeeId: employeeId } });
    if (!n) throw new NotFoundException('通知不存在');
    if (!n.readAt) {
      await this.ntfRepo.update(id, { readAt: new Date() });
    }
    return { id };
  }

  async markAllRead(employeeId: number) {
    await this.ntfRepo.update(
      { recipientEmployeeId: employeeId, readAt: IsNull() },
      { readAt: new Date() },
    );
    return { ok: true };
  }

  /** 解除协议生效（BK-06/F3）：发起人+财务站内通知，携带结算要素摘要（不生成账单） */
  async protocolTerminated(origin: EcContract, protocol: EcContract) {
    await this.notify({
      recipientEmployeeId: origin.ownerEmployeeId,
      type: 'contract_terminated_finance',
      title: `合同 ${origin.contractNo} 已解除（${protocol.contractNo} 生效）`,
      content: `财务提示：${protocol.remark ?? ''}；请人工核对结算与账单处理。`,
      link: '/econtract/contract',
    });
  }

  /** 到期提醒（FR-NTF-03）：60/30/7/0/-7 节点，(contract_id,node) 防重，续签/终止/归档停发 */
  @Cron('30 8 * * *')
  async dueReminders() {
    const today = new Date();
    const nodes = [
      { node: '60', offset: 60 },
      { node: '30', offset: 30 },
      { node: '7', offset: 7 },
      { node: '0', offset: 0 },
      { node: '-7', offset: -7 },
    ];
    let sent = 0;
    for (const n of nodes) {
      const target = new Date(today);
      target.setDate(target.getDate() + n.offset);
      const dayKey = target.toISOString().slice(0, 10);
      const contracts = await this.contractRepo.find({
        where: {
          status: In(['effective', 'expiring']),
          endDate: dayKey,
          renewFlag: false,
        },
      });
      for (const c of contracts) {
        if (c.archiveStatus !== 'none') continue;
        try {
          // R2-1 修复（spec-pm 2026-12-21）：通知送达时刻落值，notified_at 与 notification.createdAt 同刻
          const sentAt = new Date();
          await this.reminderRepo.insert({
            contractId: c.id,
            node: n.node,
            status: 'sent',
            notifiedAt: sentAt,
          });
          // R2-2 修复（spec-pm 2026-12-21）：逾期节点（offset<0）独立口径，不再与正节点共用"天内到期"
          const dueTitle =
            n.offset === 0
              ? '今日到期'
              : n.offset > 0
                ? `${n.offset} 天内到期`
                : `已逾期 ${Math.abs(n.offset)} 天`;
          await this.notify({
            recipientEmployeeId: c.ownerEmployeeId,
            type: 'contract_expire',
            title: `合同 ${c.contractNo} ${dueTitle}`,
            content: `${c.title}，结束日期 ${c.endDate}${n.offset < 0 ? '，已逾期，请立即处理续租或退租' : '，请跟进续签或退租'}`,
            link: `/econtract/contract`,
          });
          sent += 1;
        } catch {
          // (contract_id,node) 唯一冲突 = 已提醒过，跳过
        }
      }
    }
    if (sent) void sent;
    return sent;
  }

  /** 供 SignService 挂接：签署完成 / 拒签通知发起人 */
  async onSignEvent(contractId: number, event: 'completed' | 'declined', ownerEmployeeId: number, contractNo: string) {
    if (event === 'completed') {
      await this.notify({
        recipientEmployeeId: ownerEmployeeId,
        type: 'sign_completed',
        title: `合同 ${contractNo} 各方签署完成，已生效`,
        link: '/econtract/contract',
      });
    } else {
      await this.notify({
        recipientEmployeeId: ownerEmployeeId,
        type: 'sign_declined',
        title: `合同 ${contractNo} 有参与方拒签，请跟进`,
        link: '/econtract/sign',
      });
    }
  }
}
