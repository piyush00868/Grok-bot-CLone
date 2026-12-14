import { Controller, Get, UseGuards } from '@nestjs/common';
import { WorkspacesService } from './workspaces.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user-decorators.js';

@Controller('workspaces')
@UseGuards(JwtAuthGuard)
export class WorkspacesController {
  constructor(
    private readonly workspacesService: WorkspacesService,
  ) {}

  @Get('me')
  getMyWorkspace(
    @CurrentUser() user: { userId: string; email: string },
  ) {
    return this.workspacesService.getMyWorkspace(user.userId);
  }
}
