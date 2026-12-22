import { initFirebase } from '../firebase/init';
import { detectWithModel, DetectWithModelError } from './detect-with-model';
import { checkOnDeviceStatus } from './hybrid-model';
import { fetchRemotePolicy } from '../firebase/remote-config-policy';
import { submitAnonymizedMetrics } from '../firebase/telemetry';
import type {
  DiagnosticsResponse,
  HostDiagnostics,
  ModelDetectResponse,
  PolicySyncResponse,
  TelemetrySubmitResponse,
} from './messages';

export async function collectDiagnostics(
  context: HostDiagnostics['context'],
): Promise<HostDiagnostics> {
  const onDevice = await checkOnDeviceStatus();
  let appCheck: HostDiagnostics['appCheck'] = 'init-failed';
  try {
    appCheck = initFirebase().appCheck;
  } catch {
    // Config problems surface through detection errors; diagnostics just report the state.
  }
  return { ...onDevice, appCheck, context };
}

export async function handleDetect(
  text: string,
  mode: Parameters<typeof detectWithModel>[1],
): Promise<ModelDetectResponse> {
  try {
    const { spans, run } = await detectWithModel(text, mode);
    return { ok: true, spans, run };
  } catch (error) {
    if (error instanceof DetectWithModelError) {
      return { ok: false, errorCode: error.code, run: error.run };
    }
    return { ok: false, errorCode: 'internal-error' };
  }
}

export async function handleHostDiagnostics(): Promise<DiagnosticsResponse> {
  try {
    const diagnostics = await collectDiagnostics('offscreen-document');
    return { ok: true, diagnostics };
  } catch {
    return { ok: false, errorCode: 'internal-error' };
  }
}

export async function handleSyncPolicy(): Promise<PolicySyncResponse> {
  try {
    const { app } = initFirebase();
    const { policy, source } = await fetchRemotePolicy(app);
    return { ok: true, policy, source };
  } catch {
    return { ok: false, errorCode: 'policy-fetch-failed' };
  }
}

export async function handleSubmitTelemetry(
  categories: Parameters<typeof submitAnonymizedMetrics>[1]['categories'],
  mode: Parameters<typeof submitAnonymizedMetrics>[1]['mode'],
): Promise<TelemetrySubmitResponse> {
  try {
    const { app } = initFirebase();
    await submitAnonymizedMetrics(app, { categories, mode });
    return { ok: true };
  } catch {
    return { ok: false, errorCode: 'telemetry-failed' };
  }
}