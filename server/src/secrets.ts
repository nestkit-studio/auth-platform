/** A pepper is the only thing that keeps leaked code and token hashes useless. `p` or `secret` can be guessed in seconds. */
export const MIN_SECRET_LENGTH = 16;

/** Throws a clear error at start-up instead of running with a guessable secret. */
export function assertSecret(name: string, value: string | undefined): asserts value is string {
  if (!value) throw new Error(`${name} is required`);
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} must be at least ${MIN_SECRET_LENGTH} characters: use a random value, for example from \`openssl rand -base64 32\``);
  }
}
