import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { digestToken, generateSignToken, signUrlFor, tokenTtlMinutes } from './sign-token.util';
import { EvidenceService, type ActionLine } from './evidence.service';
import type { EcStorageService } from './ec-storage.service';

describe('签署 token 工具（C-06/C-07）', () => {
  it('生成 64 位 hex 且不同次不重复', () => {
    const a = generateSignToken();
    const b = generateSignToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it('digest = sha256(token)，可逆不可推', () => {
    const t = generateSignToken();
    const d = digestToken(t);
    expect(d).toBe(createHash('sha256').update(t).digest('hex'));
    expect(d).not.toContain(t);
  });

  it('signUrl 拼接 ECONTRACT_SIGN_BASE_URL（去尾斜杠）', () => {
    process.env.ECONTRACT_SIGN_BASE_URL = 'http://192.168.1.100:5173/';
    expect(signUrlFor('abc')).toBe('http://192.168.1.100:5173/sign/abc');
  });

  it('TTL 默认 15、5–15 区间生效、越界回退 15（D7）', () => {
    delete process.env.ECONTRACT_TOKEN_TTL_MIN;
    expect(tokenTtlMinutes()).toBe(15);
    process.env.ECONTRACT_TOKEN_TTL_MIN = '8';
    expect(tokenTtlMinutes()).toBe(8);
    process.env.ECONTRACT_TOKEN_TTL_MIN = '3';
    expect(tokenTtlMinutes()).toBe(15);
    process.env.ECONTRACT_TOKEN_TTL_MIN = '99';
    expect(tokenTtlMinutes()).toBe(15);
  });
});

/** 临时目录版 storage 桩：只实现 evidence 相关方法 */
function fakeStorage(root: string): EcStorageService {
  return {
    evidenceDir: () => root,
    appendEvidenceFile: async (contractNo: string, name: string, buf: Buffer) => {
      const dir = join(root);
      await mkdir(dir, { recursive: true });
      const { writeFile } = await import('node:fs/promises');
      await writeFile(join(dir, name), buf, { flag: 'wx' });
      return `${contractNo}/${name}`;
    },
    appendEvidenceJsonl: async (_no: string, name: string, line: unknown) => {
      await mkdir(root, { recursive: true });
      const { appendFile } = await import('node:fs/promises');
      await appendFile(join(root, name), JSON.stringify(line) + '\n', 'utf8');
    },
  } as unknown as EcStorageService;
}

describe('存证包 v1（WORM + 哈希链，spec-architect F2）', () => {
  const root = '/tmp/zhanlu/ev-test-evidence';
  let svc: EvidenceService;

  beforeEach(async () => {
    await rm(root, { recursive: true, force: true });
    svc = new EvidenceService(fakeStorage(root));
  });

  it('appendAction 形成链：prevHash 逐行衔接，actionNo 递增', async () => {
    const a1 = await svc.appendAction({ contractNo: 'HT-1', action: 'send' });
    const a2 = await svc.appendAction({ contractNo: 'HT-1', action: 'sign', partyKey: 'tenant_1' });
    const a3 = await svc.appendAction({ contractNo: 'HT-1', action: 'sign', partyKey: 'landlord_1' });
    expect(a1.actionNo).toBe(1);
    expect(a1.prevHash).toBe('0'.repeat(64));
    expect(a2.actionNo).toBe(2);
    expect(a2.prevHash).toBe(svc.actionHash(a1));
    expect(a3.prevHash).toBe(svc.actionHash(a2));
  });

  it('签名版本文件只追加：同名版本二次写入被拒（AC-SIGN-10 无覆盖）', async () => {
    const buf = Buffer.from('pdf-v1');
    await svc.writeSignedVersion('HT-1', 1, buf);
    await expect(svc.writeSignedVersion('HT-1', 1, buf)).rejects.toThrow();
    const ok = await svc.writeSignedVersion('HT-1', 2, Buffer.from('pdf-v2'));
    expect(ok.name).toBe('signed-002.pdf');
  });

  it('脱库校验：文件完整时 pass；篡改任一文件后 fail（AC-SIGN-10/AC-SIGN-11）', async () => {
    await svc.ensureInstanceCopy('HT-1', Buffer.from('instance'));
    await svc.writeSignedVersion('HT-1', 1, Buffer.from('v1'));
    await svc.appendAction({ contractNo: 'HT-1', action: 'sign', fileHash: 'h1' });
    await svc.writePack('HT-1', 1);
    const ok = await svc.verifyOffline('HT-1');
    expect(ok.pass).toBe(true);

    // 篡改 signed-001.pdf
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(root, 'signed-001.pdf'), Buffer.from('tampered'));
    const bad = await svc.verifyOffline('HT-1');
    expect(bad.pass).toBe(false);
    expect(bad.checks.some((c) => c.name.includes('signed-001.pdf') && !c.pass)).toBe(true);
  });

  it('哈希链断裂可检出：删除中间行后 verify fail', async () => {
    await svc.appendAction({ contractNo: 'HT-2', action: 'send' });
    await svc.appendAction({ contractNo: 'HT-2', action: 'sign' });
    await svc.appendAction({ contractNo: 'HT-2', action: 'sign' });
    // 直接改写 jsonl 断链
    const text = (await readFile(join(root, 'actions.jsonl'), 'utf8')).split('\n').filter(Boolean);
    text.splice(1, 1);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(root, 'actions.jsonl'), text.join('\n') + '\n', 'utf8');
    const r = await svc.verifyOffline('HT-2');
    // 无 pack 时按 checks 给出链自检
    expect(r.pass).toBe(false);
  });
});

describe('NotificationService.unreadCount（C-11）', () => {
  it('COUNT 仅统计本人未读（readAt IS NULL）', async () => {
    const calls: Array<[Record<string, unknown>]> = [];
    const fakeRepo = {
      count: async (options: any) => {
        calls.push([options.where]);
        return options?.where?.readAt != null ? 2 : 99; // IsNull() 为 FindOperator 对象（非 null）
      },
    } as never;
    const svc = new (require('./notification.service').NotificationService)(
      fakeRepo, {} as never, {} as never, {} as never,
    );
    const r = await svc.unreadCount(1001);
    expect(r.count).toBe(2);
    expect(calls[0][0]).toMatchObject({ recipientEmployeeId: 1001 });
  });
});
