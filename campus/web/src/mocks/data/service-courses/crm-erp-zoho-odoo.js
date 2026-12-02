/** CRM & ERP: Set Up Integrated Business Systems with Zoho and Odoo — Learn & Earn course for the Catalance "CRM & ERP Integrated Solutions" service (crm_erp_integrated_solutions). */
export default {
  serviceKey: "crm_erp_integrated_solutions",
  slug: "crm-erp-zoho-odoo",
  title: "CRM & ERP: Set Up Integrated Business Systems with Zoho and Odoo",
  subtitle: "Move a business from scattered spreadsheets to one system for leads, orders, invoices and stock",
  description:
    "Many Indian SMEs run sales on WhatsApp, quotes in Word, invoices in Tally and stock in Excel. In this course you learn to map their process from lead to quote, order, GST invoice and stock, then set it up in Zoho CRM and Odoo with custom fields, workflows and roles. You will migrate real-looking Excel data, connect the tools and train the client's team to use the system.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#115E59", to: "#0EA5E9", pattern: "grid" },
  mentorId: "m_2",
  durationDays: 25,
  outcome: "Map a business process and configure a working CRM and ERP setup with migrated data and trained users.",
  whoFor: "Learners comfortable with Excel and business basics who want to implement business software for SMEs.",
  skills: ["Process Mapping", "Zoho CRM", "Odoo", "Custom Fields & Workflows", "GST Invoicing", "Data Migration", "Integrations", "User Training"],
  whatYouBuild: [
    "A lead-to-cash process map for a real SME",
    "A configured Zoho CRM pipeline with custom fields and automation",
    "An Odoo setup for sales, invoicing with GST and inventory",
    "A clean data migration from Excel with a validation report",
    "A role matrix and a one-page training guide",
  ],
  requirements: [
    "Good Excel or Google Sheets skills (filters, VLOOKUP, cleaning data)",
    "A laptop and free trial accounts on Zoho CRM and Odoo",
    "Basic understanding of invoices and GST is helpful",
  ],
  modules: [
    {
      title: "Understanding the Business Process",
      lessons: [
        {
          title: "Why SMEs move from spreadsheets to one system",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- CRM manages customers and sales: leads, follow-ups, deals, quotes.
- ERP manages operations: orders, invoices, inventory, purchases, accounts.
- An integrated setup means data flows from the first enquiry to the invoice without retyping.
- Clients rarely need every module; they need the painful handoffs fixed.
- Your job is part consultant, part configurator, part trainer.

## Transcript
Hi, I'm Rahul Mehta. Besides custom software, a big share of my Catalance work is CRM and ERP setup. A typical client: a Rajkot pump manufacturer with five salespeople, enquiries on WhatsApp and IndiaMART, quotes in Word, and stock in an Excel sheet that only one person understands.

The problem isn't the tools. The problem is that every handoff, enquiry to quote, quote to order, order to dispatch, happens by someone retyping data. Galti wahi hoti hai. Orders get missed, stock goes negative, follow-ups are forgotten.

In this course we take one business, map its process, and set up Zoho CRM for sales and Odoo for orders, invoicing and stock. We migrate their Excel data and train the team. That's a complete, sellable service.`,
        },
        {
          title: "Mapping lead to quote to order to invoice to stock",
          type: "ARTICLE",
          durationMinutes: 13,
          content: `## Draw before you configure

Run a 45-minute call with the owner and one person from sales and accounts. Walk through one real order from start to finish.

## Example: Patel Pumps, Rajkot
1. **Lead:** enquiry from IndiaMART, website form or a dealer phone call
2. **Qualification:** salesperson calls, notes requirement (HP, head, quantity)
3. **Quote:** prepared in Word with price list from Excel, sent as PDF on WhatsApp
4. **Follow-up:** reminders in the salesperson's head
5. **Order:** customer confirms on WhatsApp, advance via NEFT or UPI
6. **Invoice:** accountant creates a GST invoice in Tally
7. **Dispatch:** store checks Excel stock, packs, updates Excel
8. **Payment follow-up:** balance due chased by phone

## Find the pain at each handoff
| Handoff | Problem today | Fix in system |
|---|---|---|
| Lead → follow-up | Missed calls, no reminders | CRM tasks and lead status |
| Quote → order | Prices retyped, errors | Quote generated from product master |
| Order → invoice | Accountant retypes | Invoice created from sales order |
| Invoice → stock | Excel updated late | Stock auto-reduced on delivery |

## Questions to ask
- How many users, and which departments?
- Current tools (Tally, Excel, Busy, Vyapar)? Must accounts stay in Tally?
- Customisation level: standard setup, moderate, or fully custom workflows?
- Who will own the system internally after you leave?

> **Tip:** Ask the client to forward three real enquiries and three real invoices (with prices masked if needed). Real documents reveal fields nobody mentions in meetings.

## Deliverable of this step
A simple flowchart (draw.io or even a photographed sketch) plus the handoff table. Get the owner to approve it before any configuration.`,
        },
        {
          title: "Check: process mapping",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Identify the real problem before choosing features.",
          quiz: {
            questions: [
              {
                prompt: "A distributor's accountant retypes every confirmed order into an invoice. What is the main fix?",
                options: ["Buy a faster computer", "Generate invoices directly from sales orders in the system", "Hire another accountant", "Use a bigger Excel sheet"],
                correct: 1,
                explanation: "Removing retyping at the handoff removes both delay and errors.",
              },
              {
                prompt: "What should you get approved before configuring anything?",
                options: ["The logo", "The process map and handoff table", "The colour theme", "The server size"],
                correct: 1,
                explanation: "An approved process map prevents building a system that doesn't match how the business works.",
              },
              {
                prompt: "Which belongs in a CRM rather than an ERP?",
                options: ["Stock levels", "Purchase orders to suppliers", "Lead follow-up tasks", "Goods receipt notes"],
                correct: 2,
                explanation: "CRM handles leads, follow-ups and deals; ERP handles operations like stock and purchases.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Setting Up the CRM",
      lessons: [
        {
          title: "Zoho CRM: pipeline, fields and layouts",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Start with the pipeline

Create deal stages that match how this client sells, not the defaults:
\`\`\`text
New enquiry → Requirement captured → Quote sent → Negotiation → Won / Lost
\`\`\`
Each stage needs a clear meaning so salespeople don't guess.

## Custom fields
Add only the fields the team will actually fill:
- Lead source (IndiaMART, website, dealer, walk-in, referral)
- Product interest (picklist from the product master)
- City and state (for GST place of supply later)
- Expected order value (₹)
- Lost reason (price, delivery time, competitor, no response)

Make the critical ones mandatory, and keep the rest optional.

## Layouts and views
- One page layout per team if needed (dealer sales vs direct sales)
- Saved views: "My open deals", "Quotes sent > 3 days", "Won this month"

## Capturing leads automatically
- Web forms embedded on the website create leads directly
- IndiaMART and JustDial leads can come in through integrations or email parsing
- WhatsApp enquiries can be logged through a WhatsApp Business integration

> **Tip:** Fewer fields means more data. A salesperson will fill five fields on every lead, but will skip twenty fields every time.

## Pricing awareness
Zoho CRM has a free plan for a few users and paid plans per user per month. Always show the client the yearly cost for their team size before recommending a plan.`,
        },
        {
          title: "Workflows and automation that save follow-ups",
          type: "VIDEO",
          durationMinutes: 10,
          content: `## Key points
- Workflow rules trigger actions on conditions: create a task, send an email, update a field.
- Assignment rules distribute leads by city, product or round robin.
- Automate reminders for quotes with no response after 3 days.
- Avoid over-automation; every rule should solve a named pain.
- Test each rule with a dummy lead before going live.

## Transcript
This is where clients say "wow". I create an assignment rule: leads from Gujarat go to Hitesh, Maharashtra to Sneha, everything else round robin. Then a workflow: when a deal moves to Quote sent, create a follow-up task for three days later.

One more: if a deal sits in Negotiation for ten days, alert the sales manager. Pehle ye sab yaad rakhna padta tha, ab system yaad rakhta hai.

But don't go crazy. I've seen setups with forty rules that nobody understands. Each rule must answer: which pain does this fix? Write that in a small rules sheet for the client.`,
        },
        {
          title: "Configure a CRM for a client",
          type: "ASSIGNMENT",
          durationMinutes: 75,
          content: "Set up the sales side for your practice client.",
          assignment: {
            brief: `## Your task
Configure Zoho CRM (free or trial) for Patel Pumps or a business you know.

## Steps
1. Write the process map and handoff table.
2. Set up deal stages, 5–8 custom fields and two saved views.
3. Create one assignment rule and two workflow rules.
4. Add 10 sample leads and move them through the pipeline.

## Deliverable
A Google Doc with the process map, screenshots of your configuration and a rules sheet (rule, trigger, action, pain it solves).`,
            rubric: [
              { criterion: "Process map reflects real handoffs", points: 25 },
              { criterion: "Pipeline and fields fit the business", points: 30 },
              { criterion: "Rules work and each solves a named pain", points: 30 },
              { criterion: "Clear documentation with screenshots", points: 15 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Operations in the ERP",
      lessons: [
        {
          title: "Odoo for sales orders, GST invoices and inventory",
          type: "ARTICLE",
          durationMinutes: 14,
          content: `## Install only what's needed

In Odoo, activate the apps that match the process map: **Sales**, **Invoicing**, **Inventory**, and maybe **Purchase**. Every extra app adds training load.

## Company and GST setup
- Install the Indian localisation (chart of accounts and GST taxes)
- Company GSTIN, state and address
- Taxes: GST 5%, 12%, 18%, 28%; the system splits CGST + SGST for intra-state and IGST for inter-state based on place of supply
- HSN codes on every product

## Product master
\`\`\`text
Name: Submersible Pump 1HP | HSN: 8413 | GST: 18% | Sale price: ₹14,500 | Unit: Nos | Tracked: Yes
\`\`\`
A clean product master is the foundation; quotes, orders, invoices and stock all depend on it.

## The flow
1. **Quotation** from the product master, sent as PDF by email or WhatsApp
2. Confirmed quote becomes a **Sales Order**
3. Sales order creates a **Delivery**; validating it reduces stock
4. **Invoice** created from the order with correct GST split
5. **Payment** registered against the invoice (UPI, NEFT, cash)

## Inventory basics
- Warehouses and locations (Rajkot factory, Ahmedabad godown)
- Reordering rules: minimum and maximum stock per product
- Opening stock imported from Excel (next module)

> **Tip:** Raise one complete test order, from quote to payment, with the accountant watching. If the GST invoice looks right to them, you have their trust.

## If accounts stay in Tally
Many clients insist on keeping Tally for their CA. Then use Odoo for sales and stock, and export invoices to Tally periodically, or use a connector. Agree this boundary in writing.`,
        },
        {
          title: "Check: ERP setup",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Apply ERP and GST setup rules.",
          quiz: {
            questions: [
              {
                prompt: "A Rajkot company sells to a customer in Mumbai. Which tax applies on the invoice?",
                options: ["CGST + SGST", "IGST", "No GST", "Only SGST"],
                correct: 1,
                explanation: "Gujarat to Maharashtra is an inter-state supply, so IGST applies.",
              },
              {
                prompt: "What should be in place before importing orders or creating invoices?",
                options: ["A clean product master with HSN and tax", "Dashboard colours", "Email templates", "User profile photos"],
                correct: 0,
                explanation: "Quotes, orders, invoices and stock all depend on correct product data.",
              },
              {
                prompt: "When does stock reduce in the standard Odoo flow?",
                options: ["When the quote is created", "When the delivery is validated", "When the lead is created", "Never automatically"],
                correct: 1,
                explanation: "Validating the delivery moves goods out of the warehouse and reduces stock.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Migration, Integration and Training",
      lessons: [
        {
          title: "Migrating data from Excel without breaking things",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Migration is where projects slip

Clients underestimate how messy their data is. Plan for it.

## Steps
1. **Collect:** customers, products, opening stock, open deals, outstanding invoices
2. **Clean in a copy:**
   - Trim spaces, standardise city names ("Bombay", "Mumbai", "MUMBAI")
   - Phone numbers as 10 digits, GSTINs validated for 15 characters
   - Remove duplicates (same GSTIN or phone)
3. **Map columns** to system fields using the import template
4. **Test import** 20 rows into a test database
5. **Full import** into production, after a backup
6. **Validate:** counts and totals match

## Validation report
\`\`\`text
Customers: 1,214 in Excel → 1,198 imported, 16 duplicates merged
Products: 342 → 342 imported, 11 missing HSN fixed with client
Opening stock value: ₹38,42,150 in Excel = ₹38,42,150 in Odoo
\`\`\`
Share this with the owner. Matching totals is the proof that nothing was lost.

> **Tip:** Freeze the Excel sheets on migration day. If people keep editing the old sheet while you import, you will chase differences for weeks.

## Integrations
- Website forms and IndiaMART into the CRM
- CRM won deals into ERP sales orders (native connector, Zapier/Make, or API)
- Payment gateway links on invoices (Razorpay)
- WhatsApp templates for quotes and payment reminders

Keep each integration documented: what triggers it, what it creates, who to contact if it fails.`,
        },
        {
          title: "Roles, permissions and training the team",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Create roles that match jobs: sales, sales manager, accounts, store, owner.
- Salespeople see their own leads; accounts sees invoices; store sees deliveries.
- Train each role separately, using their own real data, in short sessions.
- Leave a one-page guide per role and a short screen recording.
- Adoption is the real success metric; check usage after two weeks.

## Transcript
The best configuration fails if the team doesn't use it. So I build a role matrix first: who can see what, who can edit what. A salesperson shouldn't change prices, and the store shouldn't see margins.

Training ke liye I never do one big three-hour session. I do 30 minutes per role, using their own real enquiries and orders. The store keeper learns only deliveries. That's it.

Then, two weeks later, I check the data. Are leads being updated? Are deliveries validated? If not, I call that person and fix the friction. That follow-up is what turns a setup into a long-term client.`,
        },
        {
          title: "Check: migration and adoption",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Protect the client's data and make the system stick.",
          quiz: {
            questions: [
              {
                prompt: "The Excel sheet has 'Bombay', 'Mumbai' and 'MUMBAI' as cities. When do you fix this?",
                options: ["After import, someday", "During cleaning, before the import", "Never, it doesn't matter", "Ask customers to fix it"],
                correct: 1,
                explanation: "Clean data before import; fixing thousands of records inside the system is far harder.",
              },
              {
                prompt: "How do you prove the migration lost nothing?",
                options: ["Say so in a message", "A validation report where counts and totals match the source", "Show the import button", "Delete the Excel file"],
                correct: 1,
                explanation: "Matching counts and stock values are the evidence clients trust.",
              },
              {
                prompt: "Two weeks after go-live, salespeople still use WhatsApp notes. Best response?",
                options: ["Blame the team", "Check usage, find the friction and retrain that role", "Add 20 more fields", "Close the project"],
                correct: 1,
                explanation: "Adoption is the real success measure. Find and remove what stops people using it.",
              },
            ],
          },
        },
        {
          title: "Migrate and document",
          type: "ASSIGNMENT",
          durationMinutes: 80,
          content: "Complete the ERP side and hand over.",
          assignment: {
            brief: `## Your task
Complete the setup for your practice client in Odoo (trial) and hand it over.

## Steps
1. Configure Sales, Invoicing and Inventory with GST taxes and HSN codes.
2. Clean and import a sample Excel file of 50 customers and 30 products (create realistic messy data first).
3. Run one full test order from quote to payment.
4. Write a role matrix and a one-page training guide for one role.

## Deliverable
A Google Doc with screenshots, the before/after Excel files, a validation report and the role matrix.`,
            rubric: [
              { criterion: "ERP configured correctly with GST", points: 30 },
              { criterion: "Clean migration with a validation report", points: 30 },
              { criterion: "End-to-end test order documented", points: 20 },
              { criterion: "Role matrix and training guide", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Shakti Electricals, a Coimbatore wholesaler of switches and cables with 6 salespeople and 2 godowns, runs leads on WhatsApp, invoices in Tally and stock in Excel.

**Your task**
- Map the lead-to-cash process and list the pain at each handoff.
- Configure a CRM pipeline with custom fields and two automation rules.
- Configure sales orders, GST invoicing and inventory for two warehouses.
- Migrate the sample customer and product data with a validation report.
- Write a role matrix and a one-page training guide.

**Deliver:** a Google Doc or Slides link with the process map, configuration screenshots, migration report and training material.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "fit", label: "Fits the business process", weight: 25, critical: true, guide: "The setup follows the approved process map and fixes the named handoff pains." },
      { id: "accuracy", label: "Accurate configuration and data", weight: 30, critical: true, guide: "GST, products and migrated totals are correct; nothing is lost or duplicated." },
      { id: "automation", label: "Useful automation", weight: 15, critical: false, guide: "Rules work and each solves a stated problem." },
      { id: "access", label: "Roles and permissions", weight: 15, critical: false, guide: "Each role sees and edits only what it needs." },
      { id: "handover", label: "Training and handover", weight: 15, critical: false, guide: "Clear guides a non-technical team member can follow." },
    ],
  },
};
