import { ValidationPipeOptions } from '@nestjs/common';

/** Shared by main.ts and the tests. forbidNonWhitelisted turns an unexpected body field
 * into a 400 instead of silently stripping it -- a client sending `approvedBy` or
 * `proposedBy` is told plainly that identities don't come from the body. */
export const validationPipeOptions: ValidationPipeOptions = {
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
};
