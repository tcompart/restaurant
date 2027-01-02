import {
    argon2,
    createCipheriv,
    createDecipheriv,
    createHash,
    createHmac,
    hkdfSync,
    randomBytes,
    timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const argon2Async = promisify(argon2);

interface DerivedKeySet {
    pepperKey: Buffer;
    encryptionKey: Buffer;
    blindIndexKey: Buffer;
}

export interface KeyRing {
    activeId: string;
    keys: ReadonlyMap<string, DerivedKeySet>;
}

export type PasswordVerifyResult =
    | { valid: false }
    | { valid: true; needsRehash: boolean };

export interface DecryptedValue {
    value: string;
    needsRotation: boolean;
}

export interface TotpSetup {
    /** Base32 secret for manual entry into an authenticator app. */
    plainSecret: string;
    /** Secret encrypted with AES-256-GCM for database storage. */
    encryptedSecret: string;
    /** otpauth:// URI for generating a QR code. */
    otpauthUri: string;
}

export interface ActionToken {
    /** Plain token sent to the user by email, SMS, or link. */
    rawToken: string;
    /** SHA-256 hash stored in the database. */
    tokenHash: string;
}

export interface SecurityCodec {
    // Passwords
    passwordHash(plainPassword: string): Promise<string>;
    passwordVerify(plainPassword: string, storedHash: string): Promise<PasswordVerifyResult>;

    // Email
    emailEnc(rawEmail: string): string;
    emailDec(ciphertext: string): DecryptedValue;
    emailHash(rawEmail: string): string;
    emailHashCandidates(rawEmail: string): string[];

    // Phone numbers
    phoneEnc(rawPhone: string): string;
    phoneDec(ciphertext: string): DecryptedValue;
    phoneHash(rawPhone: string): string;
    phoneHashCandidates(rawPhone: string): string[];

    // TOTP (two-factor authentication)
    totpCreate(issuer: string, accountLabel: string): TotpSetup;
    totpVerify(encryptedSecret: string, code: string, windowSteps?: number): boolean;

    // Verification, login, and password-reset tokens
    verifyTokenCreate(byteLength?: number): ActionToken;
    verifyTokenHash(rawToken: string): string;

    // Short numeric codes (SMS codes), bound to a user and a purpose
    phoneCodeHash(userId: string, purpose: string, code: string): string;
}

export function createKeyRingFromEnv(env = process.env): KeyRing {
    const activeId = env.ACTIVE_KEY_ID?.trim();
    const rawKeys = env.APP_MASTER_KEYS?.trim();

    if (!activeId || !rawKeys) {
        throw new Error('Missing required env vars: ACTIVE_KEY_ID and APP_MASTER_KEYS');
    }

    const keys = new Map<string, DerivedKeySet>();

    for (const entry of rawKeys.split(',')) {
        const [id, secretB64] = entry.trim().split(':');
        if (!id || !secretB64) continue;

        const masterKey = Buffer.from(secretB64, 'base64url');
        if (masterKey.length < 32) {
            throw new Error(`Master key "${id}" must be at least 32 bytes (base64url)`);
        }

        keys.set(id, {
            pepperKey: Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), 'auth-pepper-v1', 32)),
            encryptionKey: Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), 'pii-aes-gcm-v1', 32)),
            blindIndexKey: Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), 'pii-blind-index-v1', 32)),
        });
    }

    if (!keys.has(activeId)) {
        throw new Error(`ACTIVE_KEY_ID "${activeId}" was not found in APP_MASTER_KEYS`);
    }

    return { activeId, keys };
}

function normalizeEmail(rawEmail: string): string {
    return rawEmail.trim().toLowerCase();
}

function normalizePhone(rawPhone: string): string {
    // Remove common formatting characters, e.g. "+49 (170) 123-45" -> "+4917012345".
    return rawPhone.trim().replace(/[\s\-().]/g, '');
}

