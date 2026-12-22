import { type InferenceModeSetting, isInferenceModeSetting } from './modes';
import type { PiiType } from '../detection/types';
import type { RunSource } from './modes';

/** Lightweight host message protocol (no Firebase imports) for offscreen bootstrap. */
export const INFERENCE_HOST_TARGET = 'inference-host' as const;

export const InferenceMessageType = {
  MODEL_DETECT: 'AIRLOCK_MODEL_DETECT',
  MODEL_DIAGNOSTICS: 'AIRLOCK_MODEL_DIAGNOSTICS',
  HOST_DETECT: 'AIRLOCK_HOST_DETECT',
  HOST_DIAGNOSTICS: 'AIRLOCK_HOST_DIAGNOSTICS',
  HOST_SYNC_POLICY: 'AIRLOCK_HOST_SYNC_POLICY',
  HOST_SUBMIT_TELEMETRY: 'AIRLOCK_HOST_SUBMIT_TELEMETRY',
  HOST_PING: 'AIRLOCK_HOST_PING',
  HOST_PONG: 'AIRLOCK_HOST_PONG',
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export interface HostDetectRequestMessage {
  target: typeof INFERENCE_HOST_TARGET;
  type: typeof InferenceMessageType.HOST_DETECT;
  text: string;
  mode: InferenceModeSetting;
}

export function isHostDetectRequest(value: unknown): value is HostDetectRequestMessage {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_DETECT &&
    typeof value.text === 'string' &&
    isInferenceModeSetting(value.mode)
  );
}

export function isHostDiagnosticsRequest(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_DIAGNOSTICS
  );
}

export function isHostPingRequest(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_PING
  );
}

export function isHostSyncPolicyRequest(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_SYNC_POLICY
  );
}

export interface HostSubmitTelemetryRequestMessage {
  target: typeof INFERENCE_HOST_TARGET;
  type: typeof InferenceMessageType.HOST_SUBMIT_TELEMETRY;
  categories: Partial<Record<PiiType, number>>;
  mode?: RunSource;
}

export function isHostSubmitTelemetryRequest(
  value: unknown,
): value is HostSubmitTelemetryRequestMessage {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_SUBMIT_TELEMETRY &&
    typeof value.categories === 'object' &&
    value.categories !== null
  );
}

export type HostPongResponse = {
  ok: true;
  type: typeof InferenceMessageType.HOST_PONG;
};

export function isHostPong(value: unknown): value is HostPongResponse {
  return (
    isRecord(value) &&
    value.ok === true &&
    value.type === InferenceMessageType.HOST_PONG
  );
}