import { Body, Controller, Get, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { EmployeesService } from './employees.service.js';

class CreateEmployeeDto {
  @IsString()
  @MinLength(2)
  username!: string;

  @IsString()
  @MinLength(2)
  fullName!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsEnum(RoleCode)
  roleCode!: RoleCode;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  maxDiscountBps?: number;
}

class UpdateEmployeeDto {
  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  email?: string | null;

  @IsOptional()
  @IsEnum(RoleCode)
  roleCode?: RoleCode;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  maxDiscountBps?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(8)
  resetPassword?: string;
}

@Controller('employees')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class EmployeesController {
  constructor(@Inject(EmployeesService) private readonly employeesService: EmployeesService) {}

  @Get()
  @Permissions(PermissionCode.EMPLOYEE_MANAGE)
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.employeesService.listEmployees(user.branchId);
  }

  @Post()
  @Permissions(PermissionCode.EMPLOYEE_MANAGE)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateEmployeeDto) {
    return this.employeesService.createEmployee({
      branchId: user.branchId,
      ...dto,
      adminUserId: user.id,
      adminRole: user.role,
    });
  }

  @Patch(':id')
  @Permissions(PermissionCode.EMPLOYEE_MANAGE)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employeesService.updateEmployee({
      branchId: user.branchId,
      targetUserId: id,
      ...dto,
      adminUserId: user.id,
      adminRole: user.role,
    });
  }

  @Get(':id/activity')
  @Permissions(PermissionCode.EMPLOYEE_MANAGE)
  activity(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.employeesService.getEmployeeActivity(user.branchId, id);
  }
}
