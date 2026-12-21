import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { Audit } from '../../../common/decorators/audit.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { TemplateService } from '../services/template.service';
import {
  CreateTemplateDto,
  DisableDto,
  PublishDto,
  SaveHolesDto,
  UpdateTemplateDto,
} from '../dto/template.dto';

/** 契约 2.2 合同模板（域 A，11 接口） */
@Controller('econtract/templates')
@UseGuards(JwtAuthGuard)
export class TemplateController {
  constructor(private readonly templateService: TemplateService) {}

  @Get()
  @RequirePermission('econtract:template:list')
  findAll(@Query() query: any) {
    return this.templateService.findAll(query);
  }

  @Post()
  @RequirePermission('econtract:template:add')
  @Audit('econtract', 'template:create', { objectType: 'template' })
  create(@Body() body: CreateTemplateDto, @CurrentUser() user: any) {
    return this.templateService.create(body, user?.employeeId ?? user?.id ?? 0);
  }

  @Get(':id')
  @RequirePermission('econtract:template:list')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.templateService.findOne(id);
  }

  @Put(':id')
  @RequirePermission('econtract:template:edit')
  @Audit('econtract', 'template:update', { objectType: 'template' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateTemplateDto,
    @CurrentUser() user: any,
  ) {
    return this.templateService.update(id, body, user?.employeeId ?? user?.id ?? 0);
  }

  @Delete(':id')
  @RequirePermission('econtract:template:delete')
  @Audit('econtract', 'template:delete', { objectType: 'template' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.templateService.remove(id);
  }

  @Post(':id/pdf')
  @RequirePermission('econtract:template:edit')
  @UseInterceptors(FileInterceptor('file'))
  @Audit('econtract', 'template:upload-pdf', { objectType: 'template' })
  uploadPdf(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: any,
  ) {
    if (!file) return { message: '请选择文件' };
    return this.templateService.uploadPdf(id, file);
  }

  @Put(':id/holes')
  @RequirePermission('econtract:template:edit')
  @Audit('econtract', 'template:save-holes', { objectType: 'template' })
  saveHoles(@Param('id', ParseIntPipe) id: number, @Body() body: SaveHolesDto) {
    return this.templateService.saveHoles(id, body);
  }

  @Post(':id/publish')
  @RequirePermission('econtract:template:publish')
  @Audit('econtract', 'template:publish', { objectType: 'template' })
  publish(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PublishDto,
    @CurrentUser() user: any,
  ) {
    return this.templateService.publish(id, user?.employeeId ?? user?.id ?? 0);
  }

  @Post(':id/disable')
  @RequirePermission('econtract:template:publish')
  @Audit('econtract', 'template:disable', { objectType: 'template' })
  disable(@Param('id', ParseIntPipe) id: number, @Body() body: DisableDto) {
    return this.templateService.disable(id, body.reason);
  }

  @Post(':id/copy')
  @RequirePermission('econtract:template:add')
  @Audit('econtract', 'template:copy', { objectType: 'template' })
  copy(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    return this.templateService.copy(id, user?.employeeId ?? user?.id ?? 0);
  }

  /** PDF 流（@Res 直写绕过响应包，契约 1.4） */
  @Get(':id/file')
  @RequirePermission('econtract:template:list')
  async getPdf(
    @Param('id', ParseIntPipe) id: number,
    @Query('watermark') watermark: string,
    @Res() res: Response,
  ) {
    const buf = await this.templateService.getPdf(id, watermark === '1');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.end(buf);
  }
}
