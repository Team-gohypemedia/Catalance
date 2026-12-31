import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeRequirementsText,
  parseRequirementsIntoSections,
  previewBrief,
} from "../../../modules/project-manager/lib/pm-project-brief.js";

test("normalizeRequirementsText: drops code fences and puts known headings on new lines", () => {
  assert.equal(normalizeRequirementsText(""), "");
  assert.equal(
    normalizeRequirementsText("```markdown Project Overview: A site Budget: 85000```"),
    "Project Overview: A site\nBudget: 85000"
  );
});

test("parseRequirementsIntoSections: titled sections with list items", () => {
  const sections = parseRequirementsIntoSections(
    "Client Name: Rohit\nProject Overview: An ordering website\nKey Features:\n- Menu\n- Cart"
  );
  assert.deepEqual(sections, [
    { title: "Project Overview", items: [], content: "An ordering website" },
    { title: "Key Features", items: ["Menu", "Cart"], content: "" },
  ]);
  assert.deepEqual(parseRequirementsIntoSections(""), []);
});

test("previewBrief: short text stays, long text is cut at a word", () => {
  assert.deepEqual(previewBrief("A short brief."), { text: "A short brief.", isShortened: false });
  const long = `${"word ".repeat(100)}end`;
  const result = previewBrief(long, 50);
  assert.equal(result.isShortened, true);
  assert.ok(result.text.length <= 51);
  assert.ok(result.text.endsWith("…"));
  assert.ok(!/\bwor…$/.test(result.text));
  assert.deepEqual(previewBrief("**Bold** heading\n- item"), { text: "Bold heading\nitem", isShortened: false });
  assert.deepEqual(previewBrief(null), { text: "", isShortened: false });
});
