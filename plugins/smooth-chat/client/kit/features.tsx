// Vendored from ui-kit/ in paseo-plugins. Edit there, then run `npm run sync:ui-kit`.
// One switch per feature of a plugin, stored per client. A feature that is off is not
// registered at all: no contribution, no DOM, no listener. See docs/settings-ui.md, "Features".
import { useSyncExternalStore, type ReactElement } from "react";
import { Switch } from "./controls";
import { Card, Row, Section } from "./layout";
import { clientStore } from "./store";

export interface FeatureSpec<Id extends string = string> {
  id: Id;
  /** Whether the feature starts on for a client that never touched its switch. */
  defaultOn: boolean;
}

type Cleanup = void | (() => void | Promise<void>);

export interface Features<Id extends string> {
  readonly specs: ReadonlyArray<FeatureSpec<Id>>;
  isOn(id: Id): boolean;
  set(id: Id, on: boolean): void;
  subscribe(id: Id, listener: () => void): () => void;
  /**
   * Runs `start` while the feature is on and its cleanup when the switch turns it off. Call it
   * from the client entry for everything the feature registers; return the remover from the
   * entry cleanup.
   */
  mount(id: Id, start: () => Cleanup): () => void;
  /** The live value, for a component that changes with the switch. */
  useFeature(id: Id): boolean;
}

export function createFeatures<Id extends string>(
  pluginId: string,
  specs: ReadonlyArray<FeatureSpec<Id>>,
): Features<Id> {
  const store = clientStore(pluginId);
  const key = (id: Id) => `feature.${id}`;
  const fallback = (id: Id) => specs.find((spec) => spec.id === id)?.defaultOn ?? false;
  const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
  const features: Features<Id> = {
    specs,
    isOn: (id) => store.get(key(id), fallback(id), isBoolean),
    set: (id, on) => store.set(key(id), on),
    subscribe: (id, listener) => store.subscribe(key(id), listener),
    mount(id, start) {
      let stop: Cleanup = undefined;
      let running = false;
      const sync = () => {
        const on = features.isOn(id);
        if (on && !running) {
          running = true;
          try {
            stop = start();
          } catch (error) {
            running = false;
            console.error(`[${pluginId}] feature ${id} failed to start`, error);
          }
        } else if (!on && running) {
          running = false;
          const current = stop;
          stop = undefined;
          void Promise.resolve(typeof current === "function" ? current() : undefined).catch(
            (error: unknown) => console.error(`[${pluginId}] feature ${id} failed to stop`, error),
          );
        }
      };
      sync();
      const unsubscribe = features.subscribe(id, sync);
      return () => {
        unsubscribe();
        if (running) {
          running = false;
          if (typeof stop === "function") void stop();
        }
      };
    },
    useFeature(id) {
      return useSyncExternalStore(
        (listener) => features.subscribe(id, listener),
        () => features.isOn(id),
        () => features.isOn(id),
      );
    },
  };
  return features;
}

function FeatureRow<Id extends string>({
  features,
  id,
  title,
  hint,
}: {
  features: Features<Id>;
  id: Id;
  title: string;
  hint?: string;
}): ReactElement {
  const on = features.useFeature(id);
  return (
    <Row
      label={title}
      hint={hint}
      trailing={
        <Switch value={on} label={title} onValueChange={(next) => features.set(id, next)} />
      }
    />
  );
}

/** The "Features" section of a plugin's settings: one row and switch per feature. */
export function FeatureSwitches<Id extends string>({
  features,
  title,
  describe,
}: {
  features: Features<Id>;
  /** Section title, translated; "Features" in English. */
  title: string;
  describe(id: Id): { title: string; hint?: string };
}): ReactElement {
  return (
    <Section title={title}>
      <Card>
        {features.specs.map((spec) => (
          <FeatureRow key={spec.id} features={features} id={spec.id} {...describe(spec.id)} />
        ))}
      </Card>
    </Section>
  );
}
