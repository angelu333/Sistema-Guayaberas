import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export function createOAuthSecret() {
  return randomBytes(32).toString("base64url");
}

export function hashOAuthSecret(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

export function encryptSandboxCredentials(key: Buffer, context: string, tokens: {
  accessToken: string;
  refreshToken: string;
}) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);

  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url")].join(".");
}

export function decryptSandboxCredentials(key: Buffer, context: string, envelope: string): unknown {
  const [version, iv, tag, ciphertext, ...rest] = envelope.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext || rest.length) {
    throw new Error("Invalid sandbox credentials");
  }

  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8"));
}
