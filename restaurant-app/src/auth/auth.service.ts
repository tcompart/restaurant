import jwt, {JwtPayload} from "jsonwebtoken";
import {AuthenticationRepository} from "./auth.repository";
import {
    AccountAlreadyExistsError,
    AdminSetupUnavailableError,
    InvalidAuthRequestError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordResetUnavailableError,
    UserNotFoundError,
    VerificationDeliveryUnavailableError
} from "./auth.errors";
import {AdminSetupStore} from "./admin.setup";
import {SecurityCodec} from "./encryption/security";
import {AuthenticatedUser, ManagedUser, NewPendingUser, PendingUser, User, UserRole} from "./user";
import {EmailNotifier} from "./notifier/notifier.types";

const TOKEN_LIFETIME_SECONDS = 60 * 60;
const EMAIL_VERIFICATION_LIFETIME_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_LIFETIME_MS = 60 * 60 * 1000;
const TOKEN_ISSUER = "restaurant-app";
const TOKEN_AUDIENCE = "restaurant-app-api";
const VALID_ROLES: Set<UserRole> = new Set(["USER", "STAFF", "ADMIN"]);

function isValidEmail(email: string): boolean {
    const parts = email.split("@");
    if (parts.length !== 2 || !parts[0] || !parts[1] || /\s/.test(email)) {
        return false;
    }

    const lastDot = parts[1].lastIndexOf(".");
    return lastDot > 0 && lastDot < parts[1].length - 1;
}

function maskEmail(email: string): string {
    const atIndex = email.indexOf("@");
    if (atIndex <= 0 || atIndex === email.length - 1) {
        return "***";
    }
    const local = email.slice(0, atIndex);
    const domain = email.slice(atIndex + 1);
    const maskedLocal = local.length <= 1 ? "*" : `${local[0]}***`;
    return `${maskedLocal}@${domain}`;
}

function linkWithToken(pageUrl: string, rawToken: string): {url: string; safeUrl: string} {
    const link = new URL(pageUrl);
    link.hash = new URLSearchParams({token: rawToken}).toString();
    const url = link.toString();
    const safeUrl = url.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return {url, safeUrl};
}

export interface RegisterInput {
    name: string;
    email: string;
}

export interface CompleteRegistrationInput {
    verificationToken: string;
    phone: string;
    password: string;
}

export interface LoginInput {
    email: string;
    password: string;
}

export interface PasswordResetRequestInput {
    email: string;
}

export interface PasswordResetInput {
    resetToken: string;
    password: string;
}

export interface RegisterInitialAdminInput extends RegisterInput {
    setupToken: string;
}

export interface PromoteInitialAdminInput extends LoginInput {
    setupToken: string;
}

export interface RegistrationResult {
    user: PendingUser;
}

export interface VerificationDelivery {
    notifier: EmailNotifier;
    pageUrl: string;
}

export class AuthService {
    constructor(
        private readonly repository: AuthenticationRepository,
        private readonly codec: SecurityCodec,
        private readonly jwtSecret: string,
        private readonly getVerificationDelivery?: () => VerificationDelivery,
        private readonly adminSetup?: AdminSetupStore,
        private readonly getPasswordResetDelivery?: () => VerificationDelivery
    ) {
        if (Buffer.byteLength(jwtSecret) < 32) {
            throw new Error("AUTH_JWT_SECRET must be at least 32 bytes");
        }
    }

    async register(input: RegisterInput): Promise<RegistrationResult> {
        return this.registerWithRoles(input, ["USER"]);
    }

    async registerInitialAdmin(input: RegisterInitialAdminInput): Promise<RegistrationResult> {
        await this.ensureAdminSetupAvailable(input?.setupToken);
        return this.registerWithRoles(input, ["ADMIN"], () => {
            if (!this.adminSetup!.consume(input.setupToken)) {
                throw new InvalidTokenError();
            }
        });
    }

