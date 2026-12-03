// @vitest-environment jsdom
import { frozenClock } from '@flareapp/test-helpers';
import { beforeEach, expect, test, vi } from 'vitest';

import { Flare, type FileReader, type Span } from '../src';
import { FakeApi } from './helpers';

let fakeApi: FakeApi;
let client: Flare;

beforeEach(() => {
    fakeApi = new FakeApi();
    client = new Flare(fakeApi).configure({ key: 'key', debug: true });
});

test('report() emits new-format payload with required attributes', async () => {
    await client.report(new Error('boom'));

    const r = fakeApi.lastReport!;
    expect(r.message).toBe('boom');
    expect(r.exceptionClass).toBe('Error');
    expect(r.isLog).toBeUndefined();
    expect(r.attributes['telemetry.sdk.language']).toBe('javascript');
    expect(r.attributes['telemetry.sdk.name']).toBe('@flareapp/core');
    expect(r.attributes['flare.language.name']).toBe('javascript');
});

test('report() emits flare.entry_point.type=web when browser collector is injected', async () => {
    const browserClient = new Flare(fakeApi, () => ({ 'flare.entry_point.type': 'web' })).configure({
        key: 'key',
        debug: true,
    });
    await browserClient.report(new Error('boom'));
    expect(fakeApi.lastReport!.attributes['flare.entry_point.type']).toBe('web');
});

test('report() seenAtUnixNano is roughly current time in nanoseconds', async () => {
    const before = Date.now() * 1_000_000;
    await client.report(new Error('x'));
    const after = Date.now() * 1_000_000;

    const seen = fakeApi.lastReport!.seenAtUnixNano;
    // Allow ~1ms wiggle in either direction.
    expect(seen).toBeGreaterThanOrEqual(before - 1_000_000);
    expect(seen).toBeLessThanOrEqual(after + 1_000_000);
});

test('reportMessage() sets isLog true and exceptionClass=Log', async () => {
    await client.reportMessage('Hello, Flare!');

    expect(fakeApi.lastReport!.isLog).toBe(true);
    expect(fakeApi.lastReport!.exceptionClass).toBe('Log');
    expect(fakeApi.lastReport!.message).toBe('Hello, Flare!');
    expect(fakeApi.lastReport!.level).toBeUndefined();
});

test('reportMessage() with explicit level emits level field', async () => {
    await client.reportMessage('hi', 'warning');

    expect(fakeApi.lastReport!.level).toBe('warning');
});

test('payload contains stacktrace with camelCase frames', async () => {
    await client.report(new Error('x'));

    const frame = fakeApi.lastReport!.stacktrace[0];
    expect(frame).toHaveProperty('lineNumber');
    expect(frame).toHaveProperty('file');
    expect(frame).not.toHaveProperty('line_number');
});

test('does not report browser extension errors by default', async () => {
    await client.test();
    expect(fakeApi.lastReportBrowserExtensionErrors).toBe(false);
});

test('can be configured to report browser extension errors', async () => {
    client.configure({ reportBrowserExtensionErrors: true });
    await client.test();
    expect(fakeApi.lastReportBrowserExtensionErrors).toBe(true);
});

test('auto-populates code from error.code when string', async () => {
    const err = Object.assign(new Error('boom'), { code: 'ENOTFOUND' });
    await client.report(err);

    expect(fakeApi.lastReport!.code).toBe('ENOTFOUND');
});

test('omits code when error.code is missing', async () => {
    await client.report(new Error('boom'));

    expect(fakeApi.lastReport!.code).toBeUndefined();
});

test('addContext writes into attributes["context.custom"]', async () => {
    client.addContext('userId', 7);

    await client.report(new Error('x'));

    expect(fakeApi.lastReport!.attributes['context.custom']).toEqual({ userId: 7 });
});

test('addContextGroup writes into attributes["context.<group>"]', async () => {
    client.addContextGroup('tenant', { id: 9 });

    await client.report(new Error('x'));

    expect(fakeApi.lastReport!.attributes['context.tenant']).toEqual({ id: 9 });
});

