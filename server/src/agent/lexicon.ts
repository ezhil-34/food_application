export type Language = 'en' | 'hinglish';

/** Speech recognition in Hindi returns Devanagari. Map the words people order with to their romanised form. */
const DEVANAGARI: Record<string, string> = {
  कुछ: 'kuch',
  तीखा: 'teekha',
  तीखी: 'teekhi',
  मीठा: 'meetha',
  अच्छा: 'accha',
  सस्ता: 'sasta',
  हल्का: 'halka',
  मंगवाओ: 'mangwao',
  मंगाओ: 'mangwao',
  मँगवाओ: 'mangwao',
  भेजो: 'bhejo',
  भेज: 'bhej',
  चाहिए: 'chahiye',
  खाना: 'khana',
  ऑर्डर: 'order',
  हाँ: 'haan',
  हां: 'haan',
  जी: 'ji',
  नहीं: 'nahi',
  मत: 'mat',
  एक: 'ek',
  दो: 'do',
  तीन: 'teen',
  चार: 'chaar',
  पांच: 'paanch',
  पाँच: 'paanch',
  और: 'aur',
  कर: 'kar',
  करो: 'karo',
  हटा: 'hata',
  बदल: 'badal',
  के: 'ke',
  अंदर: 'andar',
  में: 'mein',
  तक: 'tak',
  से: 'se',
  कम: 'kam',
  मिनट: 'minute',
  रुपये: 'rupaye',
  रुपए: 'rupaye',
  बिना: 'bina',
  मेरा: 'mera',
  लिए: 'liye',
  लोगों: 'logon',
  कहाँ: 'kahan',
  कहां: 'kahan',
  है: 'hai',
  कैंसल: 'cancel',
  भूख: 'bhook',
  लगी: 'lagi',
  नट्स: 'nuts',
  बिरयानी: 'biryani',
  चिकन: 'chicken',
  मटन: 'mutton',
  पनीर: 'paneer',
  डोसा: 'dosa',
  इडली: 'idli',
  अंडा: 'anda',
  मछली: 'machli',
  झींगा: 'jhinga',
  चावल: 'chawal',
  दाल: 'dal',
  चाट: 'chaat',
  नूडल्स: 'noodles',
  मूंगफली: 'moongfali',
  मूँगफली: 'moongfali',
  दूध: 'doodh',
  जैन: 'jain',
  शाकाहारी: 'veg',
  कार्ट: 'cart',
  दिखाओ: 'dikhao',
  जल्दी: 'jaldi',
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  couple: 2,
  dozen: 12,
  ek: 1,
  teen: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
};

