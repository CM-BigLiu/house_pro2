import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { encryptedTransformer } from '../../../common/transformers/encrypted.transformer';
import { EcContractTemplate, EcFile } from './template.entity';

/** 合同实例：由模板自动实例化（自动编号 + 复制模板 PDF 为实例文件） */
@Entity('ec_contract')
@Index(['contractNo'], { unique: true })
@Index(['status', 'endDate'])
@Index(['storeId', 'ownerEmployeeId'])
@Index(['customerId'])
export class EcContract {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'contract_no', length: 50 }) contractNo: string;
  @Column({ length: 200 }) title: string;
  @Column({ name: 'biz_type', length: 20 }) bizType: string;
  @Column({ name: 'contract_type', length: 20, nullable: true }) contractType: string | null;
  @Column({ name: 'template_id', type: 'bigint' }) templateId: number;
  @ManyToOne(() => EcContractTemplate)
  @JoinColumn({ name: 'template_id' })
  template: EcContractTemplate;
  /** draft|pending_approval|pending_sign|signing|effective|changing|expiring|expired|terminated|voided|archived */
  @Column({ length: 20, default: 'draft' }) status: string;
  /** not_sent|signing|completed|declined|expired|revoked */
  @Column({ name: 'sign_status', length: 20, default: 'not_sent' }) signStatus: string;
  /** electronic | paper */
  @Column({ name: 'sign_channel', length: 10, default: 'electronic' }) signChannel: string;
  @Column({ name: 'property_id', type: 'int', nullable: true }) propertyId: number | null;
  @Column({ name: 'room_id', type: 'int', nullable: true }) roomId: number | null;
  @Column({ name: 'customer_id', type: 'int', nullable: true }) customerId: number | null;
  @Column({ name: 'deal_id', type: 'int', nullable: true }) dealId: number | null;
  @Column({ name: 'checkout_id', type: 'int', nullable: true }) checkoutId: number | null;
  @Column({ name: 'parent_contract_id', type: 'bigint', nullable: true }) parentContractId: number | null;
  @Column({ name: 'party_a_name', length: 100, nullable: true }) partyAName: string | null;
  @Column({ name: 'party_b_name', length: 100, nullable: true }) partyBName: string | null;
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true }) amount: string | null;
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true }) deposit: string | null;
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true }) commission: string | null;
  @Column({ name: 'payment_method', length: 50, nullable: true }) paymentMethod: string | null;
  @Column({ name: 'free_rent_days', type: 'int', nullable: true }) freeRentDays: number | null;
  @Column({ name: 'start_date', type: 'date', nullable: true }) startDate: string | null;
  @Column({ name: 'end_date', type: 'date', nullable: true }) endDate: string | null;
  @Column({ name: 'effective_date', type: 'date', nullable: true }) effectiveDate: string | null;
  @Column({ name: 'sign_deadline', type: 'date', nullable: true }) signDeadline: string | null;
  @Column({ name: 'evidence_status', length: 20, nullable: true }) evidenceStatus: string | null;
  @Column({ name: 'archive_status', length: 20, default: 'none' }) archiveStatus: string;
  @Column({ name: 'renew_flag', type: 'boolean', default: false }) renewFlag: boolean;
  @Column({ name: 'owner_employee_id' }) ownerEmployeeId: number;
  @Column({ name: 'store_id' }) storeId: number;
  @Column({ name: 'group_id', type: 'int', nullable: true }) groupId: number | null;
  @Column({ length: 500, nullable: true }) remark: string | null;
  @Column({ name: 'created_by' }) createdBy: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

/** 合同参与方：(contract_id, party_key) 唯一；身份证/手机号加密存储 */
@Entity('ec_contract_party')
@Index(['contractId', 'partyKey'], { unique: true })
export class EcContractParty {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  @ManyToOne(() => EcContract)
  @JoinColumn({ name: 'contract_id' })
  contract: EcContract;
  @Column({ name: 'party_key', length: 50 }) partyKey: string;
  /** self_company|landlord|tenant|buyer|seller|company|guarantor|agent（+槽位序号在 partyKey 中） */
  @Column({ name: 'party_type', length: 20 }) partyType: string;
  @Column({ name: 'party_name', length: 100 }) partyName: string;
  @Column({ name: 'id_type', length: 20, nullable: true }) idType: string | null;
  @Column({ name: 'id_no', length: 255, nullable: true, transformer: encryptedTransformer })
  idNo: string | null;
  @Column({ length: 255, nullable: true, transformer: encryptedTransformer })
  phone: string | null;
  @Column({ name: 'sign_order', type: 'int', default: 0 }) signOrder: number;
  /** pending|notified|viewed|signed|declined|expired */
  @Column({ name: 'sign_status', length: 20, default: 'pending' }) signStatus: string;
  @Column({ name: 'signed_at', type: 'timestamptz', nullable: true }) signedAt: Date | null;
  @Column({ name: 'decline_reason', length: 500, nullable: true }) declineReason: string | null;
}

/** 合同文件关联：instance|signed|paper|evidence；hash 为落档快照 */
@Entity('ec_contract_file')
@Index(['contractId', 'fileType', 'fileId'], { unique: true })
export class EcContractFile {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  @ManyToOne(() => EcContract)
  @JoinColumn({ name: 'contract_id' })
  contract: EcContract;
  @Column({ name: 'file_type', length: 20 }) fileType: string;
  @Column({ name: 'file_id', type: 'bigint' }) fileId: number;
  @ManyToOne(() => EcFile)
  @JoinColumn({ name: 'file_id' })
  file: EcFile;
  @Column({ name: 'file_hash', length: 64 }) fileHash: string;
  @CreateDateColumn() createdAt: Date;
}

/** 合同关联链：renew（续签）/void_reference（作废引用） */
@Entity('ec_contract_relation')
@Index(['contractId', 'relationType', 'relatedId'], { unique: true })
export class EcContractRelation {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'contract_id', type: 'bigint' }) contractId: number;
  @Column({ name: 'relation_type', length: 20 }) relationType: string;
  @Column({ name: 'related_id', type: 'bigint' }) relatedId: number;
  @CreateDateColumn() createdAt: Date;
}
