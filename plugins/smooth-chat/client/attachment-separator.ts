// The agent receives the message and then each text attachment as its own block, with nothing
// between them, so an attachment reads like more of the message. Paseo builds those blocks in
// `splitComposerAttachmentsForSubmit` (composer/attachments/submit, 0.15.x), exported by
// assignment and read at every call on the web and in the Android app alike; wrapping it starts
// each text attachment with a rule. The chips in the sent bubble show titles, not this text.
import { guardedRequire } from "./native/modules";

/** What each text attachment starts with on its way to the agent. */
export const ATTACHMENT_SEPARATOR = "\n\n---\n\n";

interface AgentAttachment {
  type?: unknown;
  text?: unknown;
  [key: string]: unknown;
}

interface Split {
  images: unknown[];
  attachments: AgentAttachment[];
  [key: string]: unknown;
}

type SplitFunction = (attachments: unknown, options?: unknown) => Split;

/** The attachments with a rule before each text one; one already marked stays as it is. */
export function separateAttachments<T>(attachments: readonly T[]): T[] {
  return attachments.map((attachment) => {
    const value = attachment as AgentAttachment;
    if (
      !value ||
      value.type !== "text" ||
      typeof value.text !== "string" ||
      value.text.startsWith(ATTACHMENT_SEPARATOR)
    )
      return attachment;
    return { ...value, text: ATTACHMENT_SEPARATOR + value.text } as T;
  });
}

const scope = globalThis as typeof globalThis & {
  __smoothChatSeparator?: { module: object; users: number; stop: () => void };
};

/**
 * Wraps the module's `splitComposerAttachmentsForSubmit` while held. One wrap for every host's
 * run of the plugin, which each hold it; the last release puts the original back. A module
 * without the function is left alone.
 */
export function holdAttachmentSeparator(module: Record<string, unknown> | undefined): () => void {
  if (typeof module?.splitComposerAttachmentsForSubmit !== "function") return () => {};
  let held = scope.__smoothChatSeparator;
  if (!held || held.module !== module) {
    held?.stop();
    const original = module.splitComposerAttachmentsForSubmit as SplitFunction;
    const wrapped: SplitFunction = function (this: unknown, attachments, options) {
      const split = original.call(this, attachments, options);
      if (!Array.isArray(split?.attachments)) return split;
      return { ...split, attachments: separateAttachments(split.attachments) };
    };
    module.splitComposerAttachmentsForSubmit = wrapped;
    held = {
      module,
      users: 0,
      stop: () => {
        if (module.splitComposerAttachmentsForSubmit === wrapped)
          module.splitComposerAttachmentsForSubmit = original;
      },
    };
    scope.__smoothChatSeparator = held;
  }
  const current = held;
  current.users += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--current.users === 0 && scope.__smoothChatSeparator === current) {
      current.stop();
      scope.__smoothChatSeparator = undefined;
    }
  };
}

/** Holds the separator on the module with this ID, when the loader has it. */
export function holdAttachmentSeparatorById(id: number | undefined): () => void {
  return id === undefined ? () => {} : holdAttachmentSeparator(guardedRequire(id));
}
