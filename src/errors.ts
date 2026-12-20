export class AgentError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ConfigError extends AgentError {
  constructor(message: string) {
    super("CONFIG_ERROR", message);
  }
}

export class CancelledError extends AgentError {
  constructor(message = "Operation cancelled by user") {
    super("CANCELLED", message);
  }
}

export class RateLimitError extends AgentError {
  readonly retryAfterMs: number | null;

  constructor(message: string, retryAfterMs: number | null = null) {
    super("RATE_LIMIT", message);
    this.retryAfterMs = retryAfterMs;
  }
}

export class LlmError extends AgentError {
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(message: string, options: { status?: number | null; retryable?: boolean } = {}) {
    super("LLM_ERROR", message);
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? false;
  }
}

export class MissingCvError extends AgentError {
  constructor(message: string) {
    super("MISSING_CV", message);
  }
}

export class NotFoundError extends AgentError {
  constructor(message: string) {
    super("NOT_FOUND", message);
  }
}
