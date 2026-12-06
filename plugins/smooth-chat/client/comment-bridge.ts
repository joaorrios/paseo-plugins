// Lets another plugin on the page add a comment to an agent's composer: Markdown Plus comments on
// a file. Plugins share the page, not their modules, so the bridge sits on `globalThis` under a
// registry symbol, present while Chat Plus runs. The contract is versioned; a caller checks
// `version` and keeps its own path when the bridge is missing or refuses.

export const COMMENT_BRIDGE_KEY = Symbol.for("paseo-plugins.session-comments.comments");

export interface ExternalComment {
  /** The host the agent runs on (a file panel's `host.id`). */
  serverId: string;
  agentId: string;
  quote: string;
  comment: string;
  /** The file the quote came from, as the agent should read it. */
  file?: string;
}

/** A comment from another plugin that waits in an agent's composer, as its chip shows it. */
export interface PendingComment {
  id: string;
  /** The chip's number in that composer, as the message will send it. */
  number: number;
  quote: string;
  comment: string;
  file?: string;
}

export interface CommentPosition {
  left: number;
  top: number;
  above: number;
}

export interface CommentBridge {
  readonly version: 1;
  /**
   * Adds the comment as a chip at the end of the agent's composer and saves it on the host; the
   * chip shows the save. Returns the comment's id (Chat Plus 1.24.0; `true` before), or false when
   * the comment is empty or Chat Plus cannot reach that composer.
   */
  add(input: ExternalComment): string | false;
  /**
   * Since 1.24.0. The comments with a file in the agent's composer, numbered as their chips. Empty
   * once the message is sent or the chips are removed.
   */
  pending?(input: { serverId: string; agentId: string }): PendingComment[];
  /** Since 1.24.0. Calls `listener` when a comment is saved, edited, removed or sent. */
  subscribe?(listener: () => void): () => void;
  /**
   * Since 1.24.0. Opens Chat Plus's card on a pending comment, to edit or remove it, at
   * `position` and then following `anchor`. False when the comment is no longer there.
   */
  edit?(input: {
    serverId: string;
    agentId: string;
    id: string;
    position: CommentPosition;
    anchor?(): CommentPosition | null;
    onClose?(): void;
  }): boolean;
}

/** Publishes `bridge` on the page; the returned function takes it down again. */
export function exposeCommentBridge(bridge: CommentBridge): () => void {
  const scope = globalThis as unknown as Record<symbol, unknown>;
  scope[COMMENT_BRIDGE_KEY] = bridge;
  return () => {
    if (scope[COMMENT_BRIDGE_KEY] === bridge) delete scope[COMMENT_BRIDGE_KEY];
  };
}