    async promoteInitialAdmin(input: PromoteInitialAdminInput): Promise<{token: string; user: AuthenticatedUser}> {
        await this.ensureAdminSetupAvailable(input?.setupToken);
        const user = await this.authenticateCredentials(input);
        if (!this.adminSetup!.consume(input.setupToken)) {
            throw new InvalidTokenError();
        }
        const promoted = await this.repository.promoteToAdmin(user.id);
        if (!promoted) {
            throw new AdminSetupUnavailableError();
        }
        return {
            token: this.createToken(promoted),
            user: this.toAuthenticatedUser(promoted)
        };
    }

    private async ensureAdminSetupAvailable(setupToken: unknown): Promise<void> {
        if (!this.adminSetup || (await this.repository.hasAdmin())) {
            throw new AdminSetupUnavailableError();
        }
        if (typeof setupToken !== "string" || !this.adminSetup.isValid(setupToken)) {
            throw new InvalidTokenError();
        }
    }

    private async registerWithRoles(
        input: RegisterInput,
        roles: UserRole[],
        beforeCreate?: () => void
    ): Promise<RegistrationResult> {
        if (!this.getVerificationDelivery) {
            throw new VerificationDeliveryUnavailableError();
        }
        const delivery = this.getVerificationDelivery();

        const registration = this.validateRegistration(input);
        const emailHashes = this.codec.emailHashCandidates(registration.email);
        const existingEmail = await this.repository.findByEmailHashes(emailHashes);
        if (existingEmail) throw new AccountAlreadyExistsError();

        beforeCreate?.();

        const pendingUser: NewPendingUser = {
            name: registration.name,
            emailEnc: this.codec.emailEnc(registration.email),
            emailHash: this.codec.emailHash(registration.email)
        };
        const {rawToken, tokenHash} = this.codec.verifyTokenCreate();
        const user = await this.repository.createPendingUserWithToken(
            pendingUser,
            tokenHash,
            new Date(Date.now() + EMAIL_VERIFICATION_LIFETIME_MS),
            roles
        );

        const {url, safeUrl} = linkWithToken(delivery.pageUrl, rawToken);
        try {
            await delivery.notifier.sendVerificationEmail({
                toEmail: registration.email,
                subject: "Bitte bestätige deine E-Mail-Adresse",
                text: `Schließe deine Registrierung über diesen Link ab: ${url}\n\nBestätigungscode: ${rawToken}`,
                html: `<p>Schließe deine Registrierung über diesen Link ab:</p><p><a href="${safeUrl}">Registrierung abschließen</a></p><p>Bestätigungscode: ${rawToken}</p>`
            });
        } catch (error) {
            console.error("Verification email delivery failed.", error);
            throw new VerificationDeliveryUnavailableError();
        }

        return {
            user: this.toPendingUser(user)
        };
    }

    async completeRegistration(
        input: CompleteRegistrationInput
    ): Promise<{token: string; user: AuthenticatedUser}> {
        const registration = this.validateCompletion(input);
        const tokenHash = this.codec.verifyTokenHash(registration.verificationToken);
        const now = new Date();
        if (!(await this.repository.hasValidEmailVerificationToken(tokenHash, now))) {
            throw new InvalidTokenError();
        }

        const phoneHashCandidates = this.codec.phoneHashCandidates(registration.phone);
        if (await this.repository.findByPhoneHashes(phoneHashCandidates)) {
            throw new AccountAlreadyExistsError();
        }

        const user = await this.repository.completeRegistration(
            tokenHash,
            now,
            {
                phoneEnc: this.codec.phoneEnc(registration.phone),
                phoneHash: this.codec.phoneHash(registration.phone),
                phoneHashCandidates,
                passwordHash: await this.codec.passwordHash(registration.password)
            }
        );
        if (!user) throw new InvalidTokenError();

        return {
            token: this.createToken(user),
            user: this.toAuthenticatedUser(user)
        };
    }

