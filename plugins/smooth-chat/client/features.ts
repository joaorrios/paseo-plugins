// Smooth Chat features, one switch each in its settings (docs/settings-ui.md, "Features").
// A feature that is off registers nothing. `index.client.tsx` owns the switches and hands
// them to the web addon, so both bundles read the same values.
import { createFeatures, type Features } from "./kit/features";
import { PLUGIN_ID } from "../shared/comments";
import { migrateLegacyStorage } from "./legacy-storage";

export type FeatureId =
  | "markdown"
  | "comments"
  | "iframes"
  | "host-first"
  | "library"
  | "mentions"
  | "suggestions"
  | "context";

export type ChatFeatures = Features<FeatureId>;

export function createChatFeatures(): ChatFeatures {
  // Before the switches are read: values saved under the old ID come along.
  migrateLegacyStorage();
  return createFeatures<FeatureId>(PLUGIN_ID, [
    { id: "markdown", defaultOn: true },
    { id: "comments", defaultOn: true },
    { id: "iframes", defaultOn: true },
    { id: "host-first", defaultOn: true },
    { id: "library", defaultOn: true },
    { id: "mentions", defaultOn: true },
    // Off until asked for: it changes the host's Claude command and costs a model request a turn.
    { id: "suggestions", defaultOn: false },
    // Each use is one short request to a fast model, made only when asked.
    { id: "context", defaultOn: true },
  ]);
}
