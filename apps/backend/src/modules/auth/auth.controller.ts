import { Body, Controller, Get, Header, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsOptional, IsString, Matches, MinLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import type { AppRequest, AuthenticatedUser } from '../../common/types.js';
import { AuthService } from './auth.service.js';

class LoginDto {
  @IsString()
  @MinLength(1)
  username!: string;

  @IsString()
  @MinLength(1)
  password!: string;

  @IsOptional()
  @IsString()
  deviceId?: string;
}

class RefreshDto {
  @IsString()
  @MinLength(10)
  refreshToken!: string;
}

class LogoutDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

class RequestOtpDto {
  @IsOptional()
  @IsString()
  username?: string;

  @IsEmail()
  email!: string;
}

class ConfirmOtpResetDto {
  @IsOptional()
  @IsString()
  username?: string;

  @IsEmail()
  email!: string;

  @IsString()
  @Matches(/^\d{6}$/)
  otp!: string;

  @IsString()
  @MinLength(8)
  newPassword!: string;
}

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post('login')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Req() req: AppRequest) {
    const ua = req.headers['user-agent'];
    return this.authService.login({
      username: dto.username,
      password: dto.password,
      deviceId: dto.deviceId,
      ipAddress: req.ip,
      userAgent: Array.isArray(ua) ? ua[0] : ua,
    });
  }

  @Post('refresh')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post('password-reset/request')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async requestPasswordReset(@Body() dto: RequestOtpDto, @Req() req: AppRequest) {
    return this.authService.requestAdminPasswordResetOtp({
      username: dto.username,
      email: dto.email,
      ipAddress: req.ip,
    });
  }

  @Post('password-reset/confirm')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async confirmPasswordReset(@Body() dto: ConfirmOtpResetDto, @Req() req: AppRequest) {
    return this.authService.confirmAdminPasswordResetOtp({
      username: dto.username,
      email: dto.email,
      otp: dto.otp,
      newPassword: dto.newPassword,
      ipAddress: req.ip,
    });
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  async logout(@CurrentUser() user: AuthenticatedUser, @Body() dto: LogoutDto) {
    return this.authService.logout(user.id, dto.refreshToken);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.buildAuthUserDto(user.id);
  }
}
