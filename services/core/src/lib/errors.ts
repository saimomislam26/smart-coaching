/** Business/HTTP error rendered as RFC 7807 problem+json. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
    public readonly errors?: { field?: string; message: string }[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', 404, `${what} not found`);
export const forbidden = (msg = 'Forbidden', code = 'FORBIDDEN') => new AppError(code, 403, msg);
export const conflict = (code: string, msg: string) => new AppError(code, 409, msg);
export const unprocessable = (code: string, msg: string) => new AppError(code, 422, msg);
