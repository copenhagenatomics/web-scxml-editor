/**
 * Read-only lookup of a transition's executable content, for the view-only
 * Transition panel of the read-only viewer build.
 *
 * Edge data only carries a transition's <log> actions (convertTransitionActions),
 * so the viewer reads the transition element itself from the SCXML source. The
 * edge id encodes the transition's position among its source state's direct
 * <transition> children (`-idx{N}`, see generateDeterministicEdgeId), which is
 * how the element is found here.
 */
import { formatAfterSyntax } from './time-transition';

export interface TransitionActionLine {
  /** The action's element name: log, assign, send, cancel, raise, or any other tag. */
  kind: string;
  /** Human-readable summary of the action's attributes; may be empty. */
  text: string;
}

const STATE_TAGS = new Set(['state', 'parallel', 'final', 'scxml']);

function childElements(el: Element): Element[] {
  return Array.from(el.children);
}

function describeAction(el: Element): TransitionActionLine {
  const kind = el.localName;
  const attr = (name: string) => el.getAttribute(name) ?? '';
  switch (kind) {
    case 'log': {
      const label = attr('label');
      const expr = attr('expr');
      return { kind, text: label && expr ? `${label}: ${expr}` : label || expr };
    }
    case 'assign':
      return { kind, text: `${attr('location')} = ${attr('expr')}` };
    case 'send': {
      const event = attr('event') || attr('eventexpr');
      const delayexpr = el.getAttribute('delayexpr');
      const delay = el.getAttribute('delay');
      const after =
        delayexpr !== null
          ? formatAfterSyntax('delayexpr', delayexpr)
          : delay !== null
            ? formatAfterSyntax('delay', delay)
            : '';
      return { kind, text: after ? `${event} (${after})` : event };
    }
    case 'cancel':
      return { kind, text: attr('sendid') || attr('sendidexpr') };
    case 'raise':
      return { kind, text: attr('event') };
    default:
      // <if>, <foreach>, <script>, … — named, with whichever key attribute they carry.
      return {
        kind,
        text: attr('cond') || attr('expr') || attr('event') || attr('location') || attr('array'),
      };
  }
}

/**
 * Returns the executable content of the `transitionIndex`-th direct <transition>
 * child of the state `sourceId`, in document order. Returns null when the
 * document doesn't parse, the state isn't found, or there is no such transition.
 */
export function getTransitionActions(
  scxmlContent: string,
  sourceId: string,
  transitionIndex: number | undefined
): TransitionActionLine[] | null {
  if (!scxmlContent.trim() || transitionIndex === undefined || transitionIndex < 0) return null;

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(scxmlContent, 'application/xml');
  } catch {
    return null;
  }
  if (doc.getElementsByTagName('parsererror').length > 0) return null;

  const source = Array.from(doc.getElementsByTagName('*')).find(
    (el) => STATE_TAGS.has(el.localName) && el.getAttribute('id') === sourceId
  );
  if (!source) return null;

  const transition = childElements(source).filter((el) => el.localName === 'transition')[
    transitionIndex
  ];
  if (!transition) return null;

  return childElements(transition).map(describeAction);
}
