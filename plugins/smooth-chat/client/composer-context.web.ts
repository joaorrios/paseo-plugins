import { findCurrentFiberUsingSlowPath } from "./reflection.mjs";
import type { ComposerContextValue } from "./host-contracts";

interface Fiber {
  return: Fiber | null;
  type: unknown;
  elementType: unknown;
  memoizedProps: unknown;
}
let composerIdentity: unknown;
export function configureComposerIdentity(identity: unknown): void {
  composerIdentity = identity;
}
function isComposer(value: unknown): value is ComposerContextValue {
  if (!value || typeof value !== "object") return false;
  const props = value as Partial<ComposerContextValue>;
  return (
    typeof props.serverId === "string" &&
    typeof props.agentId === "string" &&
    typeof props.textSource?.getSnapshot === "function" &&
    typeof props.onChangeAttachments === "function" &&
    Array.isArray(props.attachments)
  );
}

// Hash-gated read only. Walk the owner ancestry of our own connected DOM node,
// then let React resolve the committed alternate before reading its props.
export function composerForNode(node: HTMLElement | null): ComposerContextValue | null {
  const value = ownerPropsForNode(node, composerIdentity);
  return isComposer(value) ? value : null;
}

export function ownerPropsForNode(node: HTMLElement | null, identity: unknown): unknown {
  if (!node?.isConnected || !identity) return null;
  const key = Object.keys(node).find((name) => name.startsWith("__reactFiber$"));
  if (!key) return null;
  let owner: Fiber | null = (node as unknown as Record<string, Fiber>)[key];
  while (owner) {
    if (owner.type === identity || owner.elementType === identity) {
      try {
        const current = findCurrentFiberUsingSlowPath(owner);
        return current?.memoizedProps ?? null;
      } catch {
        return null;
      }
    }
    owner = owner.return;
  }
  return null;
}
