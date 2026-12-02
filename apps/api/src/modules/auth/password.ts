import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { compare } from 'bcryptjs';

const options = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, options, (error, result) =>
      error ? reject(error) : resolve(result),
    );
  });
}
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt);
  return `scrypt$${salt}$${key.toString('hex')}`;
}
export async function verifyPassword(
  password: string,
  encoded?: string,
): Promise<boolean> {
  if (!encoded) return false;
  if (/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(encoded))
    return compare(password, encoded.replace(/^\$2y\$/, '$2b$'));
  const [algorithm, salt, hex, extra] = encoded.split('$');
  if (
    algorithm !== 'scrypt' ||
    extra !== undefined ||
    !salt ||
    !hex ||
    !/^[a-f0-9]{32}$/.test(salt) ||
    !/^[a-f0-9]{128}$/.test(hex)
  )
    return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(hex, 'hex'));
}

export function verifyLegacyPassword(password: string, legacy?: string) {
  if (!legacy) return false;
  const expected = Buffer.from(legacy);
  const supplied = Buffer.from(password);
  return (
    expected.length === supplied.length && timingSafeEqual(expected, supplied)
  );
}
