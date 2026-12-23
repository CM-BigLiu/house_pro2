import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { Audit } from '../../../common/decorators/audit.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { SkipMasking } from '../../../common/decorators/skip-masking.decorator';
import { ContractService } from '../services/contract.service';
import {
  ApproveDto,
  ChangeDto,
  CreateContractDto,
  RenewDto,
  SavePartiesDto,
  TerminateDto,
  UpdateContractDto,
  VoidDto,
} from '../dto/contract.dto';

/** 契约 2.3 合同（域 A；[B] 的 verify/paper-sign 随 S3 签署域交付） */
@Controller('econtract/contracts')
@UseGuards(JwtAuthGuard)
export class ContractController {
  constructor(private readonly contractService: ContractService) {}

  @Get('dashboard')
  @RequirePermission('econtract:contract:list')
  dashboard(@CurrentUser() user: any) {
    return this.contractService.dashboard(user);
  }

  @Get('export')
  @RequirePermission('econtract:contract:export')
  @Audit('econtract', 'contract:export', { objectType: 'contract' })
  async export(@Query() query: any, @CurrentUser() user: any, @Res() res: Response) {
    const csv = await this.contractService.exportCsv(query, user);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    // UTF-8 BOM：Excel 中文兼容（契约 2.3）
    res.setHeader('Content-Disposition', 'attachment; filename="econtracts.csv"');
    res.end(Buffer.concat([Buffer.from('\xEF\xBB\xBF', 'binary'), Buffer.from(csv, 'utf8')]));
  }

  @Get('prefill')
  @RequirePermission('econtract:contract:add')
  @SkipMasking()
  @Audit('econtract', 'contract:prefill', { objectType: 'contract', objectIdPath: 'query.roomId', captureAfter: false })
  prefill(@Query('roomId', ParseIntPipe) roomId: number, @CurrentUser() user: any) {
    return this.contractService.getInstantiatePrefill(roomId, user);
  }

  @Get('rooms')
  @RequirePermission('econtract:contract:add')
  @Audit('econtract', 'contract:search-rooms', { objectType: 'rental_room', objectIdPath: 'query.keyword', captureAfter: false })
  searchRooms(@Query('keyword') keyword: string, @CurrentUser() user: any) {
    return this.contractService.searchRooms(keyword || '', user);
  }

  @Get('customers')
  @RequirePermission('econtract:contract:add')
  @SkipMasking()
  @Audit('econtract', 'contract:search-customers', { objectType: 'customer', objectIdPath: 'query.keyword', captureAfter: false })
  searchCustomers(@Query('keyword') keyword: string, @CurrentUser() user: any) {
    return this.contractService.searchCustomers(keyword || '', user);
  }

  @Get()
  @RequirePermission('econtract:contract:list')
  findAll(@Query() query: any, @CurrentUser() user: any) {
    return this.contractService.findAll(query, user);
  }

  @Post()
  @RequirePermission('econtract:contract:add')
  @Audit('econtract', 'contract:create', { objectType: 'contract' })
  create(@Body() dto: CreateContractDto, @CurrentUser() user: any) {
    return this.contractService.create(dto, user);
  }

