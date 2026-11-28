import { ownerPropsForNode } from "./composer-context.web";
import type { MessageProps } from "./host-contracts";
import { sentChip, syncChipType } from "./chips.web";
import { blockNumbers, isOwnPluginId, splitComments } from "../shared/comments";
import type { AddonState } from "./state";
import { hasMarkdownFormatting } from "./markdown";
import { createMarkdownParser } from "./markdown-parser";
import { currentLocale, en, ptBR, translate, zhCN } from "../shared/i18n";

function historyData(props: MessageProps, state: AddonState) {
  const records = state.hosts.get(props.serverId ?? "")?.records ?? {};
  const own =
    props.attachments?.filter((attachment) =>
      isOwnPluginId(attachment.externalResource?.provider),
    ) ?? [];
  const submission = state.hosts.get(props.serverId ?? "")?.messages[
    state.timelineMessages.get(props.messageId ?? "") ?? props.messageId ?? ""
  ];
  // Since 1.5.0 comments travel in the text; older messages carry them as attachments.
  const sent = splitComments(props.message ?? "");
  if (!sent) state.loadAgent(props.serverId, props.agentId);
  const comments = sent
    ? sent.comments
    : submission && submission.agentId === props.agentId
      ? submission.comments
      : own.flatMap((attachment) => {
          const record = records[attachment.externalResource!.id];
          return record && record.source.agentId === props.agentId ? [record] : [];
        });
  const displayedText = sent
    ? sent.text
    : submission
      ? (splitComments(submission.text)?.text ?? submission.text)
      : props.message;
  return { own, comments, submission, sent, displayedText };
}

function hideNativeCommentFrames(
  row: HTMLElement,
  attachments: NonNullable<MessageProps["attachments"]>,
) {
  const hidden: HTMLElement[] = [];
  // Match our labels exactly; keep native images and other providers' attachments visible.
  for (const attachment of attachments) {
    const resource = attachment.externalResource!;
    // The source title was stored in the language the comment was attached in.
    const expected = [en.sourceTitle, ptBR.sourceTitle, zhCN.sourceTitle].map(
      (source) => `${resource.title ?? ""}${source} ${resource.identifier ?? ""}`,
    );
    const nativeFrame = Array.from(row.querySelectorAll<HTMLElement>("div")).findLast(
      (element) =>
        expected.includes(element.textContent?.trim() ?? "") &&
        Number.parseFloat(getComputedStyle(element).borderTopWidth) > 0,
    );
    if (nativeFrame) {
      nativeFrame.dataset.pscHidden = "";
      hidden.push(nativeFrame);
    }
  }
  return hidden;
}

