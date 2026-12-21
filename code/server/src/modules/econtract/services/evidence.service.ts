import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ZipArchive } from 'archiver';
import { EcStorageService } from './ec-storage.service';

/**
 * 存证包 v1（spec-architect F2 裁决版）：WORM 追加，全程无覆盖。
 * - actions.jsonl：哈希链 {actionNo, action, partyKey, at, ip, ua, prevHash, fileHash}
 * - signed-{seq:03d}.pdf：每签一版追加（逐签叠加会覆盖，违反 WORM）
 * - pack-{seq:03d}.json：版本化全量清单（完成/每次 sign 后刷新）
 * 断 DB 脱库校验：pack-*.json 的清单+SHA-256 + jsonl 哈希链自洽（AC-SIGN-10）。
 */
export interface ActionLine {
  actionNo: number;
  action: string;
  partyKey?: string;
  at: string;
  ip?: string;
  ua?: string;
  prevHash: string;
  fileHash?: string;
}

const GENESIS = '0'.repeat(64);

@Injectable()
export class EvidenceService {
  constructor(private readonly storage: EcStorageService) {}

  private dir(contractNo: string) {
    return this.storage.evidenceDir(contractNo);
  }

  sha256(buf: Buffer): string {
    return createHash('sha256').update(buf).digest('hex');
  }

  private async readLastActionLine(contractNo: string): Promise<ActionLine | null> {
    const file = join(this.dir(contractNo), 'actions.jsonl');
    if (!existsSync(file)) return null;
    const text = await readFile(file, 'utf8');
    const lines = text.trim().split('\n').filter(Boolean);
    if (!lines.length) return null;
    return JSON.parse(lines[lines.length - 1]) as ActionLine;
  }

  /** 追加动作（哈希链）。调用方须在合同行锁内串行调用（F1/F2-3）。 */
  async appendAction(input: {
    contractNo: string;
    action: string;
    partyKey?: string;
    ip?: string;
    ua?: string;
    fileHash?: string;
  }): Promise<ActionLine> {
    const last = await this.readLastActionLine(input.contractNo);
    const line: ActionLine = {
      actionNo: (last?.actionNo ?? 0) + 1,
      action: input.action,
      ...(input.partyKey ? { partyKey: input.partyKey } : {}),
      at: new Date().toISOString(),
      ...(input.ip ? { ip: input.ip } : {}),
      ...(input.ua ? { ua: input.ua.slice(0, 500) } : {}),
      prevHash: last ? this.actionHash(last) : GENESIS,
      ...(input.fileHash ? { fileHash: input.fileHash } : {}),
    };
    await this.storage.appendEvidenceJsonl(input.contractNo, 'actions.jsonl', line);
    return line;
  }

  /** 哈希链行哈希：不含 prevHash 字段的规范化序列化 */
  actionHash(line: ActionLine): string {
    const { prevHash: _ignored, ...rest } = line;
    return this.sha256(Buffer.from(JSON.stringify(rest), 'utf8'));
  }

  /** 写入签名版本文件（不覆盖，序号递增），返回相对路径与哈希 */
  async writeSignedVersion(contractNo: string, seq: number, buf: Buffer) {
    const name = `signed-${String(seq).padStart(3, '0')}.pdf`;
    const abs = join(this.dir(contractNo), name);
    if (existsSync(abs)) {
      throw new NotFoundException(`存证版本已存在：${name}`);
    }
    await this.storage.appendEvidenceFile(contractNo, name, buf);
    return { name, hash: this.sha256(buf) };
  }

  /** 版本化 pack 清单：全量文件+哈希+链头+时间源声明 */
  async writePack(contractNo: string, seq: number, extra?: Record<string, unknown>) {
    const dir = this.dir(contractNo);
    const names = existsSync(dir) ? await readdir(dir) : [];
    const files: { name: string; hash: string; size: number }[] = [];
    for (const name of names.filter((n) => n.startsWith('pack-') ? false : true)) {
      const buf = await readFile(join(dir, name));
      const s = await stat(join(dir, name));
      files.push({ name, hash: this.sha256(buf), size: s.size });
    }
    const last = await this.readLastActionLine(contractNo);
    const pack = {
      schemaVersion: '1.0',
      contractNo,
      timeSource: 'internal-ntp',
      generatedAt: new Date().toISOString(),
      actionCount: last?.actionNo ?? 0,
      chainHead: last ? this.actionHash(last) : GENESIS,
      files,
      ...(extra ?? {}),
    };
    const name = `pack-${String(seq).padStart(3, '0')}.json`;
    await this.storage.appendEvidenceFile(contractNo, name, Buffer.from(JSON.stringify(pack, null, 2), 'utf8'));
    return { name, pack };
  }

