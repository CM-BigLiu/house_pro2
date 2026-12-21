import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('house_checkout')
export class Checkout {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ length: 50, unique: true })
  contractCode: string;

  @Column({ length: 50, nullable: true })
  tenantName: string;

  @Column({ length: 200 })
  houseInfo: string;

  @Column({ name: 'rental_set_id', nullable: true })
  rentalSetId: number;

  @Column({ name: 'rental_room_id', nullable: true })
  rentalRoomId: number;

  @Column({ type: 'date', nullable: true })
  checkoutDate: string;

  @Column({ length: 20, default: 'pending' })
  status: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true, default: 0 })
  settlementAmount: number;

  @Column({ name: 'expected_deposit_amount', type: 'decimal', precision: 12, scale: 2, nullable: true })
  expectedDepositAmount: number;

  @Column({ name: 'confirmed_at', type: 'timestamp', nullable: true })
  confirmedAt: Date;

  @Column({ name: 'completed_at', type: 'timestamp', nullable: true })
  completedAt: Date;

  @Column({ length: 255, nullable: true })
  reason: string;

  @Column({ length: 255, nullable: true })
  remark: string;

  @Column({ name: 'store_id' })
  storeId: number;

  @Column({ name: 'creator_id' })
  creatorId: number;

  /** 电子合同联动列（econtract 模块在解除完成事务内只读回写；一期数据模型 §6.2，与迁移 1792400000000 对齐） */
  @Column({ name: 'econtract_id', type: 'bigint', nullable: true })
  econtractId: number | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
