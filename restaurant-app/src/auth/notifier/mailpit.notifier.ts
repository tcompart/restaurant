import {createTransport} from "nodemailer";
import {EmailNotifier} from "./notifier.types";

export function createMailpitNotifier(): EmailNotifier {
    // Mailpit is a local development service; SMTP connects only to the loopback interface.
    const transport = createTransport({ // NOSONAR
        host: "127.0.0.1",
        port: 1025,
        secure: false,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 10_000
    });

    return {
        async sendVerificationEmail(message) {
            const result = await transport.sendMail({
                from: {name: "Restaurant", address: "noreply@restaurant.test"},
                to: {name: message.toName ?? "", address: message.toEmail},
                subject: message.subject,
                text: message.text,
                html: message.html
            });
            if (result.rejected.length > 0 || result.accepted.length === 0) {
                throw new Error("Mailpit rejected the verification email");
            }
        }
    };
}
