import {SmsNotifier} from "./notifier.types";

/**
 * Local and test replacement for a real SMS provider. Messages are logged without the recipient so codes can be read during local development.
 */
export function createLocalSmsNotifier(log: (message: string) => void = console.log): SmsNotifier {
    return {
        async sendSms(to: string, text: string): Promise<void> {
            log("[local SMS] " + text);
        }
    };
}