/** Hinglish phrases rewritten as English, longest and most specific first. The parser then handles one language. */
const PHRASES: Array<[RegExp, string]> = [
  [/\bdo logon? ke liye\b/g, 'for 2 people'],
  [/\b(\d+) logon? ke liye\b/g, 'for $1 people'],
  [/\b(\d+) ?(?:min|mins|minute|minutes) (?:mein|me|ke andar|tak)\b/g, 'in $1 minutes'],
  [/\b(\d+) ?(?:rupaye|rupay|rs|rupees)? (?:ke andar|se kam|tak|mein)\b/g, 'under $1'],
  [/\b(\w+) se allergy( hai)?\b/g, 'allergic to $1'],
  [/\bpya+[jz]\b/g, 'onion'],
  [/\b(?:lehsun|lahsun)\b/g, 'garlic'],
  [/\b([a-z]+) (?:mat|nahi) (?:da+lna|khata|khati|khate|chahiye)\b/g, 'without $1'],
  [/\b(?:ki jagah|badal do|badal ke|badlo|badal)\b/g, 'swap'],
  [/\b(?:aur )?(?:thoda )?kam (?:teekha|teekhi|tikha|mirchi?|spicy)\b/g, 'less spicy'],
  [/\b(?:do|double) (?:kar ?do|kardo|karo)\b/g, 'make it 2'],
  [/\b(\d+) (?:kar ?do|kardo|karo)\b/g, 'make it $1'],
  [/\b(?:1|ek) aur\b/g, 'one more'],
  [/\b(?:mera usual|hamesha wala|mera wala|purana order)\b/g, 'my usual'],
  [/\b(?:cart dikhao|cart mein kya hai|mera cart)\b/g, 'show cart'],
  [/\b(?:cart khaali|sab hata)( kar)?( do)?\b/g, 'clear cart'],
  [/\b(?:mera )?order (?:kahan|kidhar)( tak)?( pahuncha)?( hai)?\b/g, 'track order'],
  [/\border (?:cancel|radd)( kar ?do| karo)?\b/g, 'cancel order'],
  [/\b(?:hata do|hata|nikaal do|nikal do)\b/g, 'remove'],
  [/\b(?:kya khaun|kya khaye|kya khayein|kya khau)\b/g, 'suggest'],
  [/\bmausam\b/g, 'weather'],
  [/\b(?:bhook|bhookh)( lagi)?( hai)?\b/g, 'hungry'],
  [/\bkuch (?:accha|achha|acha|bhi)\b/g, 'something nice'],
  [/\bkuch\b/g, 'something'],
  [/\b(?:mangwao|mangwa do|mangwa|mangao|bhej ?do|bhejo|dila do|chahiye|khana hai|khila do)\b/g, 'order'],
  [/\b(?:teekha|teekhi|tikha|chatpata|masaledar)\b/g, 'spicy'],
  [/\b(?:meetha|mithai|meethi)\b/g, 'dessert'],
  [/\b(?:sasta|saste|sasti)\b/g, 'cheap'],
  [/\bjaldi\b/g, 'quick'],
  [/\bhalka\b/g, 'light'],
  [/\bbina\b/g, 'without'],
  [/\b(?:jhinga|jheenga)\b/g, 'prawn'],
  [/\b(?:murgi|murgh|murg)\b/g, 'chicken'],
  [/\b(?:machli|machhi)\b/g, 'fish'],
  [/\b(?:anda|ande)\b/g, 'egg'],
  [/\bchawal\b/g, 'rice'],
  [/\b(?:moongfali|mungfali)\b/g, 'peanut'],
  [/\bdoodh\b/g, 'milk'],
];

const HINGLISH_MARKERS =
  /\b(haan|haa|ji|nahi|mat|kar ?do|karo|mera|meri|mein|hai|aur|yaar|bhai|bhaiya|ke|ki|theek|thik|rehne|abhi|aaj|kya)\b/;

/** "do" is two in "do chicken biryani", but part of the verb in "kar do" and "bhej do". */
const DO_AS_TWO =
  /(?<!\b(?:kar|bhej|mangwa|de|hata|badal|nikaal|daal|la|bata|dila|khila) )\bdo (?=[a-z]{4,})(?!karo|kardo|logon)/g;

export interface Normalised {
  text: string;
  language: Language;
}

/** Lower-cases, transliterates, turns number words into digits and rewrites Hinglish phrases. */
export function normalise(raw: string): Normalised {
  const romanised = raw
    .normalize('NFC')
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(/[\u0900-\u097F]+/g, (word) => DEVANAGARI[word] ?? word)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[:;!?\n—–]+/g, ' . ')
    .replace(/[^\p{L}\p{M}\p{N}\s₹'.,/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const withDigits = romanised.replace(/\b[a-z]+\b/g, (word) => String(NUMBER_WORDS[word] ?? word));
  const rewritten = PHRASES.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    withDigits,
  );
  const hinglish = rewritten !== withDigits || /[\u0900-\u097F]/.test(raw) || HINGLISH_MARKERS.test(romanised);
  const text = rewritten.replace(/\bone more\b/g, '1 more');
  return hinglish ? { text: text.replace(DO_AS_TWO, '2 '), language: 'hinglish' } : { text, language: 'en' };
}
