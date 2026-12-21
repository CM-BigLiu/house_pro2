import {
  Body,
  Controller,
  Get,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { Audit } from '../../../common/decorators/audit.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EcContract } from '../entities/contract.entity';
import { buildSignStats } from '../services/stats.service';

/** 契约 C-10：签署统计（BK-01） */
@Controller('econtract/stats')
@UseGuards(JwtAuthGuard)
export class StatsController {  constructor(
    @InjectRepository(EcContract) private readonly contractRepo: Repository<EcContract>,
  ) {}

  @Get('sign')
  @RequirePermission('econtract:sign:list')
  signStats(@Query() query: any, @CurrentUser() user: any) {
    return buildSignStats(this.contractRepo, user, {
      from: query.from,
      to: query.to,
      storeId: query.storeId ? Number(query.storeId) : undefined,
    });
  }

  @Get('export')
  @RequirePermission('econtract:sign:list')
  @Audit('econtract', 'stats:export', { objectType: 'stats' })
  async export(@Query() query: any, @CurrentUser() user: any, @Res() res: Response) {
    const stats = await buildSignStats(this.contractRepo, user, {
      from: query.from,
      to: query.to,
      storeId: query.storeId ? Number(query.storeId) : undefined,
    });
    const header = ['门店', '任务数', '完成数', '拒签数', '完成率(%)', '平均签署时长(分钟)'];
    const rows = stats.byStore.map((s) => [
      s.storeName,
      s.taskCount,
      s.completed,
      s.declined,
      s.completedRate,
      s.avgSignMinutes,
    ]);
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="econtract-stats.csv"');
    res.end(Buffer.concat([Buffer.from('\xEF\xBB\xBF', 'binary'), Buffer.from(csv, 'utf8')]));
  }
}
