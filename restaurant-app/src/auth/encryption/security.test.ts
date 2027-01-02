import { createHmac, randomBytes } from 'node:crypto';
import {
    createKeyRingFromEnv,
    createSecurityCodec,
    type SecurityCodec,
} from './security';

function iteratePasswort(input: string, value: number, alphabet: string, bits: number, bytes: number[]) {
    for (const char of input) {
        value = (value << 5) | alphabet.indexOf(char);
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
}

function generateHmac(hmac: NonSharedBuffer, offset: number) {
    const binary =
        ((hmac[offset]! & 0x7f) << 24) |
        ((hmac[offset + 1]! & 0xff) << 16) |
        ((hmac[offset + 2]! & 0xff) << 8) |
        (hmac[offset + 3]! & 0xff);

    return String(binary % 1_000_000).padStart(6, '0');
}

function generateTotpCode(base32Secret: string, timestampMs = Date.now()): string {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const clean = base32Secret.toUpperCase();
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];

    iteratePasswort(clean, value, alphabet, bits, bytes);

    const step = Math.floor(timestampMs / 1000 / 30);
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));

    const hmac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
    // noinspection DuplicatedCode - this is needed code to verify in security.test.ts that the TOTP generation is correct and matches RFC 6238 test vectors
    const offset = hmac[hmac.length - 1]! & 0x0f;
    return generateHmac(hmac, offset);
}

