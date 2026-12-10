import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  ArrayMaxSize,
  ArrayNotEmpty,
  IsIn,
} from 'class-validator';

export class SendInvoiceDto {
  @IsOptional()
  @IsIn(['ORIGINAL', 'PENDING_PAYMENT'])
  emailType?: 'ORIGINAL' | 'PENDING_PAYMENT';

  @IsOptional()
  @IsEmail()
  toEmail?: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  @IsEmail({}, { each: true })
  toEmails?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsEmail({}, { each: true })
  ccEmails?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  subject?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  messageBody?: string;

  @IsOptional()
  @IsBoolean()
  resend?: boolean;
}
