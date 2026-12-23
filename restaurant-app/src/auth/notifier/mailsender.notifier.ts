import {EmailNotifier, MailMessage} from "./notifier.types";

interface MailerSendConfig {
    apiToken: string;
    fromEmail: string;
    fromName: string;
}

export function createMailerSendNotifier(config: MailerSendConfig): EmailNotifier {
    return {
        async sendVerificationEmail(message: MailMessage): Promise<void> {
            const response = await fetch('https://api.mailersend.com/v1/email', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                    Authorization: `Bearer ${config.apiToken}`,
                },
                body: JSON.stringify({
                    from: {
                        email: config.fromEmail,
                        name: config.fromName,
                    },
                    to: [
                        {
                            email: message.toEmail,
                            ...(message.toName ? { name: message.toName } : {}),
                        },
                    ],
                    subject: message.subject,
                    text: message.text,
                    html: message.html,
                }),
                signal: AbortSignal.timeout(10_000),
            });

            if (!response.ok) {
                throw new Error(`MailerSend HTTP error ${response.status}`);
            }
        },
    };
}