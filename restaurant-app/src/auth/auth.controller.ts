import {AuthenticatedUser} from "./user";
import {AuthService, CompleteRegistrationInput, LoginInput, RegisterInput} from "./auth.service";

export class AuthController {
    constructor(private readonly service: AuthService) {}

    register(input: RegisterInput): ReturnType<AuthService["register"]> {
        return this.service.register(input);
    }

    completeRegistration(input: CompleteRegistrationInput): ReturnType<AuthService["completeRegistration"]> {
        return this.service.completeRegistration(input);
    }

    login(input: LoginInput): ReturnType<AuthService["login"]> {
        return this.service.login(input);
    }

    verifyToken(token: string): Promise<AuthenticatedUser> {
        return this.service.verifyToken(token);
    }
}
