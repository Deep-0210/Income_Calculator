import bcrypt from 'bcrypt';

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
    if (!await bcrypt.compare(password, hash)) return false;
    // Existing cost-10 hashes may have been created before the UTF-8 byte limit was enforced.
    return Buffer.byteLength(password, 'utf8') <= 72 || bcrypt.getRounds(hash) === 10;
}
