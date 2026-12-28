// How many rounds of changes each phase includes, as the AI project manager enforces it
// (Admin → AI PM Control → Rules → "Change rounds included in each part", default 3).
// The WhatsApp bot promises this number, so what the client is told is what the AI PM allows.
//
//   changeRoundsFrom(content) → number    (pure: the AI PM's published training content, or null)
//   liveChangeRounds({ getBrain }) → Promise<number>   (never throws; falls back to the default)

import { DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings } from "../ai-pm/brain/settings.js";

export const DEFAULT_CHANGE_ROUNDS = DEFAULT_AI_PM_SETTINGS.maxRevisionRounds;

/** The rounds in the AI PM's published training (or the default when there is none). */
export const changeRoundsFrom = (content) => {
  const rounds = resolveAiPmSettings(content?.settings).maxRevisionRounds;
  return Number.isInteger(rounds) && rounds > 0 ? rounds : DEFAULT_CHANGE_ROUNDS;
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
