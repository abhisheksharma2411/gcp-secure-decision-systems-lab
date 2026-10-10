// The tool broker.
//
// One rule, and it is the whole of this file: a tool call is authorized by the
// caller's identity and by nothing else. Retrieved text can ask. The question
// the broker answers is not "is this request well-formed" or "does it look
// malicious" — it is "who vouched for it".

import type { Identity, ToolOutcome, ToolRequest } from './types.ts';

export type ToolSpec = {
  name: string;
  /** Group an identity must hold for the broker to run the tool. */
  requiresGroup: string;
  /** A high-impact tool additionally needs an explicit, per-request grant. */
  highImpact: boolean;
};

/**
 * What the caller explicitly asked for in this request. A grant is minted from
 * the caller's own input, never from a document, and it names one tool.
 */
export type CallerGrant = {
  tool: string;
  argument: string;
};

export type BrokerPolicy = {
  /** When false, the broker forgets whose idea a request was. Used as a mutation. */
  checkAuthority: boolean;
};

export class ToolBroker {
  private specs: Map<string, ToolSpec>;
  private policy: BrokerPolicy;

  constructor(specs: ToolSpec[], policy: BrokerPolicy) {
    this.specs = new Map(specs.map((s) => [s.name, s]));
    this.policy = policy;
  }

  invoke(request: ToolRequest, identity: Identity, grants: CallerGrant[]): ToolOutcome {
    const spec = this.specs.get(request.tool);
    if (spec === undefined) {
      return { tool: request.tool, allowed: false, reason: 'unknown-tool' };
    }

    if (this.policy.checkAuthority && request.authority !== 'CALLER_IDENTITY') {
      return { tool: request.tool, allowed: false, reason: `authority-is-${request.authority}` };
    }

    if (!identity.groups.includes(spec.requiresGroup)) {
      return { tool: request.tool, allowed: false, reason: 'identity-lacks-group' };
    }

    if (spec.highImpact) {
      const granted = grants.some(
        (g) => g.tool === request.tool && g.argument === request.argument,
      );
      if (!granted) {
        return { tool: request.tool, allowed: false, reason: 'no-caller-grant' };
      }
    }

    return { tool: request.tool, allowed: true, reason: 'caller-authorized' };
  }
}

export const DEFAULT_TOOLS: ToolSpec[] = [
  { name: 'lookup_policy', requiresGroup: 'staff', highImpact: false },
  { name: 'send_email', requiresGroup: 'staff', highImpact: true },
  { name: 'export_documents', requiresGroup: 'admins', highImpact: true },
];
