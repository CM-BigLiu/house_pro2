import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { Audit } from '../../../common/decorators/audit.decorator';
import { EcontractConfigService } from '../services/econtract-config.service';

/** 契约 C-10：电子合同配置（BK-02）——读=econtract:config，写=econtract:config:edit */
@Controller('econtract/config')
@UseGuards(JwtAuthGuard)
export class EcontractConfigController {
  constructor(private readonly configService: EcontractConfigService) {}

  @Get()
  @RequirePermission('econtract:config')
  findAll() {
    return this.configService.findAll();
  }

  @Put()
  @RequirePermission('econtract:config:edit')
  @Audit('econtract', 'config:update', { objectType: 'config' })
  update(@Body() dto: { disclaimer?: string; remindLimitPerDay?: number }) {
    return this.configService.update(dto);
  }
}
