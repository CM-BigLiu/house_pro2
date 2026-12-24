import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateTemplateDto {
  @IsString()
  @IsNotEmpty()
  @Length(1, 100)
  name!: string;

  @IsString()
  @IsNotEmpty()
  @IsIn(['lease', 'sale', 'entrust', 'checkout', 'renew', 'supplement'])
  bizType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  partySlots!: string[];
}

export class UpdateTemplateDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  partySlots?: string[];
}

export class SaveHoleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  partyKey!: string;

  @IsString()
  @IsIn(['signature', 'date', 'text'])
  holeType!: string;

  @IsInt()
  @Min(1)
  @Max(50)
  pageNo!: number;

  @IsInt()
  x!: number;

  @IsInt()
  y!: number;

  @IsInt()
  @Min(1)
  width!: number;

  @IsInt()
  @Min(1)
  height!: number;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;

  /** holeType=text 时的字段键（见 EC_TEXT_FIELDS） */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  fieldKey?: string;

  @IsOptional()
  @IsInt()
  sort?: number;
}

export class SaveHolesDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SaveHoleDto)
  holes!: SaveHoleDto[];
}

export class PublishDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeNote?: string;
}

export class DisableDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;
}
