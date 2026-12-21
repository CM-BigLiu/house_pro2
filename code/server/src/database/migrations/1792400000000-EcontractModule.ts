import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 电子合同模块一期建表（需规 v1.1 §6 / 数据模型 20261215：13 张表 + 跨模块联动列）。
 * 唯一索引承载业务防重；跨模块（house_deal/house_checkout）仅加联动列，不建库层外键
 * （仓库存量表均无 FK，遵循现状，防重由唯一索引兜底——数据模型 §4 偏离①）。
 */
export class EcontractModule1792400000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE ec_file (
  id BIGSERIAL PRIMARY KEY,
  file_name VARCHAR(255) NOT NULL,
  storage_path VARCHAR(500) NOT NULL,
  hash VARCHAR(64) NOT NULL,
  mime VARCHAR(100) NOT NULL,
  size BIGINT NOT NULL,
  usage VARCHAR(30) NOT NULL,
  page_count INT NULL,
  created_by INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_file_hash_usage ON ec_file(hash, usage)`);
    await q.query(`CREATE INDEX idx_ec_file_created ON ec_file(created_at)`);

    await q.query(`CREATE TABLE ec_contract_template (
  id BIGSERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(100) NOT NULL,
  biz_type VARCHAR(20) NOT NULL,
  category VARCHAR(50) NULL,
  party_slots JSONB NOT NULL,
  pdf_file_id BIGINT NULL REFERENCES ec_file(id),
  pdf_page_count INT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  description VARCHAR(500) NULL,
  disable_reason VARCHAR(200) NULL,
  created_by INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_template_code ON ec_contract_template(code)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_template_name_biz ON ec_contract_template(name, biz_type)`);
    await q.query(`CREATE INDEX idx_ec_template_status ON ec_contract_template(status)`);

    await q.query(`CREATE TABLE ec_sign_hole (
  id BIGSERIAL PRIMARY KEY,
  template_id BIGINT NOT NULL REFERENCES ec_contract_template(id),
  party_key VARCHAR(50) NOT NULL,
  hole_type VARCHAR(20) NOT NULL,
  page_no INT NOT NULL CHECK (page_no >= 1),
  x INT NOT NULL, y INT NOT NULL, width INT NOT NULL, height INT NOT NULL,
  required BOOLEAN NOT NULL DEFAULT TRUE,
  label VARCHAR(100) NULL,
  sort INT NOT NULL DEFAULT 0
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_hole_tpl_party_sort ON ec_sign_hole(template_id, party_key, sort)`);
    await q.query(`CREATE INDEX idx_ec_hole_template ON ec_sign_hole(template_id)`);

    await q.query(`CREATE TABLE ec_contract (
  id BIGSERIAL PRIMARY KEY,
  contract_no VARCHAR(50) NOT NULL,
  title VARCHAR(200) NOT NULL,
  biz_type VARCHAR(20) NOT NULL,
  contract_type VARCHAR(20) NULL,
  template_id BIGINT NOT NULL REFERENCES ec_contract_template(id),
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  sign_status VARCHAR(20) NOT NULL DEFAULT 'not_sent',
  sign_channel VARCHAR(10) NOT NULL DEFAULT 'electronic',
  property_id INT NULL, room_id INT NULL, customer_id INT NULL,
  deal_id INT NULL, checkout_id INT NULL,
  parent_contract_id BIGINT NULL REFERENCES ec_contract(id),
  party_a_name VARCHAR(100) NULL, party_b_name VARCHAR(100) NULL,
  amount NUMERIC(14,2) NULL, deposit NUMERIC(14,2) NULL, commission NUMERIC(14,2) NULL,
  payment_method VARCHAR(50) NULL, free_rent_days INT NULL,
  start_date DATE NULL, end_date DATE NULL, effective_date DATE NULL, sign_deadline DATE NULL,
  evidence_status VARCHAR(20) NULL,
  archive_status VARCHAR(20) NOT NULL DEFAULT 'none',
  renew_flag BOOLEAN NOT NULL DEFAULT FALSE,
  owner_employee_id INT NOT NULL, store_id INT NOT NULL, group_id INT NULL,
  remark VARCHAR(500) NULL,
  created_by INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_contract_no ON ec_contract(contract_no)`);
    await q.query(`CREATE INDEX idx_ec_contract_list ON ec_contract(status, end_date)`);
    await q.query(`CREATE INDEX idx_ec_contract_scope ON ec_contract(store_id, owner_employee_id)`);
    await q.query(`CREATE INDEX idx_ec_contract_customer ON ec_contract(customer_id)`);
    await q.query(`CREATE INDEX idx_ec_contract_due ON ec_contract(end_date) WHERE status IN ('effective','expiring')`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_contract_active ON ec_contract(customer_id, property_id, room_id, status)
      WHERE status IN ('draft','pending_approval','pending_sign','signing','effective')`);

    await q.query(`CREATE TABLE ec_contract_party (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES ec_contract(id),
  party_key VARCHAR(50) NOT NULL,
  party_type VARCHAR(20) NOT NULL,
  party_name VARCHAR(100) NOT NULL,
  id_type VARCHAR(20) NULL,
  id_no VARCHAR(255) NULL,
  phone VARCHAR(255) NULL,
  sign_order INT NOT NULL DEFAULT 0,
  sign_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  signed_at TIMESTAMPTZ NULL,
  decline_reason VARCHAR(500) NULL
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_party ON ec_contract_party(contract_id, party_key)`);
    await q.query(`CREATE INDEX idx_ec_party_contract ON ec_contract_party(contract_id)`);

    await q.query(`CREATE TABLE ec_contract_file (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES ec_contract(id),
  file_type VARCHAR(20) NOT NULL,
  file_id BIGINT NOT NULL REFERENCES ec_file(id),
  file_hash VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_contract_file ON ec_contract_file(contract_id, file_type, file_id)`);
    await q.query(`CREATE INDEX idx_ec_cfile_contract ON ec_contract_file(contract_id, file_type)`);

    await q.query(`CREATE TABLE ec_contract_relation (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES ec_contract(id),
  relation_type VARCHAR(20) NOT NULL,
  related_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_relation ON ec_contract_relation(contract_id, relation_type, related_id)`);

    await q.query(`CREATE TABLE ec_sign_task (
  id BIGSERIAL PRIMARY KEY,
  task_no VARCHAR(100) NOT NULL,
  contract_id BIGINT NOT NULL REFERENCES ec_contract(id),
  batch_no INT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'sent',
  sign_mode VARCHAR(20) NOT NULL DEFAULT 'sequential',
  expire_at TIMESTAMPTZ NULL,
  sent_at TIMESTAMPTZ NULL,
  completed_at TIMESTAMPTZ NULL,
  revoke_reason VARCHAR(500) NULL,
  token_digests JSONB NOT NULL DEFAULT '[]',
  created_by INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_task_no ON ec_sign_task(task_no)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_task_batch ON ec_sign_task(contract_id, batch_no)`);
    await q.query(`CREATE INDEX idx_ec_task_status ON ec_sign_task(status, expire_at)`);

    await q.query(`CREATE TABLE ec_sign_record (
  id BIGSERIAL PRIMARY KEY,
  task_id BIGINT NOT NULL REFERENCES ec_sign_task(id),
  contract_id BIGINT NOT NULL,
  party_id BIGINT NULL,
  action VARCHAR(20) NOT NULL,
  action_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip VARCHAR(50) NULL,
  user_agent VARCHAR(500) NULL,
  file_hash VARCHAR(64) NULL,
  provider VARCHAR(30) NULL,
  certificate_sn VARCHAR(100) NULL,
  tsa VARCHAR(50) NULL,
  evidence_version VARCHAR(10) NOT NULL DEFAULT '1.0',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE INDEX idx_ec_record_task ON ec_sign_record(task_id, action_at)`);
    await q.query(`CREATE INDEX idx_ec_record_contract ON ec_sign_record(contract_id)`);

    await q.query(`CREATE TABLE ec_contract_event (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL,
  action VARCHAR(30) NOT NULL,
  operator_id INT NOT NULL,
  operator_name VARCHAR(50) NOT NULL,
  detail JSONB NULL,
  ip VARCHAR(50) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE INDEX idx_ec_event_contract ON ec_contract_event(contract_id, created_at)`);

    await q.query(`CREATE TABLE ec_reminder (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES ec_contract(id),
  node VARCHAR(10) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'sent',
  notified_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE UNIQUE INDEX uq_ec_reminder ON ec_reminder(contract_id, node)`);

    await q.query(`CREATE TABLE ec_verify_log (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES ec_contract(id),
  result VARCHAR(10) NOT NULL,
  checks JSONB NULL,
  verified_by INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE INDEX idx_ec_verify_contract ON ec_verify_log(contract_id, created_at)`);

    await q.query(`CREATE TABLE ec_notification (
  id BIGSERIAL PRIMARY KEY,
  recipient_employee_id INT NOT NULL,
  type VARCHAR(30) NOT NULL,
  title VARCHAR(200) NOT NULL,
  content VARCHAR(500) NULL,
  link VARCHAR(200) NULL,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE INDEX idx_ec_notification_user ON ec_notification(recipient_employee_id, created_at)`);

    await q.query(`ALTER TABLE house_deal ADD COLUMN IF NOT EXISTS econtract_id BIGINT NULL`);
    await q.query(`ALTER TABLE house_deal ADD COLUMN IF NOT EXISTS econtract_status VARCHAR(20) NULL`);
    await q.query(`ALTER TABLE house_checkout ADD COLUMN IF NOT EXISTS econtract_id BIGINT NULL`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE house_checkout DROP COLUMN IF EXISTS econtract_id`);
    await q.query(`ALTER TABLE house_deal DROP COLUMN IF EXISTS econtract_status`);
    await q.query(`ALTER TABLE house_deal DROP COLUMN IF EXISTS econtract_id`);
    for (const t of [
      'ec_notification',
      'ec_verify_log',
      'ec_reminder',
      'ec_contract_event',
      'ec_sign_record',
      'ec_sign_task',
      'ec_contract_relation',
      'ec_contract_file',
      'ec_contract_party',
      'ec_contract',
      'ec_sign_hole',
      'ec_contract_template',
      'ec_file',
    ]) {
      await q.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
    }
  }
}
