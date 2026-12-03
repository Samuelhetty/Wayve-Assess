import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsNumber, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateTransferDto {
  @MaxLength(64)
  @IsNotEmpty({ message: 'senderAccountId is required' })
  @IsString({ message: 'senderAccountId is required and must be a string' })
  senderAccountId: string;

  @MaxLength(64)
  @IsNotEmpty({ message: 'recipientAccountId is required' })
  @IsString({ message: 'recipientAccountId is required and must be a string' })
  recipientAccountId: string;

  /** Major units, e.g. 20000 or 20000.50. Range and precision are checked by the service. */
  @IsNumber({}, { message: 'amount is required and must be a number' })
  amount: number;
}

export class PageQuery {
  @Max(100_000)
  @Min(1)
  @IsInt()
  @Type(() => Number)
  page: number = 1;

  @Max(100)
  @Min(1)
  @IsInt()
  @Type(() => Number)
  limit: number = 20;
}
