import {
  HostBridgeError,
  isHostBridgeErrorCode,
  logHostBridgeCode,
  logInferenceModelCode,
} from './host-errors';
import { ensureOffscreenHostReady } from './offscreen-manager';
import {
  INFERENCE_HOST_TARGET,
  InferenceMessageType,
  type DiagnosticsResponse,
  type HostDetectRequest,
  type HostDiagnosticsRequest,
  type ModelDetectResponse,
  isModelDetectRequest,
  isModelDiagnosticsRequest,
} from './messages';
import { maybeSubmitSpansTelemetry } from '../background/telemetry-bridge';
import { setInferenceMode } from '../background/state';
import { getModeSetting, saveLastRun } from './settings';
import { toUiInferenceMode, type InferenceModeSetting } from './modes';

async function sendToHost<T>(
  message: HostDetectRequest | HostDiagnosticsRequest,
): Promise<T> {
  await ensureOffscreenHostReady();
  try {
    const response = await chrome.runtime.sendMessage(message);
    if (response === undefined) {
      throw new HostBridgeError('host-no-response');
    }
    return response as T;
  } catch (error) {
    if (error instanceof HostBridgeError) throw error;
    throw new HostBridgeError('host-message-failed');
  }
}

function toModelFailure(error: unknown): ModelDetectResponse {
  if (error instanceof HostBridgeError) {
    logHostBridgeCode(error.code);
    return { ok: false, errorCode: error.code };
  }
  logHostBridgeCode('host-unreachable');
  return { ok: false, errorCode: 'host-unreachable' };
}

function toDiagnosticsFailure(error: unknown): DiagnosticsResponse {
  if (error instanceof HostBridgeError) {
    logHostBridgeCode(error.code);
    return { ok: false, errorCode: error.code };
  }
  logHostBridgeCode('host-unreachable');
  return { ok: false, errorCode: 'host-unreachable' };
}

export async function requestModelDetection(
  text: string,
  mode?: InferenceModeSetting,
): Promise<ModelDetectResponse> {
  const resolvedMode = mode ?? (await getModeSetting());
  let response: ModelDetectResponse | undefined;
  try {
    response = await sendToHost<ModelDetectResponse | undefined>({
      target: INFERENCE_HOST_TARGET,
      type: InferenceMessageType.HOST_DETECT,
      text,
      mode: resolvedMode,
    });
  } catch (error) {
    return toModelFailure(error);
  }
  if (!response || typeof response !== 'object' || typeof response.ok !== 'boolean') {
    logHostBridgeCode('host-bad-response');
    return { ok: false, errorCode: 'host-bad-response' };
  }
  if (response.run) {
    await saveLastRun(response.run);
    await setInferenceMode(toUiInferenceMode(response.run.source));
  }
  if (response.ok && response.spans) {
    void maybeSubmitSpansTelemetry(response.spans, response.run?.source);
  }
  if (!response.ok && response.errorCode) {
    if (isHostBridgeErrorCode(response.errorCode)) {
      logHostBridgeCode(response.errorCode);
    } else {
      logInferenceModelCode(response.errorCode);
    }
  }
  return response;
}

export async function requestDiagnostics(): Promise<DiagnosticsResponse> {
  try {
    const response = await sendToHost<DiagnosticsResponse | undefined>({
      target: INFERENCE_HOST_TARGET,
      type: InferenceMessageType.HOST_DIAGNOSTICS,
    });
    return response ?? { ok: false, errorCode: 'host-bad-response' };
  } catch (error) {
    return toDiagnosticsFailure(error);
  }
}

/** Service-worker side of the bridge. Accepts requests from extension pages only. */
export function registerInferenceBridge(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;

    if (isModelDetectRequest(message)) {
      void requestModelDetection(message.text, message.mode).then(sendResponse);
      return true;
    }
    if (isModelDiagnosticsRequest(message)) {
      void requestDiagnostics().then(sendResponse);
      return true;
    }
    return false;
  });
}