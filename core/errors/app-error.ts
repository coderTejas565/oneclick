import type { ErrorCode } from "./error-codes";
import type { ApiErrorDetailDto } from "./error-response.dto";

export type AppErrorOptions = {
  code: ErrorCode;
  message: string;
  statusCode: number;
  isOperational?: boolean;
  cause?: unknown;
  details?: ApiErrorDetailDto[];
};

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly details?: ApiErrorDetailDto[];

  constructor(options: AppErrorOptions) {
    if (
      !Number.isInteger(options.statusCode) ||
      options.statusCode < 400 ||
      options.statusCode > 599
    ) {
      throw new RangeError("AppError requires a valid HTTP error status code.");
    }

    super(options.message, { cause: options.cause });

    this.name = "AppError";
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.isOperational = options.isOperational ?? true;
    this.details = options.details;

    Error.captureStackTrace?.(this, this.constructor);
  }
}
