import { ArgumentsHost, Catch, ConflictException, NotFoundException, type ExceptionFilter } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '../generated/prisma/client.js';

/** Turns common database errors into clear HTTP answers instead of a generic 500. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter implements ExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    switch (error.code) {
      case 'P2002': // unique constraint
        return super.catch(new ConflictException('This record already exists or the slot was just taken.'), host);
      case 'P2025': // record not found
        return super.catch(new NotFoundException('Record not found.'), host);
      case 'P2003': // foreign key
        return super.catch(new ConflictException('A related record does not exist.'), host);
      default:
        return super.catch(error, host);
    }
  }
}
