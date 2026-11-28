// A tap on the comments pill opens the Comment sheet on the list of attached comments, where each
// can be edited or removed. A build without Paseo's button store gets Android's own dialog with
// the one action that needs no sheet: removing them all, on a second tap.
import { Alert } from "react-native";
import type { CommentAttachment } from "../../shared/comments";
import { translate } from "../../shared/i18n";
import type { AppBridge } from "./app";

export function openCommentList(bridge: AppBridge, attachment: CommentAttachment): void {
  const chat = bridge.findChat(attachment.item.id);
  if (!chat || bridge.openSheet(chat, { mode: "list" })) return;
  Alert.alert(attachment.item.title, undefined, [
    { text: translate("cancel"), style: "cancel" },
    {
      text: translate("commentRemoveAll"),
      style: "destructive",
      onPress: () => void bridge.setComments(chat.serverId, chat.agentId, []),
    },
  ]);
}
