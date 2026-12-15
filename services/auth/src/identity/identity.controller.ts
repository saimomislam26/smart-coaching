import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength, IsBoolean } from 'class-validator';
import type { Request, Response } from 'express';
import { AppError, CurrentUser, JwtClaims, Public } from '../lib';
import { IdentityService, TOKENS, ClientInfo } from './identity.service';
import type { TokenService } from '../security/tokens';

const COOKIE = 'sc_refresh';
const THIRTY_DAYS = 30 * 24 * 3600 * 1000;

class LoginDto {
  @IsString() @MinLength(3) @MaxLength(120) identifier!: string;
  @IsString() @MinLength(1) @MaxLength(200) password!: string;
  @IsOptional() @IsUUID() tenant_id?: string;
  @IsOptional() @IsString() @MaxLength(60) tenant_slug?: string;
  /** Non-browser clients can ask for the refresh token in the body instead of the cookie. */
  @IsOptional() @IsBoolean() return_refresh_token?: boolean;
}
class SwitchDto { @IsUUID() tenant_id!: string; @IsOptional() @IsBoolean() return_refresh_token?: boolean }
class RefreshDto {
  @IsOptional() @IsString() refresh_token?: string;
  @IsOptional() @IsBoolean() return_refresh_token?: boolean;
}

/** Each app (admin panel, website portal) passes ?app=<name> and gets its own refresh cookie, so two apps on the same host (localhost ports share cookies) do not sign each other out. No ?app= keeps the plain cookie. */
const cookieOf = (req: Request): string => { const a = String(req.query?.app ?? ''); return /^[a-z]{1,12}$/.test(a) ? `${COOKIE}_${a}` : COOKIE; };
const clientOf = (req: Request): ClientInfo => ({ ip: req.ip, userAgent: req.headers['user-agent'] });
function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
}

/** SameSite policy. Same-site setups (local, one domain) keep 'lax'. When the websites and the API live on different
 * domains (Netlify/Vercel + Render) set COOKIE_SAMESITE=none: the cookie then must be Secure (HTTPS). */
function cookieSite(): { sameSite: 'lax' | 'strict' | 'none'; secure: boolean } {
  const v = (process.env.COOKIE_SAMESITE ?? 'lax').toLowerCase();
  const sameSite = v === 'none' || v === 'strict' ? v : 'lax';
  return { sameSite, secure: sameSite === 'none' || process.env.NODE_ENV === 'production' };
}

@Controller()
export class IdentityController {
  constructor(@Inject(IdentityService) private svc: IdentityService, @Inject(TOKENS) private tokens: TokenService) {}

  private send(req: Request, res: Response, pair: Awaited<ReturnType<IdentityService['switchCenter']>> | Awaited<ReturnType<IdentityService['login']>>, includeRefresh?: boolean) {
    if ('choose_center' in pair) return pair;                      // nothing is opened yet: no cookie, no tokens
    res.cookie(cookieOf(req), pair.refresh_token, {
      httpOnly: true, ...cookieSite(),
      path: process.env.COOKIE_PATH ?? '/', maxAge: THIRTY_DAYS,
    });
    const { refresh_token, ...rest } = pair;
    return includeRefresh ? { ...rest, refresh_token } : rest;
  }

  @Public() @Post('auth/login') @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.send(req, res, await this.svc.login(dto, clientOf(req)), dto.return_refresh_token);
  }

  /** Which centers does this signed-in person belong to? (one entry for most people) */
  @Get('auth/me/centers')
  myCenters(@CurrentUser() u: JwtClaims) { return this.svc.myCenters(u); }

  /** Enter another of my centers (same person, no password again). The new session replaces this one. */
  @Post('auth/switch') @HttpCode(200)
  async switchCenter(@CurrentUser() u: JwtClaims, @Body() dto: SwitchDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.send(req, res, await this.svc.switchCenter(u, dto.tenant_id, clientOf(req)), dto.return_refresh_token);
  }

  @Public() @Post('auth/refresh') @HttpCode(200)
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = dto.refresh_token ?? readCookie(req, cookieOf(req));
    if (!token) throw new AppError('INVALID_REFRESH_TOKEN', 401, 'Missing refresh token');
    return this.send(req, res, await this.svc.refresh(token, clientOf(req)), dto.return_refresh_token ?? !!dto.refresh_token);
  }

  @Post('auth/logout') @HttpCode(204)
  async logout(@CurrentUser() u: JwtClaims, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.svc.logout(u);
    res.clearCookie(cookieOf(req), { path: process.env.COOKIE_PATH ?? '/', ...cookieSite() });
  }

  @Post('auth/logout-all') @HttpCode(204)
  async logoutAll(@CurrentUser() u: JwtClaims, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.svc.logoutAll(u);
    res.clearCookie(cookieOf(req), { path: process.env.COOKIE_PATH ?? '/', ...cookieSite() });
  }

  @Get('auth/me')
  me(@CurrentUser() u: JwtClaims) { return this.svc.me(u); }

  /** Public keys other services/gateway use to verify access tokens. */
  @Public() @Get('.well-known/jwks.json')
  jwks() { return this.tokens.jwks; }
}
