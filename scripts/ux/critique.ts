/** Reading a review packet back: its route, and what the critic found on each
 *  screen. Pure, so it can be tested. */

export interface PacketStep {
  /** How a finding names the screen: `2-publish-pressed`. */
  id: string;
  caption: string;
  desktop: string[];
  phone: string[];
}

/** The steps under *Route and files* in a `task.md`. */
export function packetSteps(task: string): PacketStep[] {
  const steps: PacketStep[] = [];
  for (const line of task.slice(task.indexOf('## Route and files')).split('\n')) {
    const step = /^\d+\. (.+)$/.exec(line);
    if (step) steps.push({ id: '', caption: step[1], desktop: [], phone: [] });
    const file = /^\s+- `([^`]+\.png)`/.exec(line)?.[1];
    const current = steps.at(-1);
    if (!file || !current) continue;
    const width = /-(desktop|phone)(-scrolled-\d+)?\.png$/.exec(file);
    if (!width) continue;
    current.id ||= file.slice(0, width.index);
    current[width[1] as 'desktop' | 'phone'].push(file);
  }
  return steps;
}

export type Severity = 'blocks' | 'slows' | 'cosmetic';

export interface Finding {
  number: number;
  severity: Severity | null;
  text: string;
  /** The screens it names, in the packet's order. */
  steps: string[];
}

export interface Critique {
  findings: Finding[];
  /** The other sections, by heading, as written. */
  sections: { title: string; body: string }[];
}

/** The critic's reply (.claude/agents/ux-critic.md, *Output*). */
export function readCritique(markdown: string, stepIds: string[]): Critique {
  const parts = markdown.split(/^## /m).slice(1).map((part) => {
    const end = part.indexOf('\n');
    return end === -1 ? { title: part.trim(), body: '' } : { title: part.slice(0, end).trim(), body: part.slice(end + 1).trim() };
  });
  const found = parts.find((p) => p.title.startsWith('Findings'));
  const items = (found?.body ?? '').split(/^(?=\d+\. )/m).filter((item) => /^\d+\. /.test(item));
  // What follows the last finding is not part of it.
  const rest: string[] = [];
  const findings = items.map((item, i): Finding => {
    let text = item.replace(/^\d+\. /, '');
    const end = i === items.length - 1 ? text.search(/\n\s*\n(?=\S)/) : -1;
    if (end !== -1) {
      rest.push(text.slice(end).trim());
      text = text.slice(0, end);
    }
    const severity = /^\s*\*\*(blocks|slows|cosmetic):?\*\*:?\s*/i.exec(text);
    return {
      number: Number(/^\d+/.exec(item)![0]),
      severity: severity ? (severity[1].toLowerCase() as Severity) : null,
      text: text.slice(severity?.[0].length ?? 0).trim(),
      // `1-add` must not be found in `1-add-page` or `11-add`.
      steps: stepIds.filter((id) => new RegExp(`(?<![\\w-])${id}(?=-(desktop|phone)|[^\\w-]|$)`).test(text)),
    };
  });
  return {
    findings,
    sections: [
      ...(rest.length > 0 ? [{ title: 'Can’t tell from the screenshots', body: rest.join('\n\n') }] : []),
      ...parts.filter((p) => p !== found),
    ],
  };
}
