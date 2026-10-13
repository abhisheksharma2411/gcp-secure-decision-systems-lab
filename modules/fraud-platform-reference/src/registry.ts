// The registry: the thing that makes a version string mean something.
//
// An envelope that records `policy-2026.10.1` is useless unless that string
// can still be resolved to the artifact it named. Everything the envelope
// cites is registered here, and nothing registered is ever mutated — a change
// produces a new version, and the old one stays resolvable.

import type { DecisionPolicy } from "./policy.ts";
import type { EventView } from "./features.ts";
import type { ModelSpec, RulePolicy } from "./types.ts";

export interface Registry {
  readonly eventViews: ReadonlyMap<string, EventView>;
  readonly models: ReadonlyMap<string, ModelSpec>;
  readonly rulePolicies: ReadonlyMap<string, RulePolicy>;
  readonly decisionPolicies: ReadonlyMap<string, DecisionPolicy>;
}

export class MutableRegistry {
  private readonly eventViews = new Map<string, EventView>();
  private readonly models = new Map<string, ModelSpec>();
  private readonly rulePolicies = new Map<string, RulePolicy>();
  private readonly decisionPolicies = new Map<string, DecisionPolicy>();

  registerEventView(v: EventView): void {
    this.assertNew(this.eventViews, v.version, "event view");
    this.eventViews.set(v.version, v);
  }

  registerModel(m: ModelSpec): void {
    const key = `${m.name}/${m.version}`;
    this.assertNew(this.models, key, "model");
    this.models.set(key, m);
  }

  registerRulePolicy(p: RulePolicy): void {
    this.assertNew(this.rulePolicies, p.version, "rule policy");
    this.rulePolicies.set(p.version, p);
  }

  registerDecisionPolicy(p: DecisionPolicy): void {
    this.assertNew(this.decisionPolicies, p.version, "decision policy");
    this.decisionPolicies.set(p.version, p);
  }

  /**
   * Re-registering a version with different content is the failure this class
   * exists to prevent: it would make every past envelope citing that version
   * resolve to something the decision never saw.
   */
  private assertNew<T>(m: Map<string, T>, key: string, what: string): void {
    if (m.has(key)) throw new Error(`${what} version already registered: ${key}`);
  }

  freeze(): Registry {
    return {
      eventViews: new Map(this.eventViews),
      models: new Map(this.models),
      rulePolicies: new Map(this.rulePolicies),
      decisionPolicies: new Map(this.decisionPolicies),
    };
  }
}

export function resolveAll(reg: Registry, versions: {
  eventViewVersion: string;
  modelVersion: string;
  rulePolicyVersion: string;
  decisionPolicyVersion: string;
}): {
  view: EventView; model: ModelSpec; rules: RulePolicy; policy: DecisionPolicy;
} | { missing: string[] } {
  const view = reg.eventViews.get(versions.eventViewVersion);
  const model = reg.models.get(versions.modelVersion);
  const rules = reg.rulePolicies.get(versions.rulePolicyVersion);
  const policy = reg.decisionPolicies.get(versions.decisionPolicyVersion);
  const missing: string[] = [];
  if (!view) missing.push(`eventView:${versions.eventViewVersion}`);
  if (!model) missing.push(`model:${versions.modelVersion}`);
  if (!rules) missing.push(`rules:${versions.rulePolicyVersion}`);
  if (!policy) missing.push(`policy:${versions.decisionPolicyVersion}`);
  if (missing.length > 0) return { missing };
  return {
    view: view as EventView,
    model: model as ModelSpec,
    rules: rules as RulePolicy,
    policy: policy as DecisionPolicy,
  };
}
