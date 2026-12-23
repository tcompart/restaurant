import {createHash, randomBytes, timingSafeEqual} from "node:crypto";
import {AuthenticationRepository} from "./auth.repository";

export const ADMIN_SETUP_LIFETIME_MS = 30 * 60 * 1000;

interface StoredSetupToken {
    tokenHash: Buffer;
    expiresAt: Date;
}

function hashSetupToken(rawToken: string): Buffer {
    return createHash("sha256").update(rawToken).digest();
}

export class AdminSetupStore {
    private pending: StoredSetupToken | null = null;

    issue(pageUrl: string, now = new Date()): string {
        const rawToken = randomBytes(32).toString("base64url");
        this.pending = {
            tokenHash: hashSetupToken(rawToken),
            expiresAt: new Date(now.getTime() + ADMIN_SETUP_LIFETIME_MS)
        };
        const url = new URL(pageUrl);
        url.hash = new URLSearchParams({token: rawToken}).toString();
        return url.toString();
    }

    clear(): void {
        this.pending = null;
    }

    isValid(rawToken: string, now = new Date()): boolean {
        if (!this.pending || rawToken.length === 0) {
            return false;
        }
        if (this.pending.expiresAt <= now) {
            this.pending = null;
            return false;
        }
        const candidateHash = hashSetupToken(rawToken);
        return candidateHash.length === this.pending.tokenHash.length &&
            timingSafeEqual(candidateHash, this.pending.tokenHash);
    }

    consume(rawToken: string, now = new Date()): boolean {
        if (!this.isValid(rawToken, now)) {
            return false;
        }
        this.pending = null;
        return true;
    }
}

export async function bootstrapAdminSetup(
    repository: AuthenticationRepository,
    store: AdminSetupStore,
    pageUrl: string,
    log: (message: string) => void = console.log
): Promise<string | null> {
    if (await repository.hasAdmin()) {
        store.clear();
        return null;
    }
    const url = store.issue(pageUrl);
    const lifetimeMinutes = Math.round(ADMIN_SETUP_LIFETIME_MS / 60_000);
    log(`[ADMIN SETUP] No admin exists. Open ${url} within ${lifetimeMinutes} minutes to set up the first admin.`);
    return url;
}
