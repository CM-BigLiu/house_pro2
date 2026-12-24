import { MigrationInterface, QueryRunner } from 'typeorm';

/** 模板文本字段：ec_sign_hole 增加 field_key，用于合同生成时按坐标精确填空 */
export class EcSignHoleFieldKey1792550000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE ec_sign_hole ADD COLUMN IF NOT EXISTS field_key VARCHAR(50) NULL`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE ec_sign_hole DROP COLUMN IF EXISTS field_key`);
  }
}
