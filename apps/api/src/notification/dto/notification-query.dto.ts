import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { Type } from 'class-transformer';
import { OffsetPaginationDto } from '../../common/pagination';

export class NotificationQueryDto extends OffsetPaginationDto {
  @ApiPropertyOptional({ description: 'Filter only unread notifications' })
  @IsBoolean()
  @IsOptional()
  @Type(() => Boolean)
  unreadOnly?: boolean;

  @ApiPropertyOptional({ description: 'Filter by notification type' })
  @IsString()
  @IsOptional()
  type?: string;

  @ApiPropertyOptional({ description: 'Optional branch ID' })
  @IsString()
  @IsOptional()
  branchId?: string;
}
