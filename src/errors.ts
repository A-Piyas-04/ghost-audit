// Error classes shared across the engine. InfraError maps to exit code 2.
export class InfraError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InfraError'
  }
}

/** Raised when a requested capability (deep reset, browser, sensor) is missing. Never downgrade silently. */
export class CapabilityError extends InfraError {
  constructor(message: string) {
    super(message)
    this.name = 'CapabilityError'
  }
}

/** A run cancelled by the user (dashboard or signal). Produces a partial report. */
export class CancelledError extends Error {
  constructor(message = 'scan cancelled') {
    super(message)
    this.name = 'CancelledError'
  }
}