describe('SecurityCodec', () => {
    const key1 = randomBytes(32).toString('base64url');
    const key2 = randomBytes(32).toString('base64url');
    let codec: SecurityCodec;

    beforeEach(() => {
        const ring = createKeyRingFromEnv({
            ACTIVE_KEY_ID: 'k1',
            APP_MASTER_KEYS: `k1:${key1}`,
        });
        codec = createSecurityCodec(ring);
    });

    describe('key ring configuration', () => {
        it('rejects missing environment variables, short keys, and an unknown active key', () => {
            expect(() => createKeyRingFromEnv({})).toThrow(/ACTIVE_KEY_ID/);
            expect(() =>
                createKeyRingFromEnv({ ACTIVE_KEY_ID: 'k1', APP_MASTER_KEYS: 'k1:too-short' }),
            ).toThrow(/at least 32 bytes/);
            expect(() =>
                createKeyRingFromEnv({ ACTIVE_KEY_ID: 'k2', APP_MASTER_KEYS: `k1:${key1}` }),
            ).toThrow(/not found/);
        });

        it('trims environment values and key entries', () => {
            const ring = createKeyRingFromEnv({
                ACTIVE_KEY_ID: ' k1 ',
                APP_MASTER_KEYS: ` k1:${key1} `,
            });

            expect(ring.activeId).toBe('k1');
            expect(ring.keys.has('k1')).toBe(true);
        });
    });

    describe('password hashing', () => {
        it('uses a random salt and verifies the correct password only', async () => {
            const hash1 = await codec.passwordHash('MySecretPassword!2026');
            const hash2 = await codec.passwordHash('MySecretPassword!2026');

            expect(hash1).toMatch(/^v1:k1:argon2id:/);
            expect(hash1).not.toBe(hash2);

            await expect(codec.passwordVerify('MySecretPassword!2026', hash1)).resolves.toEqual({
                valid: true,
                needsRehash: false,
            });

            await expect(codec.passwordVerify('IncorrectPassword', hash1)).resolves.toEqual({
                valid: false,
            });
        });

        it('rejects malformed hashes and hashes that reference an unknown key', async () => {
            const malformedHashes = [
                'not-a-hash',
                'v2:k1:argon2id:c2FsdA:aGFzaA',
                'v1:unknown:argon2id:c2FsdA:aGFzaA',
                'v1:k1:argon2id::',
            ];

            for (const hash of malformedHashes) {
                await expect(codec.passwordVerify('password', hash)).resolves.toEqual({valid: false});
            }
        });
    });

    describe('email and phone number protection', () => {
        it('normalizes email addresses before encryption and blind indexing', () => {
            const enc1 = codec.emailEnc('  Max.Mustermann@Example.COM ');
            const enc2 = codec.emailEnc('max.mustermann@example.com');

            expect(enc1).not.toBe(enc2);
            expect(codec.emailDec(enc1)).toEqual({
                value: 'max.mustermann@example.com',
                needsRotation: false,
            });
            expect(codec.emailDec(enc2)).toEqual({
                value: 'max.mustermann@example.com',
                needsRotation: false,
            });

            const hash1 = codec.emailHash('  Max.Mustermann@Example.COM ');
            const hash2 = codec.emailHash('max.mustermann@example.com');
            expect(hash1).toBe(hash2);
            expect(hash1).toMatch(/^v1:k1:[0-9a-f]{64}$/);
        });

        it('normalizes phone numbers before encryption and blind indexing', () => {
            const encryptedPhone = codec.phoneEnc('+49 (170) 123-45 67');
            expect(codec.phoneDec(encryptedPhone)).toEqual({
                value: '+491701234567',
                needsRotation: false,
            });

            expect(codec.phoneHash('+49 (170) 123-45 67')).toBe(codec.phoneHash('+491701234567'));
        });

        it('rejects malformed or tampered encrypted values', () => {
            const encryptedEmail = codec.emailEnc('customer@example.com');
            const parts = encryptedEmail.split(':');
            const ciphertext = parts[4]!;
            parts[4] = `${ciphertext[0] === 'A' ? 'B' : 'A'}${ciphertext.slice(1)}`;

            expect(() => codec.emailDec('not-an-encrypted-value')).toThrow(/Invalid encrypted payload format/);
            expect(() => codec.emailDec(parts.join(':'))).toThrow();
        });
    });

    describe('time-based one-time passwords', () => {
        it('accepts trailing Base32 padding and rejects padding within a secret', () => {
            jest.useFakeTimers().setSystemTime(new Date(59_000));
            try {
                const secret = 'gezdgnbvgy3tqojqgezdgnbvgy3tqojq';
                expect(codec.totpVerify(codec.emailEnc(secret), '287082', 0)).toBe(true);
                expect(codec.totpVerify(codec.emailEnc(`${secret}====`), '287082', 0)).toBe(true);
                expect(() => codec.totpVerify(codec.emailEnc(`${secret}===A`), '287082', 0))
                    .toThrow('Invalid Base32 character');
                expect(() => codec.totpVerify(codec.emailEnc(`${secret}${'='.repeat(10_000)}A`), '287082', 0))
                    .toThrow('Invalid Base32 character');
            } finally {
                jest.useRealTimers();
            }
        });

        it('creates an encoded setup and verifies valid six-digit codes', () => {
            jest.useFakeTimers().setSystemTime(new Date('2025-01-01T00:00:00Z'));
            try {
                const setup = codec.totpCreate('Restaurant & Bar', 'max@example.com');

                expect(setup.otpauthUri).toContain('otpauth://totp/');
                expect(setup.otpauthUri).toContain(`secret=${setup.plainSecret}`);
                expect(setup.otpauthUri).toContain('issuer=Restaurant%20%26%20Bar');
                expect(setup.encryptedSecret).toMatch(/^v1:k1:/);

                const validCode = generateTotpCode(setup.plainSecret);
                expect(codec.totpVerify(setup.encryptedSecret, validCode)).toBe(true);
                expect(codec.totpVerify(setup.encryptedSecret, 'not-a-code')).toBe(false);
            } finally {
                jest.useRealTimers();
            }
        });
    });

    describe('action tokens', () => {
        it('creates URL-safe tokens and stores only a deterministic SHA-256 hash', () => {
            const {rawToken, tokenHash} = codec.verifyTokenCreate();

            expect(rawToken).toMatch(/^[A-Za-z0-9_-]+$/);
            expect(rawToken).toHaveLength(43);
            expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
            expect(codec.verifyTokenHash(rawToken)).toBe(tokenHash);
            expect(codec.verifyTokenHash(`${rawToken}changed`)).not.toBe(tokenHash);
        });
    });

    describe('phone codes', () => {
        it('binds short codes to the user and the purpose with a keyed hash', () => {
            const hash = codec.phoneCodeHash('user-1', 'PHONE_VERIFY', '123456');
            expect(codec.phoneCodeHash('user-1', 'PHONE_VERIFY', '123456')).toBe(hash);
            expect(codec.phoneCodeHash('user-2', 'PHONE_VERIFY', '123456')).not.toBe(hash);
            expect(codec.phoneCodeHash('user-1', 'LOGIN_2FA', '123456')).not.toBe(hash);
            expect(codec.phoneCodeHash('user-1', 'PHONE_VERIFY', '654321')).not.toBe(hash);
            expect(hash).not.toBe(codec.verifyTokenHash('123456'));
        });
    });

    describe('key rotation', () => {
        it('reads values encrypted with the previous key and flags them for rotation', async () => {
            const oldPasswordHash = await codec.passwordHash('OldPassword123');
            const oldEmail = codec.emailEnc('customer@example.com');
            const oldPhone = codec.phoneEnc('+491701234567');
            const oldEmailHash = codec.emailHash('customer@example.com');
            const oldPhoneHash = codec.phoneHash('+491701234567');

            const rotatedCodec = createSecurityCodec(
                createKeyRingFromEnv({
                    ACTIVE_KEY_ID: 'k2',
                    APP_MASTER_KEYS: `k1:${key1},k2:${key2}`,
                }),
            );

            expect(rotatedCodec.emailHashCandidates('customer@example.com')).toContain(oldEmailHash);
            expect(rotatedCodec.emailHashCandidates('customer@example.com')).toHaveLength(2);
            expect(rotatedCodec.phoneHashCandidates('+491701234567')).toContain(oldPhoneHash);
            expect(rotatedCodec.phoneHashCandidates('+491701234567')).toHaveLength(2);

            expect(rotatedCodec.emailDec(oldEmail)).toEqual({
                value: 'customer@example.com',
                needsRotation: true,
            });
            expect(rotatedCodec.phoneDec(oldPhone)).toEqual({
                value: '+491701234567',
                needsRotation: true,
            });

            await expect(rotatedCodec.passwordVerify('OldPassword123', oldPasswordHash)).resolves.toEqual({
                valid: true,
                needsRehash: true,
            });

            expect(rotatedCodec.emailEnc('new@example.com')).toMatch(/^v1:k2:/);
            expect(rotatedCodec.phoneEnc('+491234567890')).toMatch(/^v1:k2:/);
            await expect(rotatedCodec.passwordHash('NewPassword123')).resolves.toMatch(/^v1:k2:argon2id:/);
        });
    });
});
