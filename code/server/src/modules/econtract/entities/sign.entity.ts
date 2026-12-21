import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EcContract } from './contract.entity';

/**
 * 签署任务：token 明文不落库（契约 C-06），token_digests 只存 SHA-256 摘要。
 * digest 项：{ partyId, digest, storeId, expiresAt, usedAt, sessionActive }
 */
@Entity('ec_sign_task')
@Index(['taskNo'], { unique: true })
@Index(['contractId', 'batchNo'], { unique: true })
export class EcSignTask {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'task_no', length: 100 }) taskNo: string;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  @ManyToOne(() => EcContract)
  @JoinColumn({ name: 'contract_id' })
  contract: EcContract;
  @Column({ name: 'batch_no', type: 'int' }) batchNo: number;
  /** created|sent|viewed|partial_signed|completed|declined|expired|revoked|failed */
  @Column({ length: 20, default: 'sent' }) status: string;
  /** sequential | parallel */
  @Column({ name: 'sign_mode', length: 20, default: 'sequential' }) signMode: string;
  @Column({ name: 'expire_at', type: 'timestamptz', nullable: true }) expireAt: Date | null;
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true }) sentAt: Date | null;
  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true }) completedAt: Date | null;
  @Column({ name: 'revoke_reason', length: 500, nullable: true }) revokeReason: string | null;
  @Column({ name: 'token_digests', type: 'jsonb', default: [] })
  tokenDigests: { partyId: number; digest: string; storeId: number; expiresAt: Date; usedAt: Date | null; sessionActive: boolean }[];
  @Column({ name: 'created_by' }) createdBy: number;
  @CreateDateColumn() createdAt: Date;
}

/** 签署动作日志（追加写；provider/certificate_sn/tsa 为域 B 预留字段，D5） */
@Entity('ec_sign_record')
@Index(['taskId', 'actionAt'])
@Index(['contractId'])
export class EcSignRecord {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'task_id', type: 'bigint' }) taskId: number;
  @ManyToOne(() => EcSignTask)
  @JoinColumn({ name: 'task_id' })
  task: EcSignTask;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  @Column({ name: 'party_id', type: 'bigint', nullable: true }) partyId: number | null;
  /** send|view|sign|decline|revoke|expire */
  @Column({ length: 20 }) action: string;
  @Column({ name: 'action_at', type: 'timestamptz', default: () => 'now()' }) actionAt: Date;
  @Column({ length: 50, nullable: true }) ip: string | null;
  @Column({ name: 'user_agent', length: 500, nullable: true }) userAgent: string | null;
  @Column({ name: 'file_hash', length: 64, nullable: true }) fileHash: string | null;
  @Column({ length: 30, nullable: true }) provider: string | null;
  @Column({ name: 'certificate_sn', length: 100, nullable: true }) certificateSn: string | null;
  @Column({ length: 50, nullable: true }) tsa: string | null;
  @Column({ name: 'evidence_version', length: 10, default: '1.0' }) evidenceVersion: string;
  @CreateDateColumn() createdAt: Date;
}

/** 合同操作留痕（前后值 JSON；追加写） */
@Entity('ec_contract_event')
@Index(['contractId', 'createdAt'])
export class EcContractEvent {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  @Column({ length: 30 }) action: string;
  @Column({ name: 'operator_id' }) operatorId: number;
  @Column({ name: 'operator_name', length: 50 }) operatorName: string;
  @Column({ type: 'jsonb', nullable: true }) detail: Record<string, unknown> | null;
  @Column({ length: 50, nullable: true }) ip: string | null;
  @CreateDateColumn() createdAt: Date;
}

/** 到期提醒：(contract_id, node) 唯一；node ∈ 60|30|7|0|-7 */
@Entity('ec_reminder')
@Index(['contractId', 'node'], { unique: true })
export class EcReminder {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  @ManyToOne(() => EcContract)
  @JoinColumn({ name: 'contract_id' })
  contract: EcContract;
  @Column({ length: 10 }) node: string;
  @Column({ length: 20, default: 'sent' }) status: string;
  @Column({ name: 'notified_at', type: 'timestamptz', nullable: true }) notifiedAt: Date | null;
  @CreateDateColumn() createdAt: Date;
}

/** 验签记录：checks 为分项明细 JSON */
@Entity('ec_verify_log')
@Index(['contractId', 'createdAt'])
export class EcVerifyLog {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  /** pass | fail */
  @Column({ length: 10 }) result: string;
  @Column({ type: 'jsonb', nullable: true }) checks: unknown | null;
  @Column({ name: 'verified_by' }) verifiedBy: number;
  @CreateDateColumn() createdAt: Date;
}

/** 站内通知（一期由顶栏红点+弹层承接；无短信通道） */
@Entity('ec_notification')
@Index(['recipientEmployeeId', 'createdAt'])
export class EcNotification {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'recipient_employee_id' }) recipientEmployeeId: number;
  @Column({ length: 30 }) type: string;
  @Column({ length: 200 }) title: string;
  @Column({ length: 500, nullable: true }) content: string | null;
  @Column({ length: 200, nullable: true }) link: string | null;
  @Column({ name: 'read_at', type: 'timestamptz', nullable: true }) readAt: Date | null;
  @CreateDateColumn() createdAt: Date;
}
