import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PDFDocument } from 'pdf-lib';
import { EcFile } from '../entities/template.entity';
import { FILE_USAGE_RULES, EC_ERRORS } from '../econtract.constants';

const MAX_PDF_PAGES = 50;

/**
 * 电子合同本地文件存储（技术方案校验 P0①）：
 * 落盘 {root}/{usage}/{yyyyMM}/{ulid}.{ext} + SHA-256 + 白名单与大小校验；
 * evidence 目录仅追加写（无删除/覆盖路径）。不动存量 UploadController。
 */
@Injectable()
export class EcStorageService {
  private root: string;

  constructor(
    @InjectRepository(EcFile) private readonly fileRepo: Repository<EcFile>,
  ) {
    this.root = process.env.ECONTRACT_STORAGE_ROOT || join(process.cwd(), 'storage', 'econtract');
  }

  private hash(buf: Buffer): string {
    return createHash('sha256').update(buf).digest('hex');
  }

  /**
   * MIME 兜底：部分浏览器/桌面环境对本地文件识别为 application/octet-stream 或空，
   * 此时按扩展名推导，避免误判"文件类型不支持"（内容仍按白名单与魔数校验）。
   */
  private resolveMime(mimetype?: string, filename?: string): string {
    const raw = String(mimetype || '').trim().toLowerCase();
    const generic = !raw || raw === 'application/octet-stream' || raw === 'binary/octet-stream';
    if (!generic) return raw;
    const ext = String(filename || '').toLowerCase().split('.').pop() || '';
    const byExt: Record<string, string> = {
      pdf: 'application/pdf',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
    };
    return byExt[ext] || raw;
  }

  /** 校验并落盘；返回 ec_file 记录。fileType 由调用方按 usage 白名单收敛。 */
  async save(usage: string, file: { buffer: Buffer; originalname?: string; mimetype?: string }): Promise<EcFile> {
    const rule = FILE_USAGE_RULES[usage];
    if (!rule) throw new BadRequestException(EC_ERRORS.FILE_TYPE_INVALID);
    const mime = this.resolveMime(file.mimetype, file.originalname);
    if (!rule.mimes.includes(mime)) throw new BadRequestException(EC_ERRORS.FILE_TYPE_INVALID);
    const buf = file.buffer;
    if (!buf || buf.length === 0) throw new BadRequestException(EC_ERRORS.FILE_TYPE_INVALID);
    if (buf.length > rule.maxSize) throw new GoneException(EC_ERRORS.FILE_TOO_LARGE);

    let pageCount: number | null = null;
    if (mime === 'application/pdf') {
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
        throw new BadRequestException(EC_ERRORS.TEMPLATE_PDF_INVALID);
      }
      // pdf-lib 解析：损坏/加密 PDF 抛错（含 /Encrypt 字典），页数精确计数
      try {
        const doc = await PDFDocument.load(buf, {
          ignoreEncryption: false,
          throwOnInvalidObject: true,
        });
        pageCount = doc.getPageCount();
      } catch {
        throw new BadRequestException(EC_ERRORS.TEMPLATE_PDF_INVALID);
      }
      if (pageCount <= 0 || pageCount > MAX_PDF_PAGES) {
        throw new BadRequestException(EC_ERRORS.TEMPLATE_PDF_INVALID);
      }
    }

    const hash = this.hash(buf);
    const existed = await this.fileRepo.findOne({ where: { hash, usage } });
    if (existed) {
      if (existsSync(this.getAbsPath(existed.storagePath))) return existed;
      // 登记行存在但文件缺失（存储根变更场景）：按新路径落盘并更新登记，复用唯一行
      const yyyyMM2 = new Date().toISOString().slice(0, 7).replace('-', '');
      const rel2 = `${usage}/${yyyyMM2}/${randomUUID()}.${mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : 'jpg'}`;
      const abs2 = this.getAbsPath(rel2);
      await mkdir(dirname(abs2), { recursive: true });
      await writeFile(abs2, buf, { flag: 'wx' });
      await this.fileRepo.update(existed.id, { storagePath: rel2 });
      return { ...existed, storagePath: rel2 };
    }

