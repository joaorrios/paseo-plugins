import { useLayoutEffect } from "react";
import { openCommentPopup } from "./popover.web";
import { translate } from "../shared/i18n";

export function LinkEditor({
  href,
  onSave,
  onClose,
}: {
  href: string;
  onSave(href: string): void;
  onClose(): void;
}) {
  useLayoutEffect(
    () =>
      openCommentPopup({
        title: translate("link"),
        quote: "",
        inputLabel: translate("linkAddress"),
        placeholder: "https://…",
        submitLabel: translate("apply"),
        singleLine: true,
        allowEmpty: Boolean(href),
        restoreFocus: false,
        comment: href,
        position: { left: innerWidth / 2 - 210, top: innerHeight / 3, above: 0 },
        onSave: async (value) => {
          onSave(value);
        },
        onClose,
      }),
    [href, onSave, onClose],
  );
  return null;
}