test('per-call attributes win over collected attributes', async () => {
    await client.report(new Error('x'), { 'telemetry.sdk.name': 'overridden' });

    expect(fakeApi.lastReport!.attributes['telemetry.sdk.name']).toBe('overridden');
});

test('events is always an array — never undefined', async () => {
    await client.report(new Error('x'));
    expect(Array.isArray(fakeApi.lastReport!.events)).toBe(true);
});

test('seenAtUnixNano reflects report() entry time, not post-stacktrace time', async () => {
    frozenClock();
    const entryNs = Date.now() * 1_000_000;

    client.configure({
        beforeEvaluate: (e) => {
            vi.advanceTimersByTime(5000);
            return e;
        },
    });

    await client.report(new Error('x'));

    expect(fakeApi.lastReport!.seenAtUnixNano).toBe(entryNs);

    vi.useRealTimers();
});

test('coerces non-Error inputs to a string message and Error class', async () => {
    await client.report('plain string boom' as unknown as Error);

    expect(fakeApi.lastReport!.message).toBe('plain string boom');
    expect(fakeApi.lastReport!.exceptionClass).toBe('Error');
});

test.each([
    ['report()', (flare: Flare) => flare.report(new Error('x'))],
    ['reportMessage()', (flare: Flare) => flare.reportMessage('x')],
    ['reportUnhandledRejection()', (flare: Flare) => flare.reportUnhandledRejection('x')],
])('%s links the report to the active span of a sampled trace', async (_, send) => {
    client.configure({ enableTracing: true });

    const span = await client.withSpan('op', (active) => send(client).then(() => active));

    expect(fakeApi.lastReport!.traceId).toBe(span.traceId);
    expect(fakeApi.lastReport!.spanId).toBe(span.spanId);
    expect(fakeApi.lastReport!.traceSampled).toBe(true);
});

test('sends the ids of an unsampled trace with traceSampled false', async () => {
    client.configure({ enableTracing: true, tracesSampleRate: 0 });

    const span = await client.withSpan('op', (active) => client.report(new Error('x')).then(() => active));

    expect(fakeApi.lastReport!.traceId).toBe(span.traceId);
    expect(fakeApi.lastReport!.spanId).toBe(span.spanId);
    expect(fakeApi.lastReport!.traceSampled).toBe(false);
});

test('leaves the trace fields out when no span is active', async () => {
    client.configure({ enableTracing: true });

    await client.report(new Error('x'));

    expect(fakeApi.lastReport).not.toHaveProperty('traceId');
    expect(fakeApi.lastReport).not.toHaveProperty('spanId');
    expect(fakeApi.lastReport).not.toHaveProperty('traceSampled');
});

test('leaves the trace fields out when tracing is disabled, even inside withSpan', async () => {
    await client.withSpan('op', () => client.report(new Error('x')));

    expect(fakeApi.lastReport).not.toHaveProperty('traceId');
    expect(fakeApi.lastReport).not.toHaveProperty('spanId');
    expect(fakeApi.lastReport).not.toHaveProperty('traceSampled');
});

test('links the span that was active when the error was reported, not after the stack trace was read', async () => {
    let navigationRoot: Span | undefined;
    const fileReader: FileReader = {
        read: async () => {
            navigationRoot = tracingClient.startSpan('navigation');
            tracingClient.tracer.setActiveRoot(navigationRoot);
            return null;
        },
    };
    const tracingClient = new Flare(fakeApi, undefined, fileReader).configure({
        key: 'key',
        debug: true,
        enableTracing: true,
    });
    const pageloadRoot = tracingClient.startSpan('pageload');
    tracingClient.tracer.setActiveRoot(pageloadRoot);

    const error = new Error('x');
    error.stack = 'Error: x\n    at boom (https://example.com/trace-link-before-stack-trace.js:1:1)';
    await tracingClient.report(error);

    expect(navigationRoot).toBeDefined();
    expect(tracingClient.tracer.getActiveSpan()).toBe(navigationRoot);
    expect(fakeApi.lastReport!.traceId).toBe(pageloadRoot.traceId);
    expect(fakeApi.lastReport!.spanId).toBe(pageloadRoot.spanId);
    expect(fakeApi.lastReport!.traceSampled).toBe(true);
});
