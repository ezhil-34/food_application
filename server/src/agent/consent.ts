import { normalise } from './lexicon.js';

const YES = new Set(
  'yes yep yeah yup ya sure ok okay k confirm confirmed proceed haan haa han bilkul theek thik agreed absolutely definitely'.split(
    ' ',
  ),
);
const NO = new Set(
  "no nope nah nahi na mat not never don't dont stop skip wait later leave cancel nevermind rehne".split(' '),
);

/** Words that may surround a yes or no without changing its meaning. */
const FILLER = new Set(
  'please pls the my this that it order go ahead place do now ji hai kar kardo karo de dijiye thanks thank you and i want to genie bhai yaar for me with both all of them add switch high value amount total yet now just'.split(
    ' ',
  ),
);

export type Consent = 'yes' | 'no' | null;

/**
 * Reads a message as consent only when nothing else is in it. "yes" and "haan, kar do"
 * count. "yes but make it two" does not, because it asks for a different order.
 */
export function readConsent(message: string): Consent {
  const romanised = normalise(message).text;
  const tokens = romanised.match(/[\p{L}\p{M}']+|\d+/gu) ?? [];
  if (tokens.length === 0 || tokens.length > 10) return null;

  const said = { yes: false, no: false };
  for (const token of tokens) {
    if (YES.has(token)) said.yes = true;
    else if (NO.has(token)) said.no = true;
    else if (!FILLER.has(token)) return null;
  }
  if (said.no) return 'no';
  if (said.yes) return 'yes';
  return /\b(go ahead|place (the |my |this )?order|place it|do it|(add|switch) (it|that)|order kar ?do)\b|^kar ?do$/.test(
    romanised,
  )
    ? 'yes'
    : null;
}
