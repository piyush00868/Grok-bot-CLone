import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class WorkspacesService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyWorkspace(userId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: {
        ownerId: userId,
      },
    });

    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }

    return { workspace };
  }
}
