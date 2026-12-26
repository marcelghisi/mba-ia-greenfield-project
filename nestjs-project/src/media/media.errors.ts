export type PermanentMediaReason = 'INVALID_MEDIA' | 'UNSUPPORTED_FORMAT';

/** The file itself is the problem: trying again gives the same result. */
export class PermanentMediaError extends Error {
  constructor(
    readonly reason: PermanentMediaReason,
    detail: string,
  ) {
    super(`${reason}: ${detail}`);
    this.name = PermanentMediaError.name;
  }
}

/** The environment is the problem (network, timeout): worth trying again. */
export class TemporaryMediaError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = TemporaryMediaError.name;
  }
}
