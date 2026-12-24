import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { EventsModule } from '../events/events.module';
import { HouseModule } from '../house/house.module';
import {
  EcContract,
  EcContractFile,
  EcContractParty,
  EcContractRelation,
} from './entities/contract.entity';
import { EcContractTemplate, EcFile, EcSignHole } from './entities/template.entity';
import {
  EcContractEvent,
  EcNotification,
  EcReminder,
  EcSignRecord,
  EcSignTask,
  EcVerifyLog,
} from './entities/sign.entity';
import { EcFilesController } from './controllers/ec-files.controller';
import { TemplateController } from './controllers/template.controller';
import { ContractController } from './controllers/contract.controller';
import { SignTaskController } from './controllers/sign-task.controller';
import { PublicSignController } from './controllers/public-sign.controller';
import { NotificationController } from './controllers/notification.controller';
import { StatsController } from './controllers/stats.controller';
import { EcontractConfigController } from './controllers/econtract-config.controller';
import { EcStorageService } from './services/ec-storage.service';
import { TemplateService } from './services/template.service';
import { ContractService } from './services/contract.service';
import { EvidenceService } from './services/evidence.service';
import { SignService } from './services/sign.service';
import { NotificationService } from './services/notification.service';
import { EcontractConfigService } from './services/econtract-config.service';
import { ContractRenderService } from './services/contract-render.service';
import { ApprovalRecord } from '../system/entities/approval-record.entity';
import { Config } from '../system/entities/config.entity';
import { Employee } from '../system/entities/employee.entity';
import { Store } from '../system/entities/store.entity';

/** 电子合同模块（需规 v1.1 · 契约 v1.0 域 A）：S0 骨架 + 文件服务 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      EcFile,
      EcContractTemplate,
      EcSignHole,
      EcContract,
      EcContractParty,
      EcContractFile,
      EcContractRelation,
      EcSignTask,
      EcSignRecord,
      EcContractEvent,
      EcReminder,
      EcVerifyLog,
      EcNotification,
      ApprovalRecord,
      Config,
      Employee,
      Store,
    ]),
    ScheduleModule.forRoot(),
    EventsModule,
    HouseModule,
  ],
  controllers: [
    EcFilesController,
    TemplateController,
    ContractController,
    SignTaskController,
    PublicSignController,
    NotificationController,
    StatsController,
    EcontractConfigController,
  ],
  providers: [
    EcStorageService,
    TemplateService,
    ContractService,
    EvidenceService,
    SignService,
    NotificationService,
    EcontractConfigService,
    ContractRenderService,
  ],
  exports: [EcStorageService, TemplateService, ContractService, EvidenceService, SignService],
})
export class EcontractModule {}
