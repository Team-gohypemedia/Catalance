// The client's brief (project description) as text and as titled sections, for the PM project page.
// Moved unchanged from ProjectDetailsPage.jsx, plus a short preview. Pure: node:test covers it
// (src/shared/lib/__tests__/pm-project-brief.test.mjs).

export const normalizeRequirementsText = (value) => {
  const raw = String(value || "")
    .replace(/```(?:markdown)?/gi, "")
    .replace(/'''/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!raw) return "";

  return raw
    .replace(/\s{2,}/g, " ")
    .replace(
      /\s(?=(Client Name:|Business Name:|Service Type:|Project Overview:|Primary Objectives:|Features\/Deliverables Included:|Launch Timeline:|Budget:|Website Type:|Design Style:|Website Build Type:|Frontend Framework:|Backend Technology:|Database:|Hosting:|Page Count:))/g,
      "\n"
    )
    .trim();
};

export const parseRequirementsIntoSections = (rawText = "") => {
  if (!rawText || !rawText.trim()) return [];

  const clean = rawText
    .replace(/```markdown\n?/gi, "")
    .replace(/```\n?/g, "")
    .trim();

  const sections = [];
  const lines = clean.split("\n");
  let currentSection = { title: "Overview", items: [], content: "" };

  const knownHeaderKeys = [
    "overview",
    "project overview",
    "primary objectives",
    "objectives",
    "features",
    "deliverables",
    "features/deliverables included",
    "features/deliverables",
    "tech stack",
    "technology",
    "timeline",
    "budget",
    "scope",
    "preferences",
    "requirements",
    "additional notes",
    "key features",
  ];

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    const isListItem = trimmed.startsWith("- ") || trimmed.startsWith("* ") || /^\d+\.\s+/.test(trimmed);
    const headerMatch = trimmed.match(/^(?:\*{1,2})?([^:*]+?)(?:\*{1,2})?:\s*(.*)$/);

    if (headerMatch && !isListItem) {
      const key = headerMatch[1].toLowerCase().trim();
      const value = headerMatch[2].trim();

      if (["client name", "business name", "service type"].includes(key)) {
        return;
      }

      if (knownHeaderKeys.some((hk) => key.includes(hk)) || key.length < 30) {
        if (currentSection.items.length > 0 || currentSection.content.trim()) {
          sections.push({ ...currentSection });
        }
        currentSection = {
          title: headerMatch[1].trim(),
          items: [],
          content: value,
        };
        return;
      }
    }

    if (isListItem) {
      const cleanVal = trimmed.replace(/^[-*]\s+/, "").replace(/^\d+\.\s+/, "");
      currentSection.items.push(cleanVal);
      return;
    }

    currentSection.content = currentSection.content
      ? `${currentSection.content}\n${trimmed}`
      : trimmed;
  });

  if (currentSection.items.length > 0 || currentSection.content.trim()) {
    sections.push(currentSection);
  }

  return sections;
};

/**
 * A short preview of the brief for the Overview: { text, isShortened }. Cuts at a word near `max`
 * characters; markdown stars and list dashes are dropped so it reads as plain text.
 */
export const previewBrief = (value, max = 320) => {
  const plain = String(value || "")
    .replace(/\*{1,2}/g, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (plain.length <= max) return { text: plain, isShortened: false };
  const cut = plain.slice(0, max).replace(/\s+\S*$/, "");
  return { text: `${cut || plain.slice(0, max)}…`, isShortened: true };
};
