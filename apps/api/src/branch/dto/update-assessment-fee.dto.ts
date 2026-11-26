import { Type } from 'class-transformer';
import { IsNumber, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateAssessmentFeeDto {
  @ApiProperty({ example: 1000, description: 'Fixed assessment fee for this branch' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  assessmentFee!: number;
}
