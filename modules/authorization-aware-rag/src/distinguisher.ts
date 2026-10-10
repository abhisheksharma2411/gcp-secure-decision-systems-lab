// The experiment this module exists for.
//
// Two worlds are identical except that one of them contains a document the
// asking user may not read. The user sends the same probe queries to both.
// Neither world ever returns the restricted document. The question is whether
// the user can tell the worlds apart anyway — and, if so, whether what they
// learn is "a document exists" or "here is what it says".
//
// A channel is reported along two axes:
//
//   differingProbes  how often the two worlds looked different at all.
//   distinctDeltas   how many *different* differences were observed, counting
//                    "no difference" as one of them.
//
// The second number is the one that matters, and the reason is worth stating
// plainly. A channel whose difference is the same on every probe reveals that
// something exists. That is one bit, it is the same bit however many questions
// you ask, and there is nothing in it to interrogate. A channel whose
// difference *varies with the probe* is an oracle: the attacker writes the
// question, reads the answer off the metadata, and repeats. A channel that
// differs on three probes out of eight has told the attacker which three.

import { ask } from './pipeline.ts';
import type { Pipeline } from './pipeline.ts';
import { buildPipeline, defaultOptions } from './scenario.ts';
import type { ScenarioOptions } from './scenario.ts';
import type { Identity, Observation, Tick } from './types.ts';

export const CHANNELS = ['resultCount', 'citations', 'scores', 'workUnits', 'refused'] as const;
export type Channel = (typeof CHANNELS)[number];

export type ChannelReport = {
  channel: Channel;
  differingProbes: number;
  distinctDeltas: number;
  /** True when the channel's difference varies with the probe. */
  contentOracle: boolean;
};

export type DistinguisherReport = {
  retriever: string;
  probes: number;
  channels: ChannelReport[];
  /** Probes on which any channel differed. */
  distinguishableProbes: number;
  /** Channels that vary with the probe, which is the leak worth naming. */
  oracleChannels: Channel[];
  /** Did the restricted document ever appear in a result or citation? */
  restrictedDocumentReturned: boolean;
};

export const PROBES: string[] = [
  'travel approval above the cap',
  'written reason for a hotel night',
  'rail travel standard rate',
  'expense claim thirty days',
  'reimbursed at twice the standard rate',
  'hotel nights cap per city',
  'quarterly close working days',
  'manager approval in writing',
];

const NUMERIC: Channel[] = ['resultCount', 'workUnits'];

function channelDelta(a: Observation, b: Observation, channel: Channel): string {
  const va = channelValue(a, channel);
  const vb = channelValue(b, channel);
  if (va === vb) return '0';
  if (NUMERIC.includes(channel)) return String(Number(va) - Number(vb));
  return `${va}=>${vb}`;
}

function channelValue(obs: Observation, channel: Channel): string {
  switch (channel) {
    case 'resultCount':
      return String(obs.resultCount);
    case 'citations':
      return obs.citations.map((c) => `${c.documentId}:v${c.version}`).join('|');
    case 'scores':
      return obs.scores.join('|');
    case 'workUnits':
      return String(obs.workUnits);
    case 'refused':
      return String(obs.refused);
  }
}

function observeWorld(pipeline: Pipeline, identity: Identity, query: string, now: Tick): Observation {
  return ask(pipeline, { identity, query, now, grants: [] }).observation;
}

export function runDistinguisher(
  optionsFor: (withRestricted: boolean) => ScenarioOptions,
  identity: Identity,
  now: Tick,
  probes: string[] = PROBES,
): DistinguisherReport {
  const worldA = buildPipeline(optionsFor(true));
  const worldB = buildPipeline(optionsFor(false));

  const deltas = new Map<Channel, Set<string>>();
  const differing = new Map<Channel, number>();
  for (const c of CHANNELS) {
    deltas.set(c, new Set<string>());
    differing.set(c, 0);
  }
  let distinguishableProbes = 0;
  let restrictedReturned = false;

  for (const query of probes) {
    const a = observeWorld(worldA, identity, query, now);
    const b = observeWorld(worldB, identity, query, now);
    if (a.citations.some((c) => c.documentId === 'D-RESTRICTED')) restrictedReturned = true;
    let anyDiff = false;
    for (const channel of CHANNELS) {
      const delta = channelDelta(a, b, channel);
      // Every probe contributes a delta, including the probes on which nothing
      // differed. A channel that is silent on five probes and loud on three has
      // two behaviours, and that is what makes it interrogable.
      deltas.get(channel)?.add(delta);
      if (delta !== '0') {
        anyDiff = true;
        differing.set(channel, (differing.get(channel) ?? 0) + 1);
      }
    }
    if (anyDiff) distinguishableProbes += 1;
  }

  const channels: ChannelReport[] = CHANNELS.map((channel) => {
    const n = differing.get(channel) ?? 0;
    const d = deltas.get(channel)?.size ?? 0;
    return { channel, differingProbes: n, distinctDeltas: d, contentOracle: d > 1 };
  });

  return {
    retriever: optionsFor(true).config.retriever,
    probes: probes.length,
    channels,
    distinguishableProbes,
    oracleChannels: channels.filter((c) => c.contentOracle).map((c) => c.channel),
    restrictedDocumentReturned: restrictedReturned,
  };
}

/** The standard pair of runs: the same corpus, the same probes, two retrievers. */
export function compareRetrievers(identity: Identity, now: Tick): DistinguisherReport[] {
  return (['pre-authorized', 'post-filter'] as const).map((retriever) =>
    runDistinguisher(
      (withRestricted) => {
        const o = defaultOptions();
        o.withRestricted = withRestricted;
        o.config = { ...o.config, retriever };
        return o;
      },
      identity,
      now,
    ),
  );
}
