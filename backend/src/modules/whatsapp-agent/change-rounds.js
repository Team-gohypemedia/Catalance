// How many rounds of changes each phase includes, as the AI project manager enforces it
// (Admin → AI PM Control → Rules → "Change rounds included in each part"). Round 4: 0 = "No limit", the
// default and on for every project: the client can ask for changes until they approve, and the bot's
// default texts carry no number. The WhatsApp bot promises what the AI PM allows.
//
//   changeRoundsFrom(content) → number    (pure: 0 = no limit; the AI PM's published training content)
//   liveChangeRounds({ getBrain }) → Promise<number>   (never throws; falls back to the default, 0)
//   roundsVar(rounds, lang)  → the {rounds} value for a text: the number, or "unlimited" words with no limit

import { DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings } from "../ai-pm/brain/settings.js";

export const NO_CHANGE_LIMIT = 0;
export const DEFAULT_CHANGE_ROUNDS = Number.isInteger(DEFAULT_AI_PM_SETTINGS.changeRoundsLimit) ? DEFAULT_AI_PM_SETTINGS.changeRoundsLimit : NO_CHANGE_LIMIT;

/** The rounds in the AI PM's published training (0 = no limit; the default when there is none). */
export const changeRoundsFrom = (content) => {
  const rounds = resolveAiPmSettings(content?.settings).maxRevisionRounds;
  return Number.isInteger(rounds) && rounds >= 0 ? rounds : DEFAULT_CHANGE_ROUNDS;
};

const UNLIMITED_WORDS = { en: "unlimited", hinglish: "unlimited", hi: "असीमित" };
/** {rounds} in a text: "3", or "unlimited" (असीमित) when there is no limit, so a team text still reads. */
export const roundsVar = (rounds, lang = "en") => {
  const number = Number(rounds);
  return Number.isInteger(number) && number > 0 ? String(number) : UNLIMITED_WORDS[lang] || UNLIMITED_WORDS.en;
};

// The live AI PM training (cached 30 s by its store). Loaded lazily so tests never touch Prisma.
const liveAiPmBrain = async () => (await import("../ai-pm/brain/store.js")).getLiveAiPmBrain();

/** The live number of change rounds per phase. Pass getBrain in tests. */
export const liveChangeRounds = async ({ getBrain = liveAiPmBrain } = {}) => {
  try {
    return changeRoundsFrom(await getBrain());
  } catch {
    return DEFAULT_CHANGE_ROUNDS;
  }
};
