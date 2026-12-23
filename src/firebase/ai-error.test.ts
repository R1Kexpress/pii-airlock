import { describe, expect, it } from 'vitest';
import {
  classifyCloudFetchError,
  formatModelCallErrorCode,
  parseFetchHostFromMessage,
} from './ai-error';

describe('parseFetchHostFromMessage', () => {
  it('extracts host without response body', () => {
    const msg =
      'Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/x: [403 Forbidden] PERMISSION_DENIED';
    expect(parseFetchHostFromMessage(msg)).toBe('firebasevertexai.googleapis.com');
  });
});

describe('formatModelCallErrorCode', () => {
  it('includes status and host from AIError-shaped objects', () => {
    const error = Object.assign(new Error('x'), {
      code: 'fetch-error',
      message:
        'firebase/ai: Error fetching from https://firebasevertexai.googleapis.com/v1beta/p: [403 Forbidden] body',
      customErrorData: { status: 403, statusText: 'Forbidden' },
    });
    expect(formatModelCallErrorCode(error)).toBe(
      'fetch-error;status=403;host=firebasevertexai.googleapis.com',
    );
  });

  it('keeps api-not-enabled', () => {
    const error = Object.assign(new Error('x'), {
      code: 'api-not-enabled',
      customErrorData: { status: 403 },
    });
    expect(formatModelCallErrorCode(error)).toBe('api-not-enabled;status=403');
  });

  it('rejects unsafe base codes', () => {
    expect(formatModelCallErrorCode(Object.assign(new Error('x'), { code: 'bad code' }))).toBe(
      'model-call-failed',
    );
  });
});

describe('classifyCloudFetchError', () => {
  it('maps 403 on vertex to api-key-referrer by default', () => {
    expect(
      classifyCloudFetchError('fetch-error;status=403;host=firebasevertexai.googleapis.com'),
    ).toBe('api-key-referrer');
  });

  it('maps app check host to app-check', () => {
    expect(
      classifyCloudFetchError('fetch-error;status=403;host=firebaseappcheck.googleapis.com'),
    ).toBe('app-check');
  });
});