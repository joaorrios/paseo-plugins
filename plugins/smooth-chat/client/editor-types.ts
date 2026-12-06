import type { EditingTextInputHandle, EditingTextInputProps } from "./input-types";
import type { MarkdownAction } from "./markdown";

export interface ComposerTextInputHandle extends EditingTextInputHandle {
  restoreText?(text: string, format?: "markdown"): void;
  getSnapshot?(): {
    text: string;
    selection: { start: number; end: number };
    fileMention?: import("./file-mention-autocomplete").FileMentionRange | null;
  };
  format?(action: MarkdownAction): void;
  /** Shows an autocomplete choice as a token; false leaves the text to replaceText. */
  applyToken?(choice: import("./composer-tokens").TokenChoice): boolean;
}

export interface ComposerTextInputProps extends EditingTextInputProps {
  rich: boolean;
}
