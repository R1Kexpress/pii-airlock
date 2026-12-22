import type { DetectionSpan } from '../detection/types';
import type { RemotePolicy } from '../firebase/policy-keys';
import type { PiiType } from '../detection/types';
import type { OnDeviceStatus } from './hybrid-model';
import {
  type InferenceModeSetting,
  type InferenceRunReport,
  type RunSource,
  isInferenceModeSetting,
} from './modes';
import type { AppCheckStatus } from '../firebase/app-check';

/**
 * Message protocol between callers (popup, diagnostics, service worker) and the inference host.
 *
 * Request payloads carry prompt text because the host needs it; responses and stored reports
 * never do. Nothing here may be logged.
 */
export {
  INFERENCE_HOST_TARGET,
  InferenceMessageType,
  isHostPingRequest,
  isHostPong,
  type HostPongResponse,
} from './host-protocol';
import { INFERENCE_HOST_TARGET, InferenceMessageType } from './host-protocol';

export interface ModelDetectRequest {
  type: typeof InferenceMessageType.MODEL_DETECT;
  text: string;
  /** Test override; when absent the worker uses the stored mode preference. */
  mode?: InferenceModeSetting;
}

export interface ModelDiagnosticsRequest {
  type: typeof InferenceMessageType.MODEL_DIAGNOSTICS;
}

export interface HostDetectRequest {
  target: typeof INFERENCE_HOST_TARGET;
  type: typeof InferenceMessageType.HOST_DETECT;
  text: string;
  mode: InferenceModeSetting;
}

export interface HostDiagnosticsRequest {
  target: typeof INFERENCE_HOST_TARGET;
  type: typeof InferenceMessageType.HOST_DIAGNOSTICS;
}

export interface HostPingRequest {
  target: typeof INFERENCE_HOST_TARGET;
  type: typeof InferenceMessageType.HOST_PING;
}

export interface HostSyncPolicyRequest {
  target: typeof INFERENCE_HOST_TARGET;
  type: typeof InferenceMessageType.HOST_SYNC_POLICY;
}

export interface HostSubmitTelemetryRequest {
  target: typeof INFERENCE_HOST_TARGET;
  type: typeof InferenceMessageType.HOST_SUBMIT_TELEMETRY;
  categories: Partial<Record<PiiType, number>>;
  mode?: RunSource;
}

export type PolicySyncResponse =
  | { ok: true; policy: RemotePolicy; source: 'remote' | 'local' }
  | { ok: false; errorCode: string };

export type TelemetrySubmitResponse =
  | { ok: true }
  | { ok: false; errorCode: string };

export type ModelDetectResponse =
  | { ok: true; spans: DetectionSpan[]; run: InferenceRunReport }
  | { ok: false; errorCode: string; run?: InferenceRunReport };

export interface HostDiagnostics extends OnDeviceStatus {
  appCheck: AppCheckStatus | 'init-failed';
  context: 'offscreen-document' | 'extension-page';
}

export type DiagnosticsResponse =
  | { ok: true; diagnostics: HostDiagnostics }
  | { ok: false; errorCode: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isModelDetectRequest(value: unknown): value is ModelDetectRequest {
  return (
    isRecord(value) &&
    value.type === InferenceMessageType.MODEL_DETECT &&
    typeof value.text === 'string' &&
    (value.mode === undefined || isInferenceModeSetting(value.mode))
  );
}

export function isModelDiagnosticsRequest(value: unknown): value is ModelDiagnosticsRequest {
  return isRecord(value) && value.type === InferenceMessageType.MODEL_DIAGNOSTICS;
}

export function isHostDetectRequest(value: unknown): value is HostDetectRequest {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_DETECT &&
    typeof value.text === 'string' &&
    isInferenceModeSetting(value.mode)
  );
}

export function isHostDiagnosticsRequest(value: unknown): value is HostDiagnosticsRequest {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_DIAGNOSTICS
  );
}

export function isHostSyncPolicyRequest(value: unknown): value is HostSyncPolicyRequest {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_SYNC_POLICY
  );
}

export function isHostSubmitTelemetryRequest(
  value: unknown,
): value is HostSubmitTelemetryRequest {
  return (
    isRecord(value) &&
    value.target === INFERENCE_HOST_TARGET &&
    value.type === InferenceMessageType.HOST_SUBMIT_TELEMETRY &&
    typeof value.categories === 'object' &&
    value.categories !== null
  );
}
