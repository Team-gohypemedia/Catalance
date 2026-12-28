// Part B (AI brain): which language the lead writes in, and whether a WhatsApp profile name looks
// like a real person's name. Pure functions, no I/O.
//
//   detectLanguage("kitna lagega") → "hinglish"      detectLanguage("वेबसाइट चाहिए") → "hi"
//   detectLanguage("Need a website", "hinglish") → "en" (switches back)   detectLanguage("2", "hi") → "hi"
//   looksLikeRealName("Priya Sharma") → true          looksLikeRealName("Gouravmoksh") → false

export const LANGUAGES = Object.freeze(["en", "hi", "hinglish"]);
export const normalizeLanguage = (value) => (LANGUAGES.includes(value) ? value : "en");

const DEVANAGARI_RE = /[\u0900-\u097F]/g;

// Roman Hindi words that (almost) never appear in English messages. Ambiguous ones ("main", "to", "do",
// "me", "par", "ya", "the", "are") are left out on purpose.
const HINGLISH_WORDS = new Set(
  (
    "hai hain hoon hu hun tha thi ho hoga hogi honge raha rahi rahe kya kyu kyun kyon kaise kaisa kaisi kab kahan kaha kaun " +
    "kitna kitne kitni lagega lagegi lagenge lagta lagti chahiye chahie chaiye chahiya chahta chahti chahte mujhe muje mujhko " +
    "humko hume humein hamara hamari hamare mera meri mere tera teri aap aapka aapki aapke apka apki apke apna apni apne tum tumhara " +
    "karo karna karne karke karwana karwani karwa karunga karenge kariye kijiye dijiye dena dedo bana banana banao banwana banwani " +
    "banega banegi banwao bhai bhaiya yaar haan haa haanji hanji hn nahi nahin nhi nai bas abhi baad mein se ko ka ki ke liye " +
    "wala wali wale accha acha achha achchha theek thik sahi kuch koi sab sabse aur bhi toh matlab pata samajh batao bataiye " +
    "bataye bata dekho dekhiye chalega chalo zyada jyada kam paisa paise rupaye sasta saste mehenga dukaan dukan kaam insaan insan " +
    "baat sakte sakta sakti milega milegi chahenge shukriya dhanyavaad dhanyawad ji namaste namaskar kal aaj parso din hafte " +
    "mahine wapas jaldi agar lekin phir fir kyunki isliye waise vaise tak andar na hum ye yeh woh wo iska uska unka kitne kidhar " +
    "idhar udhar jab sochta sochti soch baje kharcha kharch aayega aayegi ayega ayegi"
  ).split(" ")
);

// English function words: two of them (and no Hindi markers) means the lead switched to English.
const ENGLISH_WORDS = new Set(
  (
    "i my me we our you your the a an is are am was were need want for how what much can could do does please have has it this that " +
    "of to with and but will would should about just get looking thanks thank there be some any also so if at by from when where who " +
    "why which not sure think busy later tell know like help make build"
  ).split(" ")
);

