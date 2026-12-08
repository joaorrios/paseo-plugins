// Host before project on the native new workspace screen. There is no CSS on native, so the
// hook that builds the picker row, `useNewWorkspaceForm` (exported by assignment and read at
// every call), is wrapped and the first two children of the compact row are swapped. The row
// is checked by its test IDs first; anything else passes through untouched. The draft lives in
// the composer, outside this row.
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { guardedRequire } from "./native/modules";

/**
 * Metro module that exports `useNewWorkspaceForm`, by Android build key (see host-tabs'
 * `compatibility.android.ts`). Found in the 0.15.2, 0.15.3 and 0.15.4 APK disassemblies: factory
 * #6643, module 6641. Newest last: a build missing here tries the last entry (`./native/modules`).
 */
export const ANDROID_FORM_MODULES: Record<string, number> = {
  "98:4863437": 6641,
  "98:4863180": 6641,
  "98:4863176": 6641,
  // 0.16.0: factory #6806, module 6804 (docs/qa-evidence/android/0160-apk-keys.txt).
  "98:4991190": 6804,
  // 0.16.1 and 0.16.2: still 6804 (docs/qa-evidence/android/0161-0162-apk-keys.txt).
  "98:4990694": 6804,
  "98:4994682": 6804,
  // 0.17.0-beta.1 to 0.17.3 (docs/qa-evidence/android/017x-apk-keys.txt).
  "98:5001568": 6820,
  "98:5037006": 6862,
  "98:5045721": 6870,
  "98:5046428": 6871,
  // 0.17.4 and 0.17.5 (docs/qa-evidence/paseo-0.17.4/android-0174-apk-keys.txt,
  // docs/qa-evidence/paseo-0.17.5/android-0175-apk-keys.txt).
  "98:5048616": 6871,
  "98:5046133": 6911,
  // 0.17.6 and 0.18.0 (docs/qa-evidence/paseo-0.18.0/android-apk-keys.txt).
  "98:5051782": 6916,
  "98:5098152": 6937,
  // 0.18.1 and 0.18.2 (docs/qa-evidence/paseo-0.18.2/android-apk-keys.txt).
  "98:5099951": 6937,
  "98:5142682": 6998,
  // 0.19.0 and 0.19.1 share one key (docs/qa-evidence/paseo-0.19.1/android-apk-keys.txt).
  "98:5290583": 7061,
  // 0.19.2 and 0.19.3 keep the 0.19.1 ID; 0.20.0 moves it (docs/qa-evidence/paseo-0.20.0/android-apk-keys.txt).
  "98:5293268": 7061,
  "98:5293303": 7061,
  "98:4437183": 7142,
};

const CALL_FRAME = /at runPluginClientBundle \(address at [^)]*:1:(\d+)\)/;

/** `<Hermes bytecode version>:<address>`; must run synchronously in the plugin entry. */
export function androidBuildKey(): string | null {
  const frame = CALL_FRAME.exec(new Error().stack ?? "");
  const hermes = Reflect.get(globalThis, "HermesInternal") as
    | { getRuntimeProperties?: () => Record<string, unknown> }
    | undefined;
  const bytecode = hermes?.getRuntimeProperties?.()["Bytecode Version"];
  return frame && bytecode !== undefined ? `${String(bytecode)}:${frame[1]}` : null;
}

type Props = { testID?: string; children?: unknown };

function testIdOf(node: unknown): string | undefined {
  return isValidElement(node) ? (node.props as Props).testID : undefined;
}

/** The compact row with the project trigger first and the host picker second, swapped. */
export function hostFirst(row: unknown): unknown {
  if (!isValidElement(row)) return row;
  const props = row.props as Props;
  if (props.testID !== "new-workspace-ref-picker-row" || !Array.isArray(props.children)) return row;
  const [project, host, ...rest] = props.children as ReactNode[];
  const hostTrigger = isValidElement(host) ? (host.props as Props).children : undefined;
  if (
    testIdOf(project) !== "new-workspace-project-picker-trigger" ||
    testIdOf(hostTrigger) !== "host-picker-trigger"
  )
    return row;
  return cloneElement(row as ReactElement<Props>, undefined, host, project, ...rest);
}

type FormModule = { useNewWorkspaceForm?: (...args: unknown[]) => unknown };

export function installPickerOrderNative(moduleId: number | undefined): () => void {
  if (moduleId === undefined) return () => {};
  const form = guardedRequire(moduleId) as FormModule | undefined;
  const original = form?.useNewWorkspaceForm;
  if (!form || typeof original !== "function") return () => {};
  const target = form;
  const wrapped = function (this: unknown, ...args: unknown[]) {
    return hostFirst(original.apply(this, args));
  };
  target.useNewWorkspaceForm = wrapped;
  return () => {
    if (target.useNewWorkspaceForm === wrapped) target.useNewWorkspaceForm = original;
  };
}