export function decorateHistory(state: AddonState, messageIdentity: unknown): () => void {
  // The editor turns every newline into a line break, so the sent message keeps them too.
  const parser = createMarkdownParser({ linkify: true }).set({ breaks: true });
  const mounted = new Map<
    HTMLElement,
    {
      signature: string;
      source: HTMLElement | null;
      nodes: HTMLElement[];
      hidden: HTMLElement[];
      disposers: (() => void)[];
    }
  >();
  let frame = 0;
  const remove = (entry: {
    nodes: HTMLElement[];
    hidden: HTMLElement[];
    disposers: (() => void)[];
  }) => {
    for (const dispose of entry.disposers) dispose();
    for (const node of entry.nodes) node.remove();
    for (const node of entry.hidden) node.removeAttribute("data-psc-hidden");
  };
  const decorateRow = (row: HTMLElement) => {
    const props = ownerPropsForNode(row, messageIdentity) as MessageProps | null;
    if (!props || !props.serverId) return;
    const { own, comments, submission, sent, displayedText } = historyData(props, state);
    // The locale is part of it, so the labels follow a language change. So is whether the
    // message's record has arrived: Paseo 0.17.4 draws the row before the agent's records are
    // read, and the record of a message without comments has the same text as the row.
    const signature = JSON.stringify([
      props.message,
      displayedText,
      comments,
      own.length,
      Boolean(submission),
      Boolean(sent),
      currentLocale(),
    ]);
    const source = row.querySelector<HTMLElement>("[data-message-text]");
    const previous = mounted.get(row);
    if (
      previous?.signature === signature &&
      previous.source === source &&
      previous.nodes.every((node) => node.isConnected)
    )
      return;
    if (previous) remove(previous);
    const entry = {
      signature,
      source,
      nodes: [] as HTMLElement[],
      hidden: [] as HTMLElement[],
      disposers: [] as (() => void)[],
    };
    if (source && !displayedText.trim() && (sent || submission)) {
      source.dataset.pscHidden = "";
      entry.hidden.push(source);
    } else if (
      source &&
      (submission || sent) &&
      (hasMarkdownFormatting(displayedText) || displayedText !== props.message)
    ) {
      const markdown = document.createElement("div");
      markdown.className = "psc-message-markdown";
      markdown.dataset.pscDecoration = "";
      if (hasMarkdownFormatting(displayedText)) {
        markdown.innerHTML = parser.render(displayedText);
        // Paseo puts its UI font on everything in #root except [data-pmono], as the editor does.
        for (const code of markdown.querySelectorAll("pre, code"))
          code.setAttribute("data-pmono", "");
      } else {
        markdown.textContent = displayedText;
        markdown.style.whiteSpace = "pre-wrap";
      }
      // The bubble's font sits on Paseo's text node, not on the bubble, so the copy inherits
      // the larger default size unless it takes the source's type.
      const type = getComputedStyle(source);
      Object.assign(markdown.style, {
        fontFamily: type.fontFamily,
        fontSize: type.fontSize,
        fontWeight: type.fontWeight,
        lineHeight: type.lineHeight,
        letterSpacing: type.letterSpacing,
      });
      source.insertAdjacentElement("afterend", markdown);
      source.dataset.pscHidden = "";
      entry.nodes.push(markdown);
      entry.hidden.push(source);
    }
    if (comments.length) {
      const list = document.createElement("div");
      list.className = "psc-sent-comments";
      list.dataset.pscDecoration = "";
      const numbers = blockNumbers(comments);
      comments.forEach((record, index) => {
        const kind = "kind" in record && record.kind === "question" ? "question" : "comment";
        const label = translate(kind === "question" ? "questionNumber" : "commentNumber", {
          number: numbers[index],
        });
        const chip = sentChip(kind, label, record.quote, record.comment, record.file);
        list.append(chip.element);
        entry.disposers.push(chip.dispose);
      });
      entry.hidden.push(...hideNativeCommentFrames(row, own));
      // Above the text, like Paseo's own attachment row. Without text, Paseo still draws the
      // bubble (row > content > bubble) for the attachments.
      const text = entry.nodes.find((node) => node.classList.contains("psc-message-markdown"));
      const anchor = text ?? (source && !source.hasAttribute("data-psc-hidden") ? source : null);
      if (anchor) {
        list.dataset.pscBeforeText = "";
        anchor.insertAdjacentElement("beforebegin", list);
      } else {
        const bubble = source?.parentElement ?? row.firstElementChild?.firstElementChild ?? row;
        bubble.append(list);
      }
      entry.nodes.push(list);
    }
    mounted.set(row, entry);
  };
  const update = () => {
    frame = 0;
    syncChipType();
    for (const [row, entry] of mounted)
      if (!row.isConnected) {
        remove(entry);
        mounted.delete(row);
      }
    for (const row of document.querySelectorAll<HTMLElement>('[data-testid="user-message"]'))
      decorateRow(row);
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
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  const unsubscribe = state.subscribe(schedule);
  schedule();
  return () => {
    observer.disconnect();
    unsubscribe();
    cancelAnimationFrame(frame);
    for (const entry of mounted.values()) remove(entry);
    mounted.clear();
  };
}
