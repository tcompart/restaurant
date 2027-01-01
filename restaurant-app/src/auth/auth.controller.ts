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

    resetPassword(input: PasswordResetInput): Promise<void> {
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
}
