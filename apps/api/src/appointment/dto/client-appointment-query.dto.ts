import { IsOptional, IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { CursorPaginationDto } from '../../common/pagination';

export class ClientAppointmentQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ description: 'Optional branch context ID' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}