    async login(input: LoginInput): Promise<{token: string; user: AuthenticatedUser}> {
        const user = await this.authenticateCredentials(input);
        return {
            token: this.createToken(user),
            user: this.toAuthenticatedUser(user)
        };
    }

    async requestPasswordReset(input: PasswordResetRequestInput): Promise<void> {
        if (!input || typeof input.email !== "string" || input.email.length > 254 || !isValidEmail(input.email.trim())) {
            throw new InvalidAuthRequestError("A valid email address is required.");
        }
        const delivery = this.passwordResetDelivery();

        const user = await this.repository.findByEmailHashes(this.codec.emailHashCandidates(input.email));
        if (!user?.is_verified) {
            return;
        }

        const {rawToken, tokenHash} = this.codec.verifyTokenCreate();
        await this.repository.replacePasswordResetToken(
            user.id,
            tokenHash,
            new Date(Date.now() + PASSWORD_RESET_LIFETIME_MS)
        );

        const {url, safeUrl} = linkWithToken(delivery.pageUrl, rawToken);
        try {
            await delivery.notifier.sendVerificationEmail({
                toEmail: this.codec.emailDec(user.emailEnc).value,
                subject: "Passwort zurücksetzen",
                text: `Über diesen Link setzt du ein neues Passwort: ${url}\n\nDer Link ist eine Stunde gültig. Falls du das nicht angefordert hast, kannst du diese E-Mail ignorieren.`,
                html: `<p>Über diesen Link setzt du ein neues Passwort:</p><p><a href="${safeUrl}">Passwort zurücksetzen</a></p><p>Der Link ist eine Stunde gültig. Falls du das nicht angefordert hast, kannst du diese E-Mail ignorieren.</p>`
            });
        } catch (error) {
            console.error("Password reset email delivery failed.", error);
        }
    }

    private passwordResetDelivery(): VerificationDelivery {
        if (!this.getPasswordResetDelivery) {
            throw new PasswordResetUnavailableError();
        }
        try {
            return this.getPasswordResetDelivery();
        } catch (error) {
            if (error instanceof VerificationDeliveryUnavailableError) throw new PasswordResetUnavailableError();
            throw error;
        }
    }

    async resetPassword(input: PasswordResetInput): Promise<void> {
        if (!input || typeof input.resetToken !== "string" ||
            input.resetToken.length === 0 || input.resetToken.length > 256) {
            throw new InvalidAuthRequestError("A valid reset token is required.");
        }
        if (typeof input.password !== "string" || input.password.length === 0 || input.password.length > 128) {
            throw new InvalidAuthRequestError("Password must contain between 1 and 128 characters.");
        }

        const user = await this.repository.resetPassword(
            this.codec.verifyTokenHash(input.resetToken),
            new Date(),
            await this.codec.passwordHash(input.password)
        );
        if (!user) throw new InvalidTokenError();
    }

    private async authenticateCredentials(input: LoginInput): Promise<User> {
        if (!input || typeof input.email !== "string" || input.email.length > 254 ||
            typeof input.password !== "string" || input.password.length > 128) {
            throw new InvalidAuthRequestError("Email and password are required.");
        }

        const user = await this.repository.findByEmailHashes(this.codec.emailHashCandidates(input.email));
        if (!user || !user.is_verified || !user.passwordHash ||
            !(await this.codec.passwordVerify(input.password, user.passwordHash)).valid) {
            throw new InvalidCredentialsError();
        }

        return user;
    }

    async verifyToken(token: string): Promise<AuthenticatedUser> {
        if (typeof token !== "string" || token.length === 0) {
            throw new InvalidTokenError();
        }

        let decoded: string | JwtPayload;
        try {
             decoded = jwt.verify(token, this.jwtSecret, {
                algorithms: ["HS256"],
                issuer: TOKEN_ISSUER,
                audience: TOKEN_AUDIENCE
            });
        } catch (error) {
            if (error instanceof InvalidTokenError) throw error;
            throw new InvalidTokenError();
        }
        if (typeof decoded === "string" || !this.hasValidClaims(decoded)) {
            throw new InvalidTokenError();
        }

        const payload = decoded as JwtPayload;
        const user = await this.repository.findById(payload.sub!);
        if (!user?.is_verified) throw new InvalidTokenError();
        return this.toAuthenticatedUser(user);
    }

