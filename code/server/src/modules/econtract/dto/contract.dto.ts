import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPhoneNumber,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateContractDto {
  @IsInt()
  templateId!: number;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @IsOptional()
  @IsIn(['lease', 'sale', 'entrust', 'checkout', 'renew', 'supplement'])
  bizType?: string;

  @IsString()
  @IsNotEmpty()
  @Length(1, 100)
  customerName!: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{11}$/)
  customerPhone!: string;

  @IsOptional()
  @Matches(/^\d{17}[\dXx]$/, { message: '身份证号格式无效' })
  idNo?: string;

  @IsOptional()
  @IsInt()
  propertyId?: number;

  @IsOptional()
  @IsInt()
  roomId?: number;

  @IsOptional()
  @IsInt()
  dealId?: number;

  @IsOptional()
  @IsInt()
  customerId?: number;

  @IsOptional()
  @IsBoolean()
  saveCustomer?: boolean;

  @IsOptional()
  @IsInt()
  checkoutId?: number;

  @IsOptional()
  @IsInt()
  parentContractId?: number;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  amount?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  deposit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string;
}

export class UpdateContractDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  amount?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  deposit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string;

  @IsOptional()
  @IsInt()
  propertyId?: number;

  @IsOptional()
  @IsInt()
  roomId?: number;
}

export class PartyInputDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  partyKey!: string;

  @IsString()
  @IsIn(['self_company', 'landlord', 'tenant', 'buyer', 'seller', 'company', 'guarantor', 'agent'])
  partyType!: string;

  @IsString()
  @IsNotEmpty()
  @Length(1, 100)
  partyName!: string;

  @IsOptional()
  @Matches(/^\d{11}$/)
  phone?: string;

  @IsOptional()
  @Matches(/^\d{17}[\dXx]$/)
  idNo?: string;

  @IsInt()
  signOrder!: number;
}

export class SavePartiesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PartyInputDto)
  parties!: PartyInputDto[];
}

export class ApproveDto {
  @IsBoolean()
  approved!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  remark?: string;
}

export class VoidDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class RenewDto {
  @IsOptional()
  @IsInt()
  templateId?: number;

  @IsString()
  @IsNotEmpty()
  startDate!: string;

  @IsString()
  @IsNotEmpty()
  endDate!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  amount?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  deposit?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Length(1, 100)
  customerName?: string;

  @IsOptional()
  @Matches(/^\d{11}$/)
  customerPhone?: string;
}

/** 变更协议要素（C-09）：新值写入补充协议，协议 effective 时同步覆盖原合同 */
export class ChangeDto {
  @IsInt()
  templateId!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  amount?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  deposit?: string;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string;
}

/** 解除协议要素（C-09） */
export class TerminateDto {
  @IsInt()
  templateId!: number;

  @IsString()
  @IsNotEmpty()
  terminateDate!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;

  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  settleAmount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string;
}
