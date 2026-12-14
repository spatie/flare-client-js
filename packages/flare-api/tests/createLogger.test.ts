import { afterEach, expect, test, vi } from 'vitest';

import { createLogger } from '../src/createLogger';

afterEach(() => {
    vi.restoreAllMocks();
});

test('writes to the console with the prefix', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = createLogger('@flareapp/test');

    logger.info('one');
    logger.warn('two');
    logger.error('three');

    expect(log).toHaveBeenCalledWith('@flareapp/test: one');
    expect(warn).toHaveBeenCalledWith('@flareapp/test: two');
    expect(error).toHaveBeenCalledWith('@flareapp/test: three');
});

test('reads the target on each call', () => {
    const first = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const second = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    let target = first;
    const logger = createLogger('@flareapp/test', () => target);

    logger.info('one');
    target = second;
    logger.info('two');

    expect(first.info).toHaveBeenCalledWith('@flareapp/test: one');
    expect(second.info).toHaveBeenCalledWith('@flareapp/test: two');
});
