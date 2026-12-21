import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateSignTaskDto {
  @IsOptional()
  @IsIn(['sequential', 'parallel'])
  signMode?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  expireDays?: number;
}

export class RemindDto {
  @IsOptional()
  @IsInt()
  partyId?: number;
}

export class RevokeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;

  @IsOptional()
  force?: boolean;
}

export class QrRefreshDto {
  @IsInt()
  partyId!: number;
}

export class SubmitSignDto {
  @IsInt()
  signatureImageId!: number;

  @IsIn([true])
  consent!: boolean;
}

export class DeclineDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;
}

export class PaperSignDto {
  @IsInt()
  scanFileId!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string;
}
