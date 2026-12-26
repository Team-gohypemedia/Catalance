import { useEffect, useState } from "react";
import { BookOpenText, BriefcaseBusiness, NotebookPen } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { clean, filledServices } from "./control-utils";
import { SectionHeading } from "./parts";
import FaqEditor from "./FaqEditor";
import NotesEditor from "./NotesEditor";
import ServiceNotesEditor from "./ServiceNotesEditor";

const Dot = ({ tone }) => <span className={`ml-1 h-1.5 w-1.5 rounded-full ${tone === "error" ? "bg-destructive" : "bg-amber-500"}`} aria-hidden="true" />;

const SECTION_FOR = { faq: "faqs", note: "notes", service: "services" };

export default function KnowledgeTab({ content, liveContent, setContent, ctx, warnings, errors, problems, focus = null, onOpenTab }) {
  const [section, setSection] = useState(() => SECTION_FOR[focus?.type] || "faqs");

  useEffect(() => {
    if (focus && SECTION_FOR[focus.type]) setSection(SECTION_FOR[focus.type]);
  }, [focus]);
  const faqProblems = problems.some((problem) => problem.target?.type === "faq") || errors.some((error) => /^(FAQ \d+|There are \d+ FAQs)/.test(error));
  const noteProblems = problems.some((problem) => problem.target?.type === "note") || errors.some((error) => /^(Note \d+|There are \d+ notes)/.test(error));
  const serviceProblems = problems.some((problem) => problem.target?.type === "service") || errors.some((error) => /^Service notes/.test(error));
  const warned = (type) => warnings.some((warning) => warning?.type === type);
  const faqCount = content.faqs.filter((faq) => clean(faq.question) || clean(faq.answer)).length;
  const noteCount = content.notes.filter((note) => clean(note.title) || clean(note.text)).length;

  return (
    <div className="space-y-4">
      <SectionHeading
        icon={BookOpenText}
        title="Knowledge"
        description="What the AI PM may tell clients and experts. It answers only from the project details and this knowledge; a question it cannot answer goes to a person."
      />
      <Card className="rounded-3xl border-border/60 shadow-xs">
        <CardContent className="p-4 sm:p-6">
          <Tabs value={section} onValueChange={setSection}>
            <TabsList className="h-auto w-full justify-start overflow-x-auto sm:w-fit">
              <TabsTrigger value="faqs" className="flex-none px-3 py-1.5">
                <BookOpenText className="h-4 w-4" aria-hidden="true" />
                FAQs
                <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{faqCount}</span>
                {faqProblems ? <Dot tone="error" /> : warned("faq") ? <Dot /> : null}
              </TabsTrigger>
              <TabsTrigger value="notes" className="flex-none px-3 py-1.5">
                <NotebookPen className="h-4 w-4" aria-hidden="true" />
                Notes
                <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{noteCount}</span>
                {noteProblems ? <Dot tone="error" /> : warned("note") ? <Dot /> : null}
              </TabsTrigger>
              <TabsTrigger value="services" className="flex-none px-3 py-1.5">
                <BriefcaseBusiness className="h-4 w-4" aria-hidden="true" />
                Service notes
                <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{filledServices(content.services).length}</span>
                {serviceProblems ? <Dot tone="error" /> : warned("service") ? <Dot /> : null}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="faqs" className="mt-4">
              <FaqEditor
                faqs={content.faqs}
                liveFaqs={liveContent.faqs}
                setContent={setContent}
                limits={ctx.limits}
                warnings={warnings}
                errors={errors}
                problems={problems}
                focus={focus?.type === "faq" ? focus : null}
                onOpenTab={onOpenTab}
              />
            </TabsContent>
            <TabsContent value="notes" className="mt-4">
              <NotesEditor
                notes={content.notes}
                liveNotes={liveContent.notes}
                setContent={setContent}
                limits={ctx.limits}
                warnings={warnings}
                errors={errors}
                problems={problems}
                focus={focus?.type === "note" ? focus : null}
              />
            </TabsContent>
            <TabsContent value="services" className="mt-4">
              <ServiceNotesEditor
                services={ctx.services}
                notes={content.services}
                liveNotes={liveContent.services}
                setContent={setContent}
                limits={ctx.limits}
                warnings={warnings}
                problems={problems}
                focus={focus?.type === "service" ? focus : null}
              />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