const latinTokens = (text) => String(text ?? "").toLowerCase().replace(/[’']/g, "").match(/[a-z]+/g) || [];

/**
 * Roman Hindi marker words, leaving out a capitalised word inside a sentence that has lowercase words:
 * that is a name ("My cafe is called Ye Cafe"), not Hindi.
 */
const markerCount = (raw) => {
  const words = String(raw ?? "").replace(/[’']/g, "").match(/[A-Za-z]+/g) || [];
  const hasLower = words.some((w) => w === w.toLowerCase());
  return words.filter((word, index) => {
    if (!HINGLISH_WORDS.has(word.toLowerCase())) return false;
    const capitalised = /^[A-Z][a-z]/.test(word);
    return !(capitalised && index > 0 && hasLower);
  }).length;
};

/** Share of Devanagari letters among all letters (0..1). */
export const devanagariShare = (text) => {
  const source = String(text ?? "");
  const deva = (source.match(/[\u0900-\u0963\u0966-\u097F]/g) || []).length;
  const latin = (source.match(/[A-Za-z]/g) || []).length;
  return deva + latin ? deva / (deva + latin) : 0;
};

/** Number of Roman Hindi marker words in the text. */
export const hinglishScore = (text) => latinTokens(text).filter((t) => HINGLISH_WORDS.has(t)).length;

/**
 * "en" | "hi" | "hinglish" for one message. Devanagari → "hi"; Roman Hindi words → "hinglish"; English
 * sentences → "en"; a number, emoji, button title or other neutral short text keeps `previous`.
 * Switching needs a clear signal: 2+ Roman Hindi words, a longer Roman Hindi sentence or real
 * Devanagari text. A short message with one such word ("ok ji", "Namaste", "haan", a brand like
 * "Ye Cafe") keeps the chat's language, so an English chat stays English.
 */
export const detectLanguage = (text, previous = "en") => {
  const prev = normalizeLanguage(previous);
  const raw = String(text ?? "").trim();
  if (!raw) return prev;
  const deva = (raw.match(DEVANAGARI_RE) || []).length;
  const tokens = latinTokens(raw);
  const english = tokens.filter((t) => ENGLISH_WORDS.has(t)).length;
  if (deva >= 2) {
    // An English sentence that only quotes a Hindi name stays English.
    return prev === "en" && english >= 3 && devanagariShare(raw) < 0.4 ? "en" : "hi";
  }
  if (!tokens.length) return prev;
  const markers = markerCount(raw);
  if (markers >= 2) return markers >= english ? "hinglish" : english >= markers * 2 + 2 ? "en" : "hinglish";
  if (markers === 1) {
    // A short message with one Hindi word ("ok ji", "Namaste", "haan") keeps the chat's language.
    if (tokens.length <= 4) return prev;
    // A longer sentence: Hinglish unless it is mostly English words ("Cafe website, kitna kharcha aayega?").
    if (english >= 3) return "en";
    return english <= 1 ? "hinglish" : prev === "en" ? "en" : "hinglish";
  }
  // No Hindi words: an English sentence switches back to English; a lone word ("ok", "Delhi") keeps the language.
  return english >= 1 && tokens.length >= 2 ? "en" : prev;
};

// ---------------------------------------------------------------- names

const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "dr", "shri", "shree", "sri", "smt", "er", "adv", "ca", "prof", "capt", "col"]);
const NOT_NAME_WORDS = new Set(
  (
    "user unknown whatsapp business official admin me mom mummy papa dad home office test hello hi hey ok okay yes no sir madam mam " +
    "maam bro bhai boss king queen prince princess devil angel love lover baby cute sweet smart cool rockstar star the shop store cafe " +
    "restaurant clinic salon gym studio enterprises enterprise solutions solution services service tech technologies technology " +
    "digital media marketing group traders trading india indian pvt ltd llp inc co company agency infotech consultancy consultants " +
    "creations designs design mart bazaar bazar foods food fashion boutique academy classes institute realty properties property " +
    "builders hotel kitchen bakery dhaba care hospital pharmacy medical dental fitness beauty spa events travels tours logistics " +
    "exports imports industries works world hub point zone club team family online web app apps official real estate jewellers " +
    "jewellery garments collection collections store stores brand brands account support help customer customers sales"
  ).split(" ")
);

/**
 * True when a WhatsApp profile name looks like a real person's name ("Priya Sharma", "Rohit", "डॉ. प्रिया");
 * false for brand-like or decorated names ("Gouravmoksh", "~ ✨", "Mr. Dev 007", "Brew Point Cafe").
 */
export const looksLikeRealName = (name) => {
  const source = String(name ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!source || source.length > 40) return false;
  if (/[\d०-९]/.test(source)) return false;
  if (/[^\p{L}\p{M}\s.'’-]/u.test(source)) return false;
  let tokens = source
    .split(" ")
    .map((t) => t.replace(/^[.'’-]+|[.'’-]+$/g, ""))
    .filter(Boolean);
  while (tokens.length > 1 && HONORIFICS.has(tokens[0].toLowerCase().replace(/\.$/, ""))) tokens = tokens.slice(1);
  tokens = tokens.filter((t) => !/^(?:डॉ|श्री|श्रीमती)$/u.test(t));
  if (!tokens.length || tokens.length > 4) return false;

  let longTokens = 0;
  for (const token of tokens) {
    if (/[\u0900-\u097F]/.test(token)) {
      if (token.length > 16) return false;
      longTokens += 1;
      continue;
    }
    if (!/^[A-Za-z.'’-]+$/.test(token)) return false;
    const letters = token.replace(/[.'’-]/g, "");
    const lower = letters.toLowerCase();
    if (NOT_NAME_WORDS.has(lower)) return false;
    if (letters.length === 1) continue; // an initial ("R. Sharma")
    if (letters.length > 12) return false;
    if (!/[aeiouy]/.test(lower)) return false;
    if (/(.)\1\1/.test(lower)) return false;
    if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(lower)) return false;
    if (/[a-z][A-Z]/.test(letters)) return false; // camelCase brand ("GouravMoksh", "TechSoft")
    longTokens += 1;
  }
  if (!longTokens) return false;
  if (tokens.length === 1) {
    const only = tokens[0];
    if (/[\u0900-\u097F]/.test(only)) return only.length >= 2;
    const letters = only.replace(/[.'’-]/g, "");
    // A single word longer than ~9 letters is usually two words glued together or a brand ("Gouravmoksh").
    if (letters.length < 2 || letters.length > 9) return false;
    if (letters.length > 3 && letters === letters.toUpperCase() && /[A-Z]{5,}/.test(letters) && letters.length > 7) return false;
  }
  return true;
};