    const ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : 'jpg';
    const yyyyMM = new Date().toISOString().slice(0, 7).replace('-', '');
    const relPath = `${usage}/${yyyyMM}/${randomUUID()}.${ext}`;
    const abs = this.getAbsPath(relPath);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, buf, { flag: 'wx' });
    return this.fileRepo.save(
      this.fileRepo.create({
        fileName: String(file.originalname || relPath).slice(0, 255),
        storagePath: relPath,
        hash,
        mime,
        size: String(buf.length),
        usage,
        pageCount,
        createdBy: 0, // 由控制器写入当前员工
      }),
    );
  }

  async load(id: number): Promise<{ record: EcFile; buffer: Buffer }> {
    const record = await this.fileRepo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('文件不存在');
    const abs = this.getAbsPath(record.storagePath);
    if (!existsSync(abs)) throw new NotFoundException('文件已缺失');
    const buffer = await readFile(abs);
    if (this.hash(buffer) !== record.hash) {
      throw new GoneException('[EC_EVIDENCE_BROKEN] 文件完整性校验失败');
    }
    return { record, buffer };
  }

  /** 只取登记记录（不读盘校验），用于详情展示 hash */
  async fileRecord(id: number): Promise<EcFile | null> {
    return this.fileRepo.findOne({ where: { id } });
  }

  /**
   * 内部产物登记（服务端生成的签署版 PDF 等）：落盘 + ec_file 登记 + 去重。
   * 与 save() 的差异：内容可信（非用户上传），跳过 MIME/页数校验。
   */
  async registerBuffer(
    usage: string,
    buf: Buffer,
    fileName: string,
    createdBy: number,
  ): Promise<EcFile> {
    const hash = this.hash(buf);
    const existed = await this.fileRepo.findOne({ where: { hash, usage } });
    if (existed && existsSync(this.getAbsPath(existed.storagePath))) return existed;
    const yyyyMM = new Date().toISOString().slice(0, 7).replace('-', '');
    const relPath = `${usage}/${yyyyMM}/${randomUUID()}.pdf`;
    const abs = this.getAbsPath(relPath);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, buf, { flag: 'wx' });
    return this.fileRepo.save(
      this.fileRepo.create({
        fileName: fileName.slice(0, 255),
        storagePath: relPath,
        hash,
        mime: 'application/pdf',
        size: String(buf.length),
        usage,
        createdBy,
      }),
    );
  }

  /** evidence 追加写入（WORM）：不存在方可写入，已存在即抛错，绝不覆盖 */
  async appendEvidenceFile(contractNo: string, fileName: string, buf: Buffer): Promise<string> {
    const rel = `evidence/${contractNo}/${fileName}`;
    const abs = this.getAbsPath(rel);
    if (existsSync(abs)) {
      throw new GoneException('[EC_EVIDENCE_BROKEN] 证据文件已存在，禁止覆盖');
    }
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, buf, { flag: 'wx' });
    return rel;
  }

  evidenceDir(contractNo: string): string {
    return this.getAbsPath(`evidence/${contractNo}`);
  }

  /** 追加写 JSONL（存证包动作日志） */
  async appendEvidenceJsonl(contractNo: string, fileName: string, line: unknown): Promise<void> {
    const abs = this.getAbsPath(`evidence/${contractNo}/${fileName}`);
    await mkdir(dirname(abs), { recursive: true });
    const { appendFile } = await import('node:fs/promises');
    await appendFile(abs, JSON.stringify(line) + '\n', 'utf8');
  }

  async stat(relPath: string) {
    const abs = this.getAbsPath(relPath);
    const s = await stat(abs);
    return { abs, size: s.size };
  }

  private getAbsPath(rel: string): string {
    return join(this.root, rel);
  }
}
