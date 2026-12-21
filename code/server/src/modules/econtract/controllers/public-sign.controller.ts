import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request, Response } from 'express';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../../../common/decorators/public.decorator';
import { SignService } from '../services/sign.service';
import { EcStorageService } from '../services/ec-storage.service';
import { DeclineDto, SubmitSignDto } from '../dto/sign.dto';

/** 契约 2.5 H5 公开签署（域 B [B]）：@Public + 全局 ThrottlerGuard；全部记录 IP/UA */
@Controller('public/econtract/sign')
@Public()
@UseGuards(ThrottlerGuard)
export class PublicSignController {
  constructor(
    private readonly signService: SignService,
    private readonly storage: EcStorageService,
  ) {}

  @Get(':token')
  async context(@Param('token') token: string) {
    return this.signService.signContext(token);
  }

  @Get(':token/file')
  async file(@Param('token') token: string, @Res() res: Response) {
    const buf = await this.signService.signFile(token);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.end(buf);
  }

  /** 手绘签名 PNG 上传（≤2MB，image/png；先验 token 再收文件） */
  @Post(':token/signature')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async signature(@Param('token') token: string, @UploadedFile() file: any) {
    await this.signService.signContext(token);
    if (!file) throw new BadRequestException('请选择签名图片');
    if (String(file.mimetype) !== 'image/png') {
      throw new BadRequestException('仅支持 PNG 签名图片');
    }
    const saved = await this.storage.save('sign_signature', file);
    return { signatureImageId: saved.id };
  }

  @Post(':token/submit')
  async submit(
    @Param('token') token: string,
    @Body() dto: SubmitSignDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!dto?.signatureImageId) {
      throw new BadRequestException('[EC_SIGNATURE_MISSING] 缺少签名图片');
    }
    if (dto.consent !== true) {
      throw new BadRequestException('需勾选签署确认');
    }
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '');
    const ua = String(req.headers['user-agent'] || '');
    const result = await this.signService.submitSign(token, dto.signatureImageId, ip, ua);
    res.status(201).send(result);
  }

  @Post(':token/decline')
  async decline(@Param('token') token: string, @Body() dto: DeclineDto, @Req() req: Request) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '');
    const ua = String(req.headers['user-agent'] || '');
    return this.signService.decline(token, dto.reason, ip, ua);
  }
}
