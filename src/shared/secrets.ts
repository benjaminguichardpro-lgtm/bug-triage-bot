import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

/** How long a warm Lambda keeps a secret before reading it again. */
const SECRET_TTL_MS = 5 * 60 * 1000;

const ssm = new SSMClient({});

/** Returns a cached reader for one SecureString parameter. */
export function secretReader(name: string): () => Promise<string> {
  let cached: { value: string; expiresAt: number } | undefined;

  return async () => {
    if (cached && Date.now() < cached.expiresAt) return cached.value;

    const result = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    const value = result.Parameter?.Value;
    if (!value) throw new Error(`Parameter ${name} is empty`);

    cached = { value, expiresAt: Date.now() + SECRET_TTL_MS };
    return value;
  };
}
