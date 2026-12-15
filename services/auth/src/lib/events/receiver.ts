import { Body, Controller, HttpCode, Module, Post, UseGuards, Type } from '@nestjs/common';
import type { Pool } from 'pg';
import { Public } from '../auth/nest';
import { InternalAuthGuard } from '../internal/guard';
import { dispatchEvent, EventEnvelope, HandlerRegistration } from './index';
import type { AppLogger } from '../logging';

/** Mounts POST /internal/events. Other services' relays deliver signed events here. */
export function eventReceiverModule(opts: { serviceName: string; pool: Pool; handlers: HandlerRegistration[]; logger?: AppLogger }): Type<any> {
  @Controller('internal')
  class EventReceiverController {
    @Public()
    @UseGuards(InternalAuthGuard)
    @Post('events')
    @HttpCode(202)
    async receive(@Body() env: EventEnvelope) {
      const result = await dispatchEvent(opts.pool, opts.serviceName, opts.handlers, env, opts.logger);
      return { status: result };
    }
  }
  @Module({ controllers: [EventReceiverController] })
  class EventReceiverModule {}
  return EventReceiverModule;
}
