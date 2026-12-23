import type { ErrorCode } from "./error-codes";

export type ApiErrorDetailDto = {
  field: string;
  message: string;
};

export type ApiErrorResponseDto = {
  error: {
    code: ErrorCode;
    message: string;
    details?: ApiErrorDetailDto[];
  };
};
