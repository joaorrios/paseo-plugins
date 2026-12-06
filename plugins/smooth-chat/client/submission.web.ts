import { appendComments, isOwnPluginId, readQuote, type SessionComment } from "../shared/comments";
import { hasMarkdownFormatting } from "./markdown";
import type { AddonState } from "./state";
import { translate } from "../shared/i18n";

export interface NativeTextAttachment {
  type: string;
  text?: string;
  externalResource?: { provider: string; id: string };
}
export interface SendOptions {
  messageId?: string;
  attachments?: NativeTextAttachment[];
  [key: string]: unknown;
}
export interface NativeClient {
  lastServerInfoMessage?: { serverId: string } | null;
  sendAgentMessage(agentId: string, text: string, options?: SendOptions): Promise<void>;
}

function snapshot(record: SessionComment, attachment: NativeTextAttachment): SessionComment {
  const text = attachment.text ?? "";
  const quoteStart = text.indexOf("### Selected text\n\n");
  const noteStart = text.indexOf("\n\n### User comment\n\n");
  if (quoteStart < 0 || noteStart < quoteStart) return { ...record };
  const { quote, file } = readQuote(
    text.slice(quoteStart + "### Selected text\n\n".length, noteStart),
  );
  return {
    ...record,
    quote,
    ...(file ? { file } : {}),
    comment: text.slice(noteStart + "\n\n### User comment\n\n".length),
  };
}

export function trackSubmissions(state: AddonState, prototype: NativeClient): () => void {
  const original = prototype.sendAgentMessage;
  const tracked: NativeClient["sendAgentMessage"] = async function (
    this: NativeClient,
    agentId,
    text,
    options,
  ) {
    const serverId = this.lastServerInfoMessage?.serverId;
    const host = serverId && state.hosts.get(serverId);
    const ours =
      options?.attachments?.filter(
        (attachment) =>
          attachment.type === "text" && isOwnPluginId(attachment.externalResource?.provider),
      ) ?? [];
    // A chip the user is removing is on its way out: it does not go with the message.
    const removing = ours.filter(
      (attachment) => state.pending.get(attachment.externalResource!.id)?.status === "removing",
    );
    const own = ours.filter((attachment) => !removing.includes(attachment));
    if (removing.length)
      options = {
        ...options,
        attachments: options?.attachments?.filter((attachment) => !removing.includes(attachment)),
      };
    if (
      !serverId ||
      !state.enabled ||
      !host ||
      !host.alive ||
      (!own.length && !hasMarkdownFormatting(text))
    )
      return original.call(this, agentId, text, options);
    const records = own.map((attachment) => {
      // Queued native attachments are complete snapshots, independent of temporary draft records.
      const record = host.records[attachment.externalResource!.id] ?? {
        id: attachment.externalResource!.id,
        source: { serverId, agentId, messageId: "" },
        anchors: [],
        quote: "",
        comment: "",
      };
      const captured = snapshot(record, attachment);
      if (!captured.quote.trim() || !captured.comment.trim())
        throw new Error(translate("quoteUnavailable"));
      return captured;
    });
    const messageId = options?.messageId ?? crypto.randomUUID();
    // Comments go in the text, where the mobile app and other clients can read them.
    const submittedText = appendComments(text, records);
    const attachments = options?.attachments?.filter((attachment) => !own.includes(attachment));
    // The record lets this client draw the comments as chips in the sent bubble. It shows at
    // once and reaches the host on its own; the message never waits for it, and its text already
    // carries the comments if the record fails.
    state
      .remember(serverId, {
        agentId,
        clientMessageId: messageId,
        text: submittedText,
        comments: records,
        sentAt: new Date().toISOString(),
      })
      .catch((error: unknown) => console.warn("[smooth-chat] sent comments record", error));
    await original.call(this, agentId, submittedText, { ...options, attachments, messageId });
  };
  prototype.sendAgentMessage = tracked;
  return () => {
    if (prototype.sendAgentMessage === tracked) prototype.sendAgentMessage = original;
  };
}