  /** 拷贝实例 PDF 入存证目录（首次发起，幂等：已存在则跳过） */
  async ensureInstanceCopy(contractNo: string, instancePdf: Buffer) {
    const abs = join(this.dir(contractNo), 'instance.pdf');
    if (existsSync(abs)) return { name: 'instance.pdf', hash: this.sha256(instancePdf) };
    await this.storage.appendEvidenceFile(contractNo, 'instance.pdf', instancePdf);
    return { name: 'instance.pdf', hash: this.sha256(instancePdf) };
  }

  /** 脱库校验（AC-SIGN-10）：凭目录内 pack-*.json 校验文件完整性与哈希链自洽 */
  async verifyOffline(contractNo: string): Promise<{
    pass: boolean;
    checks: { name: string; pass: boolean; expected?: string; actual?: string }[];
  }> {
    const dir = this.dir(contractNo);
    const checks: { name: string; pass: boolean; expected?: string; actual?: string }[] = [];
    if (!existsSync(dir)) return { pass: false, checks: [{ name: 'evidence 目录存在', pass: false }] };
    const names = await readdir(dir);
    const packs = names.filter((n) => /^pack-\d{3}\.json$/.test(n)).sort();
    checks.push({ name: '存在 pack 清单', pass: packs.length > 0 });
    if (!packs.length) return { pass: false, checks };
    const pack = JSON.parse(await readFile(join(dir, packs[packs.length - 1]), 'utf8'));
    for (const f of pack.files as { name: string; hash: string; size: number }[]) {
      const p = join(dir, f.name);
      if (!existsSync(p)) {
        checks.push({ name: `文件存在 ${f.name}`, pass: false, expected: f.hash });
        continue;
      }
      const buf = await readFile(p);
      const actual = this.sha256(buf);
      checks.push({
        name: `哈希一致 ${f.name}`,
        pass: actual === f.hash,
        expected: f.hash,
        actual,
      });
    }
    // 哈希链逐行验证
    const jsonl = join(dir, 'actions.jsonl');
    if (existsSync(jsonl)) {
      const lines = (await readFile(jsonl, 'utf8')).trim().split('\n').filter(Boolean);
      let prev = GENESIS;
      let chainOk = true;
      let no = 0;
      for (const l of lines) {
        const line = JSON.parse(l) as ActionLine;
        no += 1;
        if (line.actionNo !== no || line.prevHash !== prev) {
          chainOk = false;
          break;
        }
        prev = this.actionHash(line);
      }
      checks.push({ name: 'actions.jsonl 哈希链自洽', pass: chainOk });
      checks.push({ name: '链头与 pack 一致', pass: pack.chainHead === prev });
    }
    return { pass: checks.every((c) => c.pass), checks };
  }

  /** ZIP 打包全目录（下载，流式；archiver 8.x 为纯 ESM 包，方法内动态加载避免顶层 require 影响 jest） */
  async zipToStream(contractNo: string): Promise<import('stream').Readable> {
    const dir = this.dir(contractNo);
    if (!existsSync(dir)) throw new NotFoundException('存证包不存在');
    // Node 22+ 支持 require(esm)；运行时动态加载
    const mod = (await import('archiver')) as unknown as {
      ZipArchive: new (options?: Record<string, unknown>) => ZipArchive;
    };
    const archive = new mod.ZipArchive({ zlib: { level: 6 } });
    archive.directory(dir, `evidence/${contractNo}`);
    void archive.finalize();
    return archive as unknown as import('stream').Readable;
  }

  async signedVersionCount(contractNo: string): Promise<number> {
    const dir = this.dir(contractNo);
    if (!existsSync(dir)) return 0;
    const names = await readdir(dir);
    return names.filter((n) => /^signed-\d{3}\.pdf$/.test(n)).length;
  }
}
