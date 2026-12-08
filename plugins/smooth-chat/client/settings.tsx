// Smooth Chat settings: one switch per feature, then the add-on's status. Runs on every
// platform, so it lives in the client entry, not in the web addon.
import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { Switch, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import * as hostUi from "@getpaseo/plugin/client/ui";
import {
  Card,
  FeatureSwitches,
  KitProvider,
  Muted,
  Notice,
  Page,
  Row,
  Section,
  TextPicker,
} from "./kit";
import type { CONTEXT_MODELS } from "../shared/context";
import type { ChatFeatures, FeatureId } from "./features";
import {
  currentLocale,
  subscribeLocale,
  translate,
  type MessageKey,
  type Vars,
} from "../shared/i18n";

export interface AddonStatus {
  key: MessageKey;
  vars?: Vars;
}

/** What the web addon last reported; native clients never run it. */
export function createStatusStore() {
  let status: AddonStatus | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => status,
    set(next: AddonStatus | null) {
      status = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type StatusStore = ReturnType<typeof createStatusStore>;

const COPY: Record<FeatureId, { title: MessageKey; hint: MessageKey }> = {
  markdown: { title: "featureMarkdownTitle", hint: "featureMarkdownHint" },
  comments: { title: "featureCommentsTitle", hint: "featureCommentsHint" },
  iframes: { title: "featureIframesTitle", hint: "featureIframesHint" },
  "host-first": { title: "featureHostFirstTitle", hint: "featureHostFirstHint" },
  library: { title: "featureLibraryTitle", hint: "featureLibraryHint" },
  mentions: { title: "featureMentionsTitle", hint: "featureMentionsHint" },
  suggestions: { title: "featureSuggestionsTitle", hint: "featureSuggestionsHint" },
  context: { title: "featureContextTitle", hint: "featureContextHint" },
  "run-terminal": { title: "featureRunTerminalTitle", hint: "featureRunTerminalHint" },
};

/** Features that run on the phone; the editor and the iframe picker need the desktop's DOM. */
const NATIVE: readonly FeatureId[] = ["comments", "library", "host-first", "mentions"];

type ContextModel = (typeof CONTEXT_MODELS)[number];

/** Reads and sets the Context model on this host; null where the host has no Smooth Chat server. */
export interface ContextModelStore {
  get(): Promise<ContextModel>;
  set(model: ContextModel): Promise<ContextModel>;
}

const MODEL_COPY: Record<ContextModel, MessageKey> = {
  "claude/claude-haiku-5-5": "contextModelHaiku",
  "claude/claude-sonnet-5-5": "contextModelSonnet",
  chat: "contextModelChat",
};

function ContextModelRow({
  store,
  text,
}: {
  store: ContextModelStore;
  text: (key: MessageKey) => string;
}): ReactElement | null {
  const [model, setModel] = useState<ContextModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    store.get().then(
      (value) => live && setModel(value),
      (reason: unknown) => live && setError(String(reason)),
    );
    return () => {
      live = false;
    };
  }, [store]);
  if (!model && !error) return null;
  return (
    <Section title={text("contextModelTitle")}>
      <Card>
        <Row
          label={text("contextModelTitle")}
          hint={text("contextModelHint")}
          error={error}
          trailing={
            model ? (
              <TextPicker
                value={model}
                label={text("contextModelTitle")}
                options={(Object.keys(MODEL_COPY) as ContextModel[]).map((value) => ({
                  value,
                  label: text(MODEL_COPY[value]),
                }))}
                onValueChange={(next) => {
                  setModel(next);
                  store.set(next).then(setModel, (reason: unknown) => setError(String(reason)));
                }}
              />
            ) : null
          }
        />
      </Card>
    </Section>
  );
}

function ContextModelSection({
  features,
  store,
  text,
}: {
  features: ChatFeatures;
  store: ContextModelStore;
  text: (key: MessageKey) => string;
}): ReactElement | null {
  const on = features.useFeature("context");
  return on ? <ContextModelRow store={store} text={text} /> : null;
}

export interface SettingsPlatform {
  web: boolean;
  /** False on an app build whose stores Smooth Chat does not know yet (comment sheet off). */
  knownApp: boolean;
}

export function createSettingsScreen(
  allFeatures: ChatFeatures,
  status: StatusStore,
  platform: SettingsPlatform = { web: true, knownApp: true },
  contextModel: ContextModelStore | null = null,
) {
  const features: ChatFeatures = platform.web
    ? allFeatures
    : { ...allFeatures, specs: allFeatures.specs.filter((spec) => NATIVE.includes(spec.id)) };
  return function SettingsScreen({ theme, layout }: PluginSurfaceProps): ReactElement {
    const locale = useSyncExternalStore(subscribeLocale, currentLocale);
    const current = useSyncExternalStore(status.subscribe, status.get);
    const text = (key: MessageKey, vars?: Vars) => translate(key, vars, locale);
    // Paseo before 0.15 has no host ScrollView or Icon, which the kit draws with.
    if (!(hostUi as { ScrollView?: unknown }).ScrollView)
      return <PlainSettings features={features} text={text} status={current} theme={theme} />;
    return (
      <KitProvider theme={theme} compact={layout.compact}>
        <Page>
          <FeatureSwitches
            features={features}
            title={translate("features", undefined, locale)}
            describe={(id) => ({
              title: translate(COPY[id].title, undefined, locale),
              hint: translate(COPY[id].hint, undefined, locale),
            })}
          />
          {platform.web && contextModel ? (
            <ContextModelSection features={features} store={contextModel} text={text} />
          ) : null}
          {platform.web ? null : (
            <Muted small>{translate("featureDesktopOnly", undefined, locale)}</Muted>
          )}
          {platform.knownApp ? null : (
            <Notice tone="warning" title={translate("featureUnknownApp", undefined, locale)} />
          )}
          {current ? (
            <Section title={translate("statusTitle", undefined, locale)}>
              <Card>
                <Row label={translate(current.key, current.vars, locale)} />
              </Card>
            </Section>
          ) : null}
        </Page>
      </KitProvider>
    );
  };
}

function PlainSwitch({
  features,
  id,
  text,
  theme,
}: {
  features: ChatFeatures;
  id: FeatureId;
  text: (key: MessageKey) => string;
  theme: PluginSurfaceProps["theme"];
}): ReactElement {
  const on = features.useFeature(id);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: theme.colors.foreground }}>{text(COPY[id].title)}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {text(COPY[id].hint)}
        </Text>
      </View>
      <Switch
        value={on}
        accessibilityLabel={text(COPY[id].title)}
        onValueChange={(next) => features.set(id, next)}
      />
    </View>
  );
}

function PlainSettings({
  features,
  text,
  status,
  theme,
}: {
  features: ChatFeatures;
  text: (key: MessageKey, vars?: Vars) => string;
  status: AddonStatus | null;
  theme: PluginSurfaceProps["theme"];
}): ReactElement {
  return (
    <View style={{ padding: 20, gap: 8 }}>
      {features.specs.map((spec) => (
        <PlainSwitch key={spec.id} features={features} id={spec.id} text={text} theme={theme} />
      ))}
      {status ? (
        <Text style={{ color: theme.colors.foregroundMuted }}>{text(status.key, status.vars)}</Text>
      ) : null}
    </View>
  );
}
