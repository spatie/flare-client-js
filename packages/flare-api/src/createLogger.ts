type LogTarget = Record<'info' | 'warn' | 'error', (message: string) => void>;

export type Logger = LogTarget;

const consoleTarget: LogTarget = {
    info: (message) => console.log(message),
    warn: (message) => console.warn(message),
    error: (message) => console.error(message),
};

// `target` is a function, because a build tool can give its own logger after the plugin is made.
export function createLogger(prefix: string, target: () => LogTarget = () => consoleTarget): Logger {
    const write = (level: keyof LogTarget) => (message: string) => target()[level](`${prefix}: ${message}`);

    return { info: write('info'), warn: write('warn'), error: write('error') };
}
