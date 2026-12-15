import { DynamicModule, Module } from '@nestjs/common';
import type { Pool } from 'pg';
import { IdentityController } from './identity.controller';
import { InternalController } from './internal.controller';
import { TenantProvisionService } from './tenant-provision.service';
import { AccountInviteService } from './account-invite.service';
import { RecipientsService } from './recipients.service';
import { PasswordController } from './password.controller';
import { PasswordService } from './password.service';
import { AdminController } from '../admin/admin.controller';
import { AdminService } from '../admin/admin.service';
import { PlatformUsersController } from '../admin/platform-users.controller';
import { PlatformUsersService } from '../admin/platform-users.service';
import { SessionsController } from '../admin/sessions.controller';
import { SessionsService } from '../admin/sessions.service';
import { IdentityService, PG_POOL, TOKENS } from './identity.service';
import type { TokenService } from '../security/tokens';
import { CENTER_DIRECTORY, CenterDirectory, centerDirectoryFromEnv } from './center-directory';

@Module({})
export class IdentityModule {
  static register(pool: Pool, tokens: TokenService, directory: CenterDirectory = centerDirectoryFromEnv()): DynamicModule {
    return {
      module: IdentityModule,
      controllers: [InternalController, IdentityController, PasswordController, AdminController, PlatformUsersController, SessionsController],
      providers: [{ provide: PG_POOL, useValue: pool }, { provide: TOKENS, useValue: tokens }, { provide: CENTER_DIRECTORY, useValue: directory }, IdentityService, PasswordService, TenantProvisionService, AccountInviteService, RecipientsService, AdminService, PlatformUsersService, SessionsService],
      exports: [IdentityService],
    };
  }
}