  @Get(':id')
  @RequirePermission('econtract:contract:list')
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    return this.contractService.findOne(id, user);
  }

  @Put(':id')
  @RequirePermission('econtract:contract:edit')
  @Audit('econtract', 'contract:update', { objectType: 'contract' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateContractDto,
    @CurrentUser() user: any,
  ) {
    return this.contractService.update(id, dto, user);
  }

  @Put(':id/parties')
  @RequirePermission('econtract:contract:edit')
  @Audit('econtract', 'contract:save-parties', { objectType: 'contract' })
  saveParties(@Param('id', ParseIntPipe) id: number, @Body() dto: SavePartiesDto, @CurrentUser() user: any) {
    return this.contractService.saveParties(id, dto, user);
  }

  @Post(':id/submit')
  @RequirePermission('econtract:contract:submit')
  @Audit('econtract', 'contract:submit', { objectType: 'contract' })
  submit(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    return this.contractService.submit(id, user);
  }

  @Post(':id/approve')
  @RequirePermission('econtract:contract:approve')
  @Audit('econtract', 'contract:approve', { objectType: 'contract' })
  approve(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ApproveDto,
    @CurrentUser() user: any,
  ) {
    return this.contractService.approve(id, dto, user);
  }

  @Post(':id/void')
  @RequirePermission('econtract:contract:void')
  @Audit('econtract', 'contract:void', { objectType: 'contract' })
  void(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: VoidDto,
    @CurrentUser() user: any,
  ) {
    return this.contractService.void(id, dto, user);
  }

  @Post(':id/renew')
  @RequirePermission('econtract:contract:change')
  @Audit('econtract', 'contract:renew', { objectType: 'contract' })
  renew(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RenewDto,
    @CurrentUser() user: any,
  ) {
    return this.contractService.renew(id, dto, user);
  }

  @Post(':id/archive')
  @RequirePermission('econtract:contract:change')
  @Audit('econtract', 'contract:archive', { objectType: 'contract' })
  archive(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    return this.contractService.archive(id, user);
  }

  @Post(':id/paper-sign/approve')
  @RequirePermission('econtract:contract:approve')
  @Audit('econtract', 'contract:paper-sign-approve', { objectType: 'contract' })
  paperSignApprove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    return this.contractService.paperSignApprove(id, user);
  }

  @Post(':id/paper-sign')
  @RequirePermission('econtract:contract:change')
  @Audit('econtract', 'contract:paper-sign', { objectType: 'contract' })
  paperSign(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { scanFileId: number; remark?: string },
    @CurrentUser() user: any,
  ) {
    return this.contractService.paperSign(id, dto.scanFileId, user);
  }

  // ---------- BK-06 变更/解除（C-09）----------

  @Post(':id/change')
  @RequirePermission('econtract:contract:change')
  @Audit('econtract', 'contract:change-start', { objectType: 'contract' })
  change(@Param('id', ParseIntPipe) id: number, @Body() dto: ChangeDto, @CurrentUser() user: any) {
    return this.contractService.createChange(id, dto, user);
  }

  @Post(':id/terminate')
  @RequirePermission('econtract:contract:change')
  @Audit('econtract', 'contract:terminate-start', { objectType: 'contract' })
  terminate(@Param('id', ParseIntPipe) id: number, @Body() dto: TerminateDto, @CurrentUser() user: any) {
    return this.contractService.createTerminate(id, dto, user);
  }

  @Post(':id/relations/:rid/cancel')
  @RequirePermission('econtract:contract:change')
  @Audit('econtract', 'contract:relation-cancel', { objectType: 'contract' })
  cancelRelation(
    @Param('id', ParseIntPipe) id: number,
    @Param('rid', ParseIntPipe) rid: number,
    @Body() dto: { force?: boolean },
    @CurrentUser() user: any,
  ) {
    return this.contractService.cancelRelation(id, rid, dto?.force, user);
  }

  @Get(':id/relations')
  @RequirePermission('econtract:contract:list')
  relations(@Param('id', ParseIntPipe) id: number) {
    return this.contractService.relations(id);
  }

  @Get(':id/events')
  @RequirePermission('econtract:contract:list')
  events(@Param('id', ParseIntPipe) id: number) {
    return this.contractService.events(id);
  }

  @Get(':id/file')
  @RequirePermission('econtract:contract:download')
  @Audit('econtract', 'contract:download', { objectType: 'contract' }) // BUG-012 修复：FR-CT-11 下载留痕
  async getFile(
    @Param('id', ParseIntPipe) id: number,
    @Query('type') type: string,
    @Query('watermark') watermark: string,
    @CurrentUser() user: any,
    @Res() res: Response,
  ) {
    const { buffer, fileName } = await this.contractService.getFile(
      id,
      type,
      watermark !== '0',
      user,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    res.end(buffer);
  }
}
