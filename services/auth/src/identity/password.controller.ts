import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { IsOptional, IsString, IsUUID, Length, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, JwtClaims, Public } from '../lib';
import { PasswordService } from './password.service';

class Who {
  @IsString() @MinLength(3) @MaxLength(120) identifier!: string;
  @IsOptional() @IsUUID() tenant_id?: string;
  @IsOptional() @IsString() @MaxLength(60) tenant_slug?: string;
}
class ResetDto extends Who {
  @IsString() @Length(6, 6) otp!: string;
  @IsString() @MinLength(8) @MaxLength(200) new_password!: string;
}
class InviteDto extends Who {
  @IsString() @Length(6, 6) otp!: string;
  @IsString() @MinLength(8) @MaxLength(200) password!: string;
}
class ChangeDto {
  @IsString() @MaxLength(200) current_password!: string;
  @IsString() @MinLength(8) @MaxLength(200) new_password!: string;
}

@Controller('auth')
export class PasswordController {
  constructor(@Inject(PasswordService) private svc: PasswordService) {}

  /** Always 202, whether or not the account exists. */
  @Public() @Post('password/forgot') @HttpCode(202)
  async forgot(@Body() d: Who) { await this.svc.forgot(d.identifier, d); return { status: 'accepted' }; }

  @Public() @Post('password/reset') @HttpCode(204)
  async reset(@Body() d: ResetDto) { await this.svc.reset(d.identifier, d.otp, d.new_password, d); }

  @Public() @Post('invite/accept') @HttpCode(204)
  async invite(@Body() d: InviteDto) { await this.svc.acceptInvite(d.identifier, d.otp, d.password, d); }

  @Post('password/change') @HttpCode(204)
  async change(@CurrentUser() u: JwtClaims, @Body() d: ChangeDto) { await this.svc.change(u, d.current_password, d.new_password); }
}
