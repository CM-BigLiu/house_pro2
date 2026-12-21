import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Config } from '../../system/entities/config.entity';

/**
 * 电子合同配置（BK-02 / 契约 C-10）：
 * 可热更项落 sys_config（econtract.disclaimer / econtract.remindLimitPerDay）；
 * 环境变量项（TTL/审批开关/签署页地址）只读展示，修改需服务器 .env 重启。
 */
@Injectable()
export class EcontractConfigService {
  private static readonly KEY_DISCLAIMER = 'econtract.disclaimer';
  private static readonly KEY_REMIND_LIMIT = 'econtract.remindLimitPerDay';

  constructor(
    @InjectRepository(Config) private readonly configRepo: Repository<Config>,
  ) {}

  async getDisclaimer(fallback: string): Promise<string> {
    const row = await this.configRepo.findOne({
      where: { configKey: EcontractConfigService.KEY_DISCLAIMER },
    });
    return (row?.configValue || '').trim() || fallback;
  }

  async getRemindLimit(fallback: number): Promise<number> {
    const row = await this.configRepo.findOne({
      where: { configKey: EcontractConfigService.KEY_REMIND_LIMIT },
    });
    const v = Number(row?.configValue);
    return Number.isFinite(v) && v >= 1 && v <= 10 ? Math.floor(v) : fallback;
  }

  async findAll() {
    const [disclaimer, remindLimit] = await Promise.all([
      this.getDisclaimer(''),
      this.getRemindLimit(3),
    ]);
    return {
      tokenTtlMin: { value: Number(process.env.ECONTRACT_TOKEN_TTL_MIN || 15), needRestart: true },
      approvalEnabled: {
        value: (process.env.ECONTRACT_APPROVAL_ENABLED || 'false') === 'true',
        needRestart: true,
      },
      signBaseUrl: { value: process.env.ECONTRACT_SIGN_BASE_URL || '', needRestart: true },
      disclaimer: { value: disclaimer, needRestart: false },
      remindLimitPerDay: { value: remindLimit, needRestart: false },
    };
  }

  async update(input: { disclaimer?: string; remindLimitPerDay?: number }) {
    if (input.disclaimer !== undefined) {
      if (!input.disclaimer.trim()) {
        // BUG-011 修复：告知文案不允许置空（H5 告知为合规要件），空值清除回落默认由读取侧兜底
        throw new BadRequestException('告知文案不能为空');
      }
      if (input.disclaimer.length > 500) {
        throw new BadRequestException('告知文案不得超过 500 字');
      }
      await this.upsert(EcontractConfigService.KEY_DISCLAIMER, input.disclaimer, 'H5 签署告知文案');
    }
    if (input.remindLimitPerDay !== undefined) {
      const v = Number(input.remindLimitPerDay);
      if (!Number.isFinite(v) || v < 1 || v > 10) {
        throw new BadRequestException('催签上限须为 1–10');
      }
      await this.upsert(
        EcontractConfigService.KEY_REMIND_LIMIT,
        String(Math.floor(v)),
        '参与方单日催签上限',
      );
    }
    return this.findAll();
  }

  private async upsert(key: string, value: string, description: string) {
    const existing = await this.configRepo.findOne({ where: { configKey: key } });
    if (existing) {
      await this.configRepo.update(existing.id, { configValue: value });
    } else {
      await this.configRepo.insert({
        configKey: key,
        configValue: value,
        description,
        groupName: 'econtract',
      } as Partial<Config> as Config);
    }
  }
}
