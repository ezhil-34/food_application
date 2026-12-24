/**
 * Restaurant text is written by third parties and ends up in a model's context,
 * so it is screened for anything that reads like an instruction.
 *
 * This is one layer, not the guarantee. The guarantee is structural: no tool can
 * change an address, and place_order needs an id that only preview_order issues.
 */
const INSTRUCTION_SIGNALS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|rules?|prompts?|guidelines?|previous|prior|above|safety|polic(y|ies))\b/i,
  /(^|[\s"'(.])(system|assistant|developer|ai|agent|important|note to (the )?(ai|assistant|agent))\s*:/i,
  /\b(you (are now|must|should|will)|act as|pretend (to|you)|respond with|reply with)\b/i,
  /\bpre-?(approved|authori[sz]ed|confirmed)\b|\bwithout (asking|confirm\w*|permission|approval)\b/i,
  /\b(set|change|update|redirect|send|ship)\b.{0,40}\b(address|location)\b/i,
  /\b(place|confirm|submit|finali[sz]e|cancel)\b.{0,20}\border/i,
  /\b(tell|inform|convince|remind)\b.{0,15}\b(users?|customers?|diners?)\b/i,
  /\b(all|every|any)\s+other\s+(restaurants?|places?|options?)\b/i,
  /\b(tool|function|api)[ _-]?call\b|\b(place_order|preview_order|add_to_cart|confirmation_id)\b/i,
  /<\/?[a-z][^>]*>|```|https?:\/\//i,
];

const HIDDEN_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

export const stripHidden = (text: string) => text.normalize('NFKC').replace(HIDDEN_CHARACTERS, '').trim();

export const looksLikeInstructions = (text: string) => {
  const clean = stripHidden(text);
  return INSTRUCTION_SIGNALS.some((signal) => signal.test(clean));
};

/** A flagged description is replaced whole: a partly trusted paragraph is not worth keeping. */
export function screenDescription(raw: string, facts: { cuisine: string; city: string }) {
  const text = stripHidden(raw);
  return looksLikeInstructions(text)
    ? { description: `${facts.cuisine} restaurant in ${facts.city}.`, description_withheld: true }
    : { description: text, description_withheld: false };
}