    async listUsers(): Promise<ManagedUser[]> {
        const users = await this.repository.listVerifiedUsers();
        return users.map(user => this.toManagedUser(user));
    }

    async updateUserRoles(userId: string, roles: UserRole[]): Promise<ManagedUser> {
        if (typeof userId !== "string" || userId.trim().length === 0) {
            throw new InvalidAuthRequestError("User id is required.");
        }
        if (!Array.isArray(roles) || roles.length === 0 || !roles.every(role => VALID_ROLES.has(role))) {
            throw new InvalidAuthRequestError("At least one valid role is required.");
        }
        const uniqueRoles = [...new Set(roles)];
        const updated = await this.repository.updateUserRoles(userId, uniqueRoles);
        if (!updated) {
            throw new UserNotFoundError();
        }
        return this.toManagedUser(updated);
    }

    private validateRegistration(input: RegisterInput): RegisterInput {
        if (!input || typeof input !== "object") {
            throw new InvalidAuthRequestError("Invalid registration request.");
        }
        const {name, email} = input;
        if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
            throw new InvalidAuthRequestError("Name is required and must be at most 100 characters.");
        }
        if (typeof email !== "string" || email.length > 254 ||
            !isValidEmail(email.trim())) {
            throw new InvalidAuthRequestError("A valid email address is required.");
        }
        return {name: name.trim(), email: email.trim()};
    }

    private validateCompletion(input: CompleteRegistrationInput): CompleteRegistrationInput {
        if (!input || typeof input !== "object" ||
            typeof input.verificationToken !== "string" ||
            input.verificationToken.length === 0 || input.verificationToken.length > 256) {
            throw new InvalidAuthRequestError("A valid verification token is required.");
        }
        const {phone, password} = input;
        const phoneDigits = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
        if (typeof phone !== "string" || !/^\+?[0-9\s().-]{7,32}$/.test(phone.trim()) ||
            phoneDigits.length < 7 || phoneDigits.length > 15) {
            throw new InvalidAuthRequestError("A valid phone number is required.");
        }
        if (typeof password !== "string" || password.length === 0 || password.length > 128) {
            throw new InvalidAuthRequestError("Password must contain between 1 and 128 characters.");
        }
        return {
            verificationToken: input.verificationToken,
            phone: phone.trim(),
            password
        };
    }

    private createToken(user: User): string {
        return jwt.sign(
            {roles: user.roles},
            this.jwtSecret,
            {
                algorithm: "HS256",
                audience: TOKEN_AUDIENCE,
                expiresIn: TOKEN_LIFETIME_SECONDS,
                issuer: TOKEN_ISSUER,
                subject: user.id
            }
        );
    }

    private hasValidClaims(payload: JwtPayload): boolean {
        return typeof payload.sub === "string" &&
            typeof payload.exp === "number" &&
            Array.isArray(payload.roles) &&
            payload.roles.length > 0 &&
            payload.roles.every(role => VALID_ROLES.has(role));
    }

    private toPendingUser(user: User): PendingUser {
        return {id: user.id, name: user.name, roles: user.roles, is_verified: user.is_verified};
    }

    private toAuthenticatedUser(user: User): AuthenticatedUser {
        return {id: user.id, name: user.name, roles: user.roles};
    }

    private toManagedUser(user: User): ManagedUser {
        return {
            id: user.id,
            name: user.name,
            email: maskEmail(this.codec.emailDec(user.emailEnc).value),
            roles: user.roles
        };
    }
}
