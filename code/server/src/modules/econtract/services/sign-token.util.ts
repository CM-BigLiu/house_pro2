import { createHash, randomBytes } from 'node:crypto';

/** token 明文：32 字节 hex（256bit）；库中只存 SHA-256 摘要（契约 C-06） */
export function generateSignToken(): string {
  return randomBytes(32).toString('hex');
}

export function digestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** token 默认 TTL（分钟），5–15 可配（需规 D7） */
export function tokenTtlMinutes(): number {
  const v = Number(process.env.ECONTRACT_TOKEN_TTL_MIN || 15);
  if (!Number.isFinite(v) || v < 5 || v > 15) return 15;
  return Math.floor(v);
}

/** 二维码内容：门店内网前端页 URL（D7：编码的是 H5 页面地址，非 API） */
export function signUrlFor(token: string): string {
  const base = (process.env.ECONTRACT_SIGN_BASE_URL || '').replace(/\/$/, '');
  return `${base}/sign/${token}`;
}

export interface TokenDigestEntry {
  partyId: number;
  digest: string;
  storeId: number;
  expiresAt: Date;
  usedAt: Date | null;
  sessionActive: boolean;
}
