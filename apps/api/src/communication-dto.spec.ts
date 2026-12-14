import 'reflect-metadata';
import { MessagesController } from './messages/messages.controller';
import { SendMessageDto } from './messages/dto/send-message.dto';
import { NotificationsController } from './notifications/notifications.controller';
import { ListNotificationsQueryDto } from './notifications/dto/list-notifications-query.dto';

/**
 * Regression test for the Phase 3 DTO bug: DTOs used as @Body() or
 * @Query() parameter types must be value imports, never
 * `import type`, or Nest's design:paramtypes metadata collapses to
 * Object and the global ValidationPipe either rejects every
 * property or skips validation entirely (in the production build).
 */
describe('communication DTO metadata', () => {
  it('keeps SendMessageDto as the @Body() parameter type of sendMessage', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      MessagesController.prototype,
      'sendMessage',
    ) as unknown[];
    expect(paramTypes[2]).toBe(SendMessageDto);
  });

  it('keeps ListNotificationsQueryDto as the @Query() parameter type of listNotifications', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      NotificationsController.prototype,
      'listNotifications',
    ) as unknown[];
    expect(paramTypes[1]).toBe(ListNotificationsQueryDto);
  });
});
