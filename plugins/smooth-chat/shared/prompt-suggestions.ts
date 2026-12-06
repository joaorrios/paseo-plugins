// Claude Code's own next-prompt suggestion, shown in the composer. See server/prompt-suggestions.ts.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const SuggestionSchema = z.object({
  /** Changes whenever the suggestion does; "" while there is none. */
  version: z.string(),
  suggestion: z.string().nullable(),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

/** Answers at once when the agent's suggestion differs from `known`, else when it changes. */
export const suggestionWaitRpc = defineRpc({
  name: "suggestions.wait",
  input: z.object({
    agentId: z.string().min(1),
    known: z.string(),
    timeoutMs: z.number().int().min(0).max(25_000),
  }),
  output: SuggestionSchema,
});

export const SuggestionStatusSchema = z.object({
  enabled: z.boolean(),
  /** Paseo starts Claude through the tap on this host. */
  installed: z.boolean(),
  error: z.string().nullable(),
});
export type SuggestionStatus = z.infer<typeof SuggestionStatusSchema>;

/** Turns suggestions on or off on this host: the tap and Paseo's Claude command. */
export const suggestionConfigureRpc = defineRpc({
  name: "suggestions.configure",
  input: z.object({ enabled: z.boolean() }),
  output: SuggestionStatusSchema,
});
