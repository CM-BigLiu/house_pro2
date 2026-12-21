import { BadRequestException, GoneException } from '@nestjs/common';
import { CONTRACT_STATUS_TRANSITIONS, EC_ERRORS } from '../econtract.constants';

/**
 * 合同状态机（需规 4.1 冻结）：纯函数便于全矩阵测试。
 * 所有状态变更必须经 assertTransition 校验；非法迁移统一 410 [EC_CONTRACT_STATUS_INVALID]。
 */
export function assertTransition(from: string, to: string): void {
  const allowed = CONTRACT_STATUS_TRANSITIONS[from];
  if (!allowed || !allowed.includes(to)) {
    throw new GoneException(
      `${EC_ERRORS.CONTRACT_STATUS_INVALID}：${from} → ${to}`,
    );
  }
}

/** 审批开关（一期 env，默认关：draft 提交直达 pending_sign，需规 4.1） */
export function approvalEnabled(): boolean {
  return (process.env.ECONTRACT_APPROVAL_ENABLED || 'false') === 'true';
}

/** 合同是否处于"活跃"（防重口径，与 uq_ec_contract_active 部分索引一致） */
export const ACTIVE_STATUSES = [
  'draft',
  'pending_approval',
  'pending_sign',
  'signing',
  'effective',
] as const;

export function isActive(status: string): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

/** 金额入参清洗（字符串两位小数入库口径） */
export function normalizeAmount(v: string | undefined | null): string | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) {
    throw new BadRequestException('金额格式无效');
  }
  return n.toFixed(2);
}

/** 校验续签/日期类字段：结束必须晚于开始 */
export function assertDateRange(start?: string | null, end?: string | null): void {
  if (start && end && String(end) <= String(start)) {
    throw new BadRequestException('结束日期必须晚于开始日期');
  }
}
