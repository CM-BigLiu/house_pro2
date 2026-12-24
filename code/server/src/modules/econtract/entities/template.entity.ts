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

/** 电子合同通用文件登记（ECStorageService 落盘记录；hash+usage 唯一防重复登记） */
@Entity('ec_file')
@Index(['hash', 'usage'], { unique: true })
export class EcFile {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'file_name', length: 255 }) fileName: string;
  @Column({ name: 'storage_path', length: 500 }) storagePath: string;
  @Column({ length: 64 }) hash: string;
  @Column({ length: 100 }) mime: string;
  @Column({ type: 'bigint' }) size: string;
  /** template_pdf | paper_scan | contract_attachment | sign_signature | evidence */
  @Column({ length: 30 }) usage: string;
  @Column({ name: 'page_count', type: 'int', nullable: true }) pageCount: number | null;
  @Column({ name: 'created_by' }) createdBy: number;
  @CreateDateColumn() createdAt: Date;
}

/** 合同模板：PDF 底稿一次上传 + 打孔位配置；发布后不可变（发布校验见模板服务） */
@Entity('ec_contract_template')
@Index(['code'], { unique: true })
@Index(['name', 'bizType'], { unique: true })
export class EcContractTemplate {
  @PrimaryGeneratedColumn() id: number;
  @Column({ length: 50 }) code: string;
  @Column({ length: 100 }) name: string;
  @Column({ name: 'biz_type', length: 20 }) bizType: string;
  @Column({ length: 50, nullable: true }) category: string | null;
  /** 声明的参与方槽位，如 ["self_company","landlord_1","tenant_1"] */
  @Column({ name: 'party_slots', type: 'jsonb' }) partySlots: string[];
  @Column({ name: 'pdf_file_id', type: 'bigint', nullable: true }) pdfFileId: number | null;
  @Column({ name: 'pdf_page_count', type: 'int', nullable: true }) pdfPageCount: number | null;
  /** draft | published | disabled */
  @Column({ length: 20, default: 'draft' }) status: string;
  @Column({ length: 500, nullable: true }) description: string | null;
  @Column({ name: 'disable_reason', length: 200, nullable: true }) disableReason: string | null;
  @Column({ name: 'created_by' }) createdBy: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

/** 模板打孔位：坐标为 PDF 原生 pt；(template_id, party_key, sort) 唯一 */
@Entity('ec_sign_hole')
@Index(['templateId', 'partyKey', 'sort'], { unique: true })
export class EcSignHole {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'template_id', type: 'bigint' }) templateId: number;
  @ManyToOne(() => EcContractTemplate, { createForeignKeyConstraints: true })
  @JoinColumn({ name: 'template_id' })
  template: EcContractTemplate;
  /** 槽位：tenant_1 / landlord_1 / self_company */
  @Column({ name: 'party_key', length: 50 }) partyKey: string;
  /** signature | date | text */
  @Column({ name: 'hole_type', length: 20 }) holeType: string;
  /** 文本字段键（holeType=text 时使用），见 EC_TEXT_FIELDS */
  @Column({ name: 'field_key', length: 50, nullable: true }) fieldKey: string | null;
  @Column({ name: 'page_no', type: 'int' }) pageNo: number;
  @Column({ type: 'int' }) x: number;
  @Column({ type: 'int' }) y: number;
  @Column({ type: 'int' }) width: number;
  @Column({ type: 'int' }) height: number;
  @Column({ default: true }) required: boolean;
  @Column({ length: 100, nullable: true }) label: string | null;
  @Column({ type: 'int', default: 0 }) sort: number;
}
