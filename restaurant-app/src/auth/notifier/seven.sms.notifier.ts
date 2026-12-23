import {SmsNotifier} from "./notifier.types";

export interface SevenIoConfig {
    apiKey: string;
    sender?: string;
}

interface SevenIoSmsResponse {
    success?: string | number | boolean;
    messages?: Array<{
        success?: boolean;
        error?: string | null;
        error_text?: string | null;
    }>;
}

export function createSevenIoSmsNotifier(config: SevenIoConfig): SmsNotifier {
    return {
        async sendLoginCode(toPhone: string, text: string): Promise<void> {
            const normalizedRecipient = toPhone.trim().replace(/^\+/, '');

            const response = await fetch('https://gateway.seven.io/api/sms', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-Api-Key': config.apiKey,
                },
                body: JSON.stringify({
                    to: normalizedRecipient,
                    text,
                    ...(config.sender ? {from: config.sender} : {}),
                }),
                signal: AbortSignal.timeout(10_000),
            });

            if (!response.ok) {
                throw new Error(`seven.io HTTP error: ${response.status}`);
            }

            const data = (await response.json()) as SevenIoSmsResponse;
            const firstMsg = data.messages?.[0];

            const isOk =
                data.success === true ||
                data.success === '100' ||
                data.success === 100 ||
                firstMsg?.success === true;

            if (!isOk) {
                const reason = firstMsg?.error_text ?? firstMsg?.error ?? String(data.success ?? 'unknown');
                throw new Error(`seven.io delivery rejected: ${reason}`);
            }
        },
    };
}