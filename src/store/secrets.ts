import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AgentError } from "../errors";

type SealedEntry = {
  iv: string;
  tag: string;
  data: string;
  updatedAt: string;
};

type SecretsFile = {
  version: 1;
  entries: Record<string, SealedEntry>;
};

function atomicWriteFile(filePath: string, contents: string, mode = 0o600): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tempPath, contents, { encoding: "utf8", mode });
  try {
    fs.renameSync(tempPath, filePath);
    try {
      fs.chmodSync(filePath, mode);
    } catch {
      // Best effort on filesystems without POSIX permissions.
    }
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw error;
  }
}

export { atomicWriteFile };

/**
 * Encrypted local secrets store (AES-256-GCM with a 32-byte key file kept
 * separately, both owner-readable only). Values are never returned in list()
 * or written to logs/state.
 */
export class SecretStore {
  constructor(
    private readonly secretsPath: string,
    private readonly keyPath: string,
  ) {}

  private loadKey(create: boolean): Buffer {
    if (fs.existsSync(this.keyPath)) {
      const raw = fs.readFileSync(this.keyPath, "utf8").trim();
      const key = Buffer.from(raw, "base64");
      if (key.length !== 32) {
        throw new AgentError("SECRETS_ERROR", `Secret key at ${this.keyPath} is invalid (expected 32 bytes).`);
      }
      try {
        fs.chmodSync(this.keyPath, 0o600);
      } catch {
        // best effort
      }
      return key;
    }
    if (!create) throw new AgentError("SECRETS_ERROR", "Secret key is missing.");
    fs.mkdirSync(path.dirname(this.keyPath), { recursive: true, mode: 0o700 });
    const key = crypto.randomBytes(32);
    const fd = fs.openSync(this.keyPath, "wx", 0o600);
    try {
      fs.writeFileSync(fd, key.toString("base64"));
    } finally {
      fs.closeSync(fd);
    }
    return key;
  }

  private readFile(): SecretsFile {
    if (!fs.existsSync(this.secretsPath)) return { version: 1, entries: {} };
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(this.secretsPath, "utf8"));
    } catch (error) {
      throw new AgentError("SECRETS_ERROR", `Cannot parse secrets file: ${(error as Error).message}`);
    }
    const file = parsed as Partial<SecretsFile> | null;
    if (!file || typeof file !== "object" || typeof file.entries !== "object" || file.entries === null) {
      throw new AgentError("SECRETS_ERROR", "Secrets file has an unexpected shape.");
    }
    return { version: 1, entries: file.entries };
  }

  private writeFile(file: SecretsFile): void {
    atomicWriteFile(this.secretsPath, `${JSON.stringify(file, null, 2)}\n`, 0o600);
  }

  set(name: string, value: string): void {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(name)) {
      throw new AgentError("SECRETS_ERROR", "Secret name may contain only letters, digits, dot, dash and underscore.");
    }
    if (!value) throw new AgentError("SECRETS_ERROR", "Secret value must not be empty.");
    const key = this.loadKey(true);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(name, "utf8"));
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const file = this.readFile();
    file.entries[name] = {
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: data.toString("base64"),
      updatedAt: new Date().toISOString(),
    };
    this.writeFile(file);
  }

  get(name: string): string | null {
    const file = this.readFile();
    const entry = file.entries[name];
    if (!entry) return null;
    const key = this.loadKey(false);
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(entry.iv, "base64"));
      decipher.setAAD(Buffer.from(name, "utf8"));
      decipher.setAuthTag(Buffer.from(entry.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(entry.data, "base64")), decipher.final()]);
      return plain.toString("utf8");
    } catch {
      throw new AgentError(
        "SECRETS_ERROR",
        `Secret "${name}" cannot be decrypted with the current key file (was it replaced or altered?).`,
      );
    }
  }

  unset(name: string): boolean {
    const file = this.readFile();
    if (!(name in file.entries)) return false;
    delete file.entries[name];
    this.writeFile(file);
    return true;
  }

  listNames(): string[] {
    return Object.keys(this.readFile().entries).sort();
  }

  /** All plaintext values for in-memory redaction. Never log the return value. */
  valuesForRedaction(): string[] {
    const names = this.listNames();
    const values: string[] = [];
    for (const name of names) {
      try {
        const value = this.get(name);
        if (value) values.push(value);
      } catch {
        // A tampered value cannot be decrypted; skip redaction for it.
      }
    }
    return values;
  }
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/sk-[A-Za-z0-9_-]{8,}/g, "sk-***"],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1***"],
  [/((?:proxy-)?authorization\s*:\s*)[^\r\n]+/gi, "$1***"],
  [/((?:set-)?cookie\s*:\s*)[^\r\n]+/gi, "$1***"],
  [/("(?:password|passwd|secret|token|cookie|api[_-]?key|authorization)"\s*:\s*)"[^"]*"/gi, '$1"***"'],
];

/** Remove known secret values and common credential patterns from text. */
export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 3) {
      out = out.split(secret).join("***");
    }
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export type Redactor = (text: string) => string;

export function createRedactor(initialSecrets: readonly string[] = []): Redactor & {
  add(secret: string | null | undefined): void;
  addMany(secrets: readonly string[]): void;
} {
  const known = new Set<string>();
  const add = (secret: string | null | undefined) => {
    if (secret && secret.length >= 3) known.add(secret);
  };
  for (const secret of initialSecrets) add(secret);
  const redactor = ((text: string) => redactSecrets(text, [...known])) as Redactor & {
    add: typeof add;
    addMany: (secrets: readonly string[]) => void;
  };
  redactor.add = add;
  redactor.addMany = (secrets) => {
    for (const secret of secrets) add(secret);
  };
  return redactor;
}

export function appendRedactedLog(
  filePath: string,
  line: string,
  redactor: Redactor = createRedactor(),
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.appendFileSync(filePath, `${redactor(line)}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // best effort
  }
}
