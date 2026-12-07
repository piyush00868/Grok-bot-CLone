import { Controller, Get } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

@Controller('health')
export class DatabaseController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('db')
  async checkDatabase() {
    const result = await this.prisma.$queryRaw<
      Array<{ result: number }>
    >`SELECT 1 AS result`;

    return {
      status: 'ok',
      database: 'connected',
      result: result[0]?.result,
    };
  }
}
