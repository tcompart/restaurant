export class AuthError extends Error {
    constructor(
        message: string,
        readonly statusCode: number
    ) {
        super(message);
        this.name = new.target.name;
        Object.setPrototypeOf(this, new.target.prototype);
    }
}

export class InvalidAuthRequestError extends AuthError {
    constructor(message: string) {
        super(message, 400);
    }
}

export class AccountAlreadyExistsError extends AuthError {
    constructor() {
        super("An account with those contact details already exists.", 409);
    }
}

export class InvalidCredentialsError extends AuthError {
    constructor() {
        super("Invalid email or password.", 401);
    }
}

export class InvalidTokenError extends AuthError {
    constructor() {
        super("Invalid or expired token.", 401);
    }
}

export class VerificationDeliveryUnavailableError extends AuthError {
    constructor() {
        super("Account registration is unavailable until email delivery is configured.", 503);
    }
}

export class PasswordResetUnavailableError extends AuthError {
    constructor() {
        super("Password reset is unavailable until email delivery is configured.", 503);
    }
}

export class AdminSetupUnavailableError extends AuthError {
    constructor() {
        super("Admin setup is not available.", 403);
    }
}

export class UserNotFoundError extends AuthError {
    constructor() {
        super("User not found.", 404);
    }
}

export class LastAdminRemovalError extends AuthError {
    constructor() {
        super("Cannot remove ADMIN role from the last admin.", 409);
    }
}
