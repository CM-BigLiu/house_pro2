import { GoneException } from '@nestjs/common';
import { CONTRACT_STATUS_TRANSITIONS } from '../econtract.constants';
import {
  assertTransition,
  isActive,
  normalizeAmount,
  assertDateRange,
} from './contract-state';

const ALL_STATUSES = [
  'draft',
  'pending_approval',
  'pending_sign',
  'signing',
  'effective',
  'changing',
  'expiring',
  'expired',
  'terminated',
  'voided',
  'archived',
];

describe('合同状态机全矩阵（T-S2-02）', () => {
  it('合法迁移全部通过（AC-CT-02 正向）', () => {
    let legal = 0;
    for (const [from, targets] of Object.entries(CONTRACT_STATUS_TRANSITIONS)) {
      for (const to of targets) {
        expect(() => assertTransition(from, to)).not.toThrow();
        legal += 1;
      }
    }
    // 需规 4.1 迁移表实测 21 条：draft 3 / pending_approval 3 / pending_sign 3（含纸质 effective）/ signing 2 / effective 4 / changing 1 / expiring 2 / 归档 3
    expect(legal).toBe(21);
  });

  it('全部非法组合均返回 410 [EC_CONTRACT_STATUS_INVALID]（AC-CT-02 反向）', () => {
    let illegal = 0;
    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        const allowed = CONTRACT_STATUS_TRANSITIONS[from] ?? [];
        if (from === to || allowed.includes(to)) continue;
        illegal += 1;
        try {
          assertTransition(from, to);
          throw new Error(`应拒绝：${from} → ${to}`);
        } catch (e) {
          expect(e).toBeInstanceOf(GoneException);
          expect((e as GoneException).message).toContain(
            '[EC_CONTRACT_STATUS_INVALID]',
          );
        }
      }
    }
    expect(illegal).toBeGreaterThan(80); // 11×11 - 11 自反 - 21 合法
  });

  it('终态无出边（archived 不可再迁移）', () => {
    expect(CONTRACT_STATUS_TRANSITIONS.archived).toBeUndefined();
    expect(() => assertTransition('archived', 'draft')).toThrow(GoneException);
  });

  it('活跃状态口径与部分唯一索引一致', () => {
    expect(isActive('draft')).toBe(true);
    expect(isActive('signing')).toBe(true);
    expect(isActive('effective')).toBe(true);
    expect(isActive('voided')).toBe(false);
    expect(isActive('archived')).toBe(false);
  });

  it('金额清洗：两位小数字符串，非法值拒绝', () => {
    expect(normalizeAmount('1234.5')).toBe('1234.50');
    expect(normalizeAmount('0')).toBe('0.00');
    expect(normalizeAmount('')).toBeNull();
    expect(() => normalizeAmount('-1')).toThrow();
    expect(() => normalizeAmount('abc')).toThrow();
  });

  it('日期区间校验：结束必须晚于开始', () => {
    expect(() => assertDateRange('2026-01-01', '2026-12-31')).not.toThrow();
    expect(() => assertDateRange('2026-12-31', '2026-01-01')).toThrow();
    expect(() => assertDateRange('2026-01-01', '2026-01-01')).toThrow(); // 同日不允许
    expect(() => assertDateRange(undefined, '2026-12-31')).not.toThrow();
  });
});
