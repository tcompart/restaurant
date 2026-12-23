export interface EmailNotifier {
    sendVerificationEmail(message: MailMessage): Promise<void>;
}

export interface SmsNotifier {
    sendLoginCode(to: string, code: string): Promise<void>;
}

export interface MailMessage {
    toEmail: string;
    toName?: string;
    subject: string;
    text: string;
    html: string;
}