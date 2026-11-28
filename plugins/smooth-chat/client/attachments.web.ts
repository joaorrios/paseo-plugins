import { composerForNode, ownerPropsForNode } from "./composer-context.web";
import type { ComposerContextValue, PillProps } from "./host-contracts";
import { blockFile, isCommentAttachment, type SessionComment } from "../shared/comments";
import type { AddonState } from "./state";
import type { PopupPosition } from "./popover.web";
import { icon } from "./icons.web";
import { chipSubtitle, fillChip, syncChipType } from "./chips.web";
import { translate } from "../shared/i18n";
import { CHIP } from "../shared/chips";

export function decorateAttachments(
  state: AddonState,
  identity: unknown,
  edit: (context: ComposerContextValue, record: SessionComment, position: PopupPosition) => void,
  /** Deletes the comment on the host, then takes its chip out of the composer. */
  removeComment: (context: ComposerContextValue, itemId: string) => void,
): () => void {
  const mounted = new Map<HTMLElement, { signature: string; card: HTMLElement }>();
  let frame = 0;
  const update = () => {
    frame = 0;
    syncChipType();
    for (const [source, entry] of mounted)
      if (!source.isConnected) {
        entry.card.remove();
        mounted.delete(source);
      }
    for (const source of document.querySelectorAll<HTMLElement>(
      '[data-testid="composer-plugin-resource-attachment-pill"]',
    )) {
      const props = ownerPropsForNode(source, identity) as PillProps | null;
      if (!props || !isCommentAttachment(props.attachment)) continue;
      const owner = composerForNode(source);
      state.loadAgent(owner?.serverId, owner?.agentId);
      const attachment = props.attachment;
      const pending = state.pending.get(attachment.item.id);
      const signature = JSON.stringify([
        attachment.item,
        props.disabled,
        props.index,
        pending?.status,
        pending?.error,
      ]);
      const previous = mounted.get(source);
      if (previous?.signature === signature && previous.card.isConnected) continue;
      previous?.card.remove();
      const card = document.createElement("div");
      card.className = "psc-chip";
      card.dataset.sessionCommentAttachment = attachment.item.id;
      card.dataset.pscDecoration = "";
      if (pending) card.dataset.pscPending = pending.status;
      const main = fillChip(
        document.createElement("button"),
        "comment",
        attachment.item.title,
        chipSubtitle(
          attachment.item.identifier,
          attachment.item.subtitle,
          blockFile(attachment.item.text),
        ),
      );
      main.type = "button";
      main.disabled = props.disabled;
      main.setAttribute(
        "aria-label",
        translate("editAttachment", { name: attachment.item.identifier }),
      );
      main.addEventListener("click", (event) => {
        event.stopPropagation();
        const live = ownerPropsForNode(source, identity) as PillProps | null;
        const context = composerForNode(source);
        if (!live || !context || live.disabled || !isCommentAttachment(live.attachment)) return;
        const item = live.attachment.item;
        const stored = state.hosts.get(context.serverId)?.records[item.id];
        const record = {
          ...(stored ?? {
            id: item.id,
            source: { serverId: context.serverId, agentId: context.agentId, messageId: "" },
            anchors: [],
            quote: item.subtitle,
            comment: item.title,
            ...(blockFile(item.text) ? { file: blockFile(item.text) } : {}),
          }),
          quote: item.subtitle,
          comment: item.title,
        };
        const bounds = card.getBoundingClientRect();
        edit(context, record, { left: bounds.left, top: bounds.bottom, above: bounds.top });
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "psc-chip-remove";
      remove.append(icon("x", CHIP.remove.iconSize));
      remove.disabled = props.disabled;
      remove.setAttribute(
        "aria-label",
        translate("removeAttachment", { name: attachment.item.identifier }),
      );
      if (pending?.status === "removing") {
        main.disabled = true;
        remove.disabled = true;
      }
      if (pending && pending.status !== "error") main.setAttribute("aria-busy", "true");
      const error = document.createElement("div");
      error.setAttribute("role", "alert");
      error.className = "psc-chip-error";
      error.hidden = pending?.status !== "error";
      if (pending?.status === "error") {
        // A short reason ("Host disconnected.") reads well under the chip; a raw host error with
        // paths and request types goes to the tooltip.
        const reason = pending.error ?? "";
        error.textContent = translate(
          pending.failed === "removing" ? "deleteFailed" : "commentNotSaved",
          { error: reason.length <= 80 ? reason : "" },
        ).trim();
        if (reason.length > 80) error.title = reason;
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "psc-chip-retry";
        retry.textContent = translate("retry");
        retry.addEventListener("click", (event) => {
          event.stopPropagation();
          pending.retry?.();
        });
        error.append(" ", retry);
      }
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        const live = ownerPropsForNode(source, identity) as PillProps | null;
        const context = composerForNode(source);
        if (!live || !context || live.disabled || remove.disabled) return;
        removeComment(context, attachment.item.id);
      });
      card.append(main, remove, error);
      source.dataset.pscHidden = "";
      source.insertAdjacentElement("afterend", card);
      mounted.set(source, { signature, card });
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const observer = new MutationObserver((mutations) => {
    if (
      mutations.some((mutation) => {
        const target =
          mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
        if (target?.closest("[data-psc-decoration]")) return false;
        const changed = [...mutation.addedNodes, ...mutation.removedNodes];
        return (
          !changed.length ||
          changed.some(
            (node) => !(node instanceof HTMLElement && node.hasAttribute("data-psc-decoration")),
          )
        );
      })
    )
      schedule();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-disabled", "disabled"],
  });
  const unsubscribe = state.subscribe(schedule);
  schedule();
  return () => {
    observer.disconnect();
    unsubscribe();
    cancelAnimationFrame(frame);
    for (const [source, entry] of mounted) {
      entry.card.remove();
      source.removeAttribute("data-psc-hidden");
    }
    mounted.clear();
  };
}
