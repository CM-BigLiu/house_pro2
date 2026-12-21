import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { NotificationService } from '../services/notification.service';

/** 契约 2.6 通知（域 A）：本人数据 */
@Controller('econtract/notifications')
@UseGuards(JwtAuthGuard)
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get('unread-count')
  unreadCount(@CurrentUser() user: any) {
    return this.notificationService.unreadCount(user.employeeId);
  }

  @Get()
  findMine(@Query() query: any, @CurrentUser() user: any) {
    return this.notificationService.findMine({
      employeeId: user.employeeId,
      page: query.page,
      pageSize: query.pageSize,
      type: query.type,
      unreadOnly: query.unreadOnly,
    });
  }

  @Post(':id/read')
  markRead(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    return this.notificationService.markRead(id, user.employeeId);
  }

  @Post('read-all')
  markAllRead(@CurrentUser() user: any) {
    return this.notificationService.markAllRead(user.employeeId);
  }
}
