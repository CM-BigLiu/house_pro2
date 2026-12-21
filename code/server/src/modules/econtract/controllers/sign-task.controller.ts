import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { Audit } from '../../../common/decorators/audit.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { SignService } from '../services/sign.service';
import { EvidenceService } from '../services/evidence.service';
import { ContractService } from '../services/contract.service';
import { CreateSignTaskDto, QrRefreshDto, RemindDto, RevokeDto } from '../dto/sign.dto';

/** 契约 2.4 签署任务（内部，域 B [B]） */
@Controller('econtract')
@UseGuards(JwtAuthGuard)
export class SignTaskController {
  constructor(
    private readonly signService: SignService,
    private readonly evidenceService: EvidenceService,
    private readonly contractService: ContractService,
  ) {}

  @Post('contracts/:id/sign-tasks')
  @RequirePermission('econtract:sign:create')
  @Audit('econtract', 'sign:create', { objectType: 'sign_task' })
  createTask(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateSignTaskDto,
    @CurrentUser() user: any,
  ) {
    return this.signService.createTask(id, dto, user);
  }

  @Get('sign-tasks')
  @RequirePermission('econtract:sign:list')
  findTasks(@Query() query: any) {
    return this.signService.findTasks(query);
  }

  @Get('sign-tasks/:id')
  @RequirePermission('econtract:sign:list')
  findTask(@Param('id', ParseIntPipe) id: number) {
    return this.signService.findTask(id);
  }

  @Post('sign-tasks/:id/qr')
  @RequirePermission('econtract:sign:remind')
  @Audit('econtract', 'sign:refresh-qr', { objectType: 'sign_task' })
  refreshQr(@Param('id', ParseIntPipe) id: number, @Body() dto: QrRefreshDto) {
    return this.signService.refreshQr(id, dto);
  }

  @Post('sign-tasks/:id/remind')
  @RequirePermission('econtract:sign:remind')
  remind(@Param('id', ParseIntPipe) id: number, @Body() dto: RemindDto) {
    return this.signService.remind(id, dto.partyId);
  }

  @Post('sign-tasks/:id/revoke')
  @RequirePermission('econtract:sign:revoke')
  @Audit('econtract', 'sign:revoke', { objectType: 'sign_task' })
  revoke(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RevokeDto,
    @CurrentUser() user: any,
  ) {
    return this.signService.revoke(id, dto.reason, dto.force, user);
  }

  @Get('sign-tasks/:id/evidence')
  @RequirePermission('econtract:sign:download')
  @Audit('econtract', 'sign:download-evidence', { objectType: 'sign_task' })
  async evidence(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const contractNo = await this.signService.contractNoOfTask(id);
    const stream = await this.evidenceService.zipToStream(contractNo);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="evidence-${contractNo}.zip"`);
    stream.pipe(res);
  }

  @Post('contracts/:id/verify')
  @RequirePermission('econtract:sign:verify')
  @Audit('econtract', 'contract:verify', { objectType: 'contract' })
  async verify(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    return this.contractService.verify(id, user);
  }
}
