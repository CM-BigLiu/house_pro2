import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Audit } from '../../../common/decorators/audit.decorator';
import { EcStorageService } from '../services/ec-storage.service';
import { EcFile } from '../entities/template.entity';
import { FILE_USAGE_RULES } from '../econtract.constants';

/** 契约 2.1/2.2：电子合同文件上传与流式下载（绕过统一响应包，@Res 直写） */
@Controller('econtract')
@UseGuards(JwtAuthGuard)
export class EcFilesController {
  constructor(
    private readonly storage: EcStorageService,
    @InjectRepository(EcFile) private readonly fileRepo: Repository<EcFile>,
  ) {}

  @Post('files')
  @UseInterceptors(FileInterceptor('file'))
  @Audit('econtract', 'file:upload', { objectType: 'file' })
  async upload(
    @UploadedFile() file: any,
    @Query('usage') usage: string,
    @CurrentUser() user: any,
  ) {
    if (!file) throw new BadRequestException('请选择文件');
    const rule = FILE_USAGE_RULES[usage];
    if (!rule) throw new BadRequestException('无效的文件用途');
    // 权限随 usage 动态校验（静态装饰器无法按 Query 分支；payload 含 permissions，见 auth.service 签发）
    const perms: string[] = user?.permissions || [];
    if (!perms.includes('*') && !perms.includes(rule.permission)) {
      throw new ForbiddenException(`缺少权限 ${rule.permission}`);
    }
    const saved = await this.storage.save(usage, file);
    const createdBy = user?.employeeId ?? user?.id ?? 0;
    if (saved.createdBy !== createdBy) {
      await this.fileRepo.update(saved.id, { createdBy });
    }
    return {
      fileId: saved.id,
      fileName: saved.fileName,
      hash: saved.hash,
      size: Number(saved.size),
      ...(saved.pageCount ? { pageCount: saved.pageCount } : {}),
    };
  }

  @Get('files/:id')
  async download(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const { record, buffer } = await this.storage.load(id);
    res.setHeader('Content-Type', record.mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(record.fileName)}"`,
    );
    res.end(buffer);
  }
}
