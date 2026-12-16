/** An error with a message that is safe to show to the employee. */
export class AppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppError';
  }
}

/**
 * Turns any thrown value into a readable message.
 * Database rule violations arrive as their own text (for example "This slot is
 * unavailable."), so they are shown unchanged.
 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  const message = (err as { message?: string } | null)?.message ?? '';

  if (
    err instanceof TypeError ||
    /failed to fetch|networkerror|load failed|network request failed/i.test(message)
  ) {
    return new AppError(
      'Internet unavailable or the booking service cannot be reached. Check your connection and try again.',
    );
  }

  if (/jwt|api key|apikey|401|403/i.test(message)) {
    return new AppError('The extension is not authorised to reach the booking service. Please contact your administrator.');
  }

  if (message) return new AppError(message);
  return new AppError('Something went wrong. Please try again.');
}

export function errorText(err: unknown): string {
  return toAppError(err).message;
}