export function createSecurityCodec(ring: KeyRing): SecurityCodec {
    const getKeySet = (keyId: string): DerivedKeySet => {
        const set = ring.keys.get(keyId);
        if (!set) throw new Error(`Unknown key id: ${keyId}`);
        return set;
    };

    // Internal helpers for AES-256-GCM and HMAC blind indexes.

    function encryptRaw(plaintext: string, keyId = ring.activeId): string {
        const { encryptionKey } = getKeySet(keyId);
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
        const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();

        return `v1:${keyId}:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
    }

    function decryptRaw(payload: string): DecryptedValue {
        const parts = payload.split(':');
        if (parts.length !== 5) throw new Error('Invalid encrypted payload format');

        const [version, keyId, ivB64, tagB64, dataB64] = parts;
        if (version !== 'v1' || !keyId || !ivB64 || !tagB64 || !dataB64) {
            throw new Error('Invalid encrypted payload parts');
        }

        const { encryptionKey } = getKeySet(keyId);
        const decipher = createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(ivB64, 'base64url'));
        decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));

        const value = Buffer.concat([
            decipher.update(Buffer.from(dataB64, 'base64url')),
            decipher.final(),
        ]).toString('utf8');

        return {
            value,
            needsRotation: keyId !== ring.activeId,
        };
    }

    function blindIndexRaw(normalizedValue: string, keyId = ring.activeId): string {
        const { blindIndexKey } = getKeySet(keyId);
        const digest = createHmac('sha256', blindIndexKey)
            .update(normalizedValue, 'utf8')
            .digest('hex');

        return `v1:${keyId}:${digest}`;
    }

    function blindIndexCandidatesRaw(normalizedValue: string): string[] {
        return Array.from(ring.keys.keys()).map((id) => blindIndexRaw(normalizedValue, id));
    }

    return {
        async passwordHash(plainPassword: string): Promise<string> {
            const keyId = ring.activeId;
            const { pepperKey } = getKeySet(keyId);
            const salt = randomBytes(16);

            const derived = await argon2Async('argon2id', {
                message: plainPassword,
                nonce: salt,
                parallelism: 1,
                tagLength: 32,
                memory: 65536, // 64 MiB
                passes: 3,
                secret: pepperKey,
            });

            return `v1:${keyId}:argon2id:${salt.toString('base64url')}:${derived.toString('base64url')}`;
        },

        async passwordVerify(
            plainPassword: string,
            storedHash: string,
        ): Promise<PasswordVerifyResult> {
            const parts = storedHash.split(':');
            if (parts.length !== 5) return { valid: false };

            const [version, keyId, algo, saltB64, hashB64] = parts;
            if (version !== 'v1' || algo !== 'argon2id' || !keyId || !saltB64 || !hashB64) {
                return { valid: false };
            }

            const keySet = ring.keys.get(keyId);
            if (!keySet) return { valid: false };

            const expected = Buffer.from(hashB64, 'base64url');
            const actual = await argon2Async('argon2id', {
                message: plainPassword,
                nonce: Buffer.from(saltB64, 'base64url'),
                parallelism: 1,
                tagLength: expected.length,
                memory: 65536,
                passes: 3,
                secret: keySet.pepperKey,
            });

            if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
                return { valid: false };
            }

            return {
                valid: true,
                needsRehash: keyId !== ring.activeId,
            };
        },

        // Email
        emailEnc(rawEmail: string): string {
            return encryptRaw(normalizeEmail(rawEmail));
        },
        emailDec(ciphertext: string): DecryptedValue {
            return decryptRaw(ciphertext);
        },
        emailHash(rawEmail: string): string {
            return blindIndexRaw(normalizeEmail(rawEmail));
        },
        emailHashCandidates(rawEmail: string): string[] {
            return blindIndexCandidatesRaw(normalizeEmail(rawEmail));
        },

        // Phone number
        phoneEnc(rawPhone: string): string {
            return encryptRaw(normalizePhone(rawPhone));
        },
        phoneDec(ciphertext: string): DecryptedValue {
            return decryptRaw(ciphertext);
        },
        phoneHash(rawPhone: string): string {
            return blindIndexRaw(normalizePhone(rawPhone));
        },
        phoneHashCandidates(rawPhone: string): string[] {
            return blindIndexCandidatesRaw(normalizePhone(rawPhone));
        },

        // TOTP (two-factor authentication)
        totpCreate(issuer: string, accountLabel: string): TotpSetup {
            const secretBytes = randomBytes(20);
            const plainSecret = encodeBase32(secretBytes);
            const encryptedSecret = encryptRaw(plainSecret);
            const label = encodeURIComponent(`${issuer}:${accountLabel}`);
            const otpauthUri =
                `otpauth://totp/${label}?secret=${plainSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

            return { plainSecret, encryptedSecret, otpauthUri };
        },

        totpVerify(encryptedSecret: string, code: string, windowSteps = 1): boolean {
            const cleanCode = code.trim();
            if (!/^\d{6}$/.test(cleanCode)) return false;

            const { value: base32Secret } = decryptRaw(encryptedSecret);
            const secretBytes = decodeBase32(base32Secret);
            const currentStep = Math.floor(Date.now() / 1000 / 30);

            for (let offset = -windowSteps; offset <= windowSteps; offset++) {
                const expectedCode = computeTotpStep(secretBytes, currentStep + offset);
                if (timingSafeEqual(Buffer.from(cleanCode), Buffer.from(expectedCode))) {
                    return true;
                }
            }
            return false;
        },
        // Verification, login, and password-reset tokens
        verifyTokenCreate(byteLength = 32): ActionToken {
            const rawToken = randomBytes(byteLength).toString('base64url');
            const tokenHash = createHash('sha256').update(rawToken, 'utf8').digest('hex');
            return { rawToken, tokenHash };
        },
        verifyTokenHash(rawToken: string): string {
            return createHash('sha256').update(rawToken, 'utf8').digest('hex');
        },

        phoneCodeHash(userId: string, purpose: string, code: string): string {
            const { pepperKey } = getKeySet(ring.activeId);
            const digest = createHmac('sha256', pepperKey)
                .update(JSON.stringify([userId, purpose, code.trim()]), 'utf8')
                .digest('hex');
            return 'v1:' + ring.activeId + ':code:' + digest;
        },
    };
}
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function encodeBase32(buffer: Buffer): string {
    let bits = 0;
    let value = 0;
    let output = '';
    for (const byte of buffer) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) {
        output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }
    return output;
}
function decodeBase32(input: string): Buffer {
    let end = input.length;
    while (end > 0 && input[end - 1] === '=') {
        end--;
    }
    const clean = input.slice(0, end).toUpperCase();
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];
    for (const char of clean) {
        const idx = BASE32_ALPHABET.indexOf(char);
        if (idx === -1) throw new Error('Invalid Base32 character');
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(bytes);
}
function computeTotpStep(secret: Buffer, step: number): string {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const hmac = createHmac('sha1', secret).update(counter).digest();
    // noinspection DuplicatedCode - the following code is duplicated in security.test.ts for testing purposes
    const offset = hmac.at(-1)! & 0x0f;
    // noinspection DuplicatedCode - the following code is duplicated in security.test.ts for testing purposes
    const binary =
        ((hmac[offset]! & 0x7f) << 24) |
        ((hmac[offset + 1]! & 0xff) << 16) |
        ((hmac[offset + 2]! & 0xff) << 8) |
        (hmac[offset + 3]! & 0xff);
    return String(binary % 1_000_000).padStart(6, '0');
}