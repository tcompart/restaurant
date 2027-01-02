import {AuthenticatedUser, ManagedUser, UserRole} from "./user";
import {
    AuthService,
    CompleteRegistrationInput,
    LoginInput,
    PasswordResetInput,
    PasswordResetRequestInput,
    PromoteInitialAdminInput,
    RegisterInitialAdminInput,
    RegisterInput
} from "./auth.service";

export class AuthController {
    constructor(private readonly service: AuthService) {}

    register(input: RegisterInput): ReturnType<AuthService["register"]> {
        return this.service.register(input);
    }

    registerInitialAdmin(input: RegisterInitialAdminInput): ReturnType<AuthService["registerInitialAdmin"]> {
        return this.service.registerInitialAdmin(input);
    }

    promoteInitialAdmin(input: PromoteInitialAdminInput): ReturnType<AuthService["promoteInitialAdmin"]> {
        return this.service.promoteInitialAdmin(input);
    }

    completeRegistration(input: CompleteRegistrationInput): ReturnType<AuthService["completeRegistration"]> {
        return this.service.completeRegistration(input);
    }

    login(input: LoginInput): ReturnType<AuthService["login"]> {
        return this.service.login(input);
    }

    requestPasswordReset(input: PasswordResetRequestInput): Promise<void> {
        return this.service.requestPasswordReset(input);
    }

    resetPassword(input: PasswordResetInput): ReturnType<AuthService["resetPassword"]> {
        return this.service.resetPassword(input);
    }

    verifyToken(token: string): Promise<AuthenticatedUser> {
        return this.service.verifyToken(token);
    }

    listUsers(): Promise<ManagedUser[]> {
        return this.service.listUsers();
    }

    updateUserRoles(userId: string, roles: UserRole[]): Promise<ManagedUser> {
        return this.service.updateUserRoles(userId, roles);
    }

    requestPhoneVerification(userId: string) {
        return this.service.requestPhoneVerification(userId);
    }

    confirmPhoneVerification(userId: string, code: unknown) {
        return this.service.confirmPhoneVerification(userId, code);
    }

    getTwoFactorStatus(userId: string) {
        return this.service.getTwoFactorStatus(userId);
    }

    startTotpSetup(userId: string) {
        return this.service.startTotpSetup(userId);
    }

    confirmTotpSetup(userId: string, code: unknown) {
        return this.service.confirmTotpSetup(userId, code);
    }


    requestTwoFactorSmsCode(userId: string) {
        return this.service.requestTwoFactorSmsCode(userId);
    }

    disableTwoFactor(userId: string, input: Parameters<AuthService["disableTwoFactor"]>[1]) {
        return this.service.disableTwoFactor(userId, input);
    }

    regenerateBackupCodes(userId: string, input: Parameters<AuthService["regenerateBackupCodes"]>[1]) {
        return this.service.regenerateBackupCodes(userId, input);
    }

    requestLoginSmsCode(challengeToken: unknown) {
        return this.service.requestLoginSmsCode(challengeToken);
    }

    completeLoginTwoFactor(input: Parameters<AuthService["completeLoginTwoFactor"]>[0]) {
        return this.service.completeLoginTwoFactor(input);
    }

    requestPasswordResetSmsCode(challengeToken: unknown, resetToken: unknown) {
        return this.service.requestPasswordResetSmsCode(challengeToken, resetToken);
    }

    resetPasswordWithTwoFactor(input: Parameters<AuthService["resetPasswordWithTwoFactor"]>[0]) {
        return this.service.resetPasswordWithTwoFactor(input);
    }
}
