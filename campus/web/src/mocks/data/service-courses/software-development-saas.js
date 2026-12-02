/** Software Development: Build a Custom Business System — Learn & Earn course for the Catalance "Software Development" service (software_development). */
export default {
  serviceKey: "software_development",
  slug: "software-development-saas",
  title: "Software Development: Build a Custom Business System",
  subtitle: "Scope an MVP, design the data, build a Node and Postgres API with a React admin, and ship it in milestones",
  description:
    "Businesses hire developers for internal tools, customer-facing products and SaaS platforms. This course teaches the full freelance workflow: turning a vague request into an MVP scope, modelling the data, building a secure Express and PostgreSQL API with roles, a React admin panel, tests and a production deploy. You also learn to estimate and split work into paid milestones.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#1D4ED8", to: "#0F766E", pattern: "grid" },
  mentorId: "m_2",
  durationDays: 30,
  outcome: "Scope, build and deploy an MVP business system with an API, roles and an admin panel.",
  whoFor: "Learners who know basic JavaScript and want to build real systems for business clients.",
  skills: ["Requirements & MVP Scoping", "Data Modelling", "Node.js & Express", "PostgreSQL", "Authentication & Roles", "React Admin UI", "Testing", "Estimation & Milestones"],
  whatYouBuild: [
    "A one-page MVP scope with user roles and out-of-scope items",
    "An entity-relationship model for a real business process",
    "A REST API with login, roles and validation on Node, Express and Postgres",
    "A React admin panel for managing records",
    "A deployed MVP with a milestone plan and estimate",
  ],
  requirements: [
    "Comfortable with JavaScript basics (variables, functions, arrays, objects)",
    "Node.js 20+ and a code editor installed",
    "A free GitHub account",
  ],
  modules: [
    {
      title: "From Business Problem to MVP Scope",
      lessons: [
        {
          title: "Internal tools, customer products and SaaS: what clients actually need",
          type: "VIDEO",
          durationMinutes: 9,
          isPreview: true,
          content: `## Key points
- Internal tools (inventory, staff attendance, order tracking) replace spreadsheets for one business.
- Customer-facing products (booking portals, customer dashboards) are used by the business's customers.
- SaaS platforms serve many businesses, so they need multi-tenancy, billing and much more care.
- Most first projects should be an MVP: the smallest version that solves the main problem.
- Your value is in asking the right questions before writing code.

## Transcript
Hi, I'm Rahul Mehta. On Catalance I've built everything from a stock tracker for a Ludhiana hosiery wholesaler to a SaaS for physiotherapy clinics. And the projects that went badly all had one thing in common: we started coding before we agreed on what we were building.

Clients often say "I want software like Zoho, but custom". Arre, Zoho took years and hundreds of engineers. What they really need is usually three screens and one report that replaces a painful spreadsheet. Our job is to find those three screens.

In this course we'll build one MVP end to end: a job-card system for a two-wheeler service centre. Customers bring bikes, staff create job cards, mechanics update status, and the owner sees daily revenue. Simple, real and very sellable.`,
        },
        {
          title: "Writing an MVP scope with roles and user stories",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Start from the people, not the features

List every type of user and what they need to do. For our service centre:

| Role | Needs to |
|---|---|
| Front desk | Create a job card, search by vehicle number, mark delivered |
| Mechanic | See assigned jobs, update status, add parts used |
| Owner | See today's jobs, revenue, pending deliveries |

## User stories
Write each need as "As a ___, I want ___ so that ___":
- As a front desk executive, I want to search by vehicle number so that I find returning customers in seconds.
- As an owner, I want a daily revenue total so that I stop counting cash slips at 9pm.

## MVP vs later
Be ruthless. For version 1:
- **In:** job cards, status flow, parts list, invoice total with GST, daily report, three roles
- **Later:** SMS updates, online payments, multi-branch, inventory reorder alerts

## The one-page scope
\`\`\`text
Goal: replace the paper job-card register
Users: front desk (2), mechanics (5), owner (1)
Screens: login, job list, job detail, new job, daily report
Integrations: none in v1
Hosting: cloud, ~₹1,000/month
Out of scope: customer app, payments, multi-branch
Acceptance: owner can see accurate daily totals for 7 consecutive days
\`\`\`

> **Tip:** Add an "acceptance" line. It defines when the project is finished, which is when your final milestone gets paid.

## Questions to always ask
1. What do you use today, and what exactly hurts?
2. How many users, and will that grow?
3. Must it work offline or on mobile?
4. Who will host and pay for it after handover?
5. Any data you must import from Excel?`,
        },
        {
          title: "Estimating time and splitting into milestones",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Estimates are ranges, not promises

Break the work into tasks small enough that each is under a day, then add them up.

| Task | Days |
|---|---|
| Database design and setup | 1 |
| Auth and roles | 1.5 |
| Job card API (CRUD + status) | 2 |
| Parts and invoice totals | 1.5 |
| Admin UI screens | 4 |
| Daily report | 1 |
| Testing and fixes | 2 |
| Deploy and handover | 1 |
| **Total** | **14 days** |

Then add a buffer of 20–30% for unknowns: feedback rounds, unclear data, client delays.

## Milestones
Tie payment to things the client can see:
1. **Scope and data design approved** (10%)
2. **Working API + login on a staging link** (30%)
3. **All screens usable with sample data** (30%)
4. **Production deploy, data imported, handover** (30%)

## Managing change
New requests will come. Use a simple rule: anything not in the scope is a change request with its own estimate. Say it politely: "Happy to add SMS updates. It's about two days, so ₹X extra, or we can plan it for version 2."

> **Tip:** Share progress every two or three days with a short message and a staging link. Clients who see progress rarely panic, and rarely dispute payments.

## Common estimating mistakes
- Forgetting testing and deployment time
- Assuming the client's data is clean (it never is)
- Not counting time for calls and revisions`,
        },
        {
          title: "Check: scoping and estimates",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Decide like a freelancer who gets paid on time.",
          quiz: {
            questions: [
              {
                prompt: "A wholesaler asks for 'an ERP like SAP'. What is the best first step?",
                options: ["Quote ₹50 lakh", "Ask what they use today and what hurts most, then propose a small MVP", "Start building the full system", "Refuse the project"],
                correct: 1,
                explanation: "Understanding the real pain lets you propose a focused MVP that delivers value quickly.",
              },
              {
                prompt: "Midway, the client asks for online payments that weren't in the scope. What do you do?",
                options: ["Add it silently for free", "Treat it as a change request with its own estimate or plan it for v2", "Stop the project", "Ignore the request"],
                correct: 1,
                explanation: "Change requests keep scope, timeline and payment fair for both sides.",
              },
              {
                prompt: "Which milestone is best tied to a payment?",
                options: ["'Coding started'", "'Working API and login on a staging link'", "'50% of code written'", "'Bought a domain'"],
                correct: 1,
                explanation: "Milestones should be visible, testable results the client can check.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Data and API",
      lessons: [
        {
          title: "Modelling the data in PostgreSQL",
          type: "ARTICLE",
          durationMinutes: 13,
          content: `## Tables follow the business

Read the user stories and underline the nouns: customer, vehicle, job card, part, user. Those become tables.

\`\`\`sql
create table users (
  id serial primary key,
  name text not null,
  phone text unique not null,
  role text not null check (role in ('FRONT_DESK','MECHANIC','OWNER')),
  password_hash text not null
);
create table customers (id serial primary key, name text not null, phone text not null);
create table vehicles (id serial primary key, customer_id int references customers(id), reg_no text unique not null, model text);
create table job_cards (
  id serial primary key,
  vehicle_id int references vehicles(id),
  mechanic_id int references users(id),
  status text not null default 'OPEN' check (status in ('OPEN','IN_PROGRESS','READY','DELIVERED')),
  labour_inr int not null default 0,
  created_at timestamptz default now()
);
create table job_parts (id serial primary key, job_card_id int references job_cards(id) on delete cascade, name text, qty int, price_inr int);
\`\`\`

## Rules that save you later
- **Money as integers** in rupees (or paise). Never floats.
- **Status as controlled values** with a check constraint.
- **Timestamps** on everything; owners always ask "when did this change?"
- **Unique constraints** where the business has them (vehicle registration number).

## GST on invoices
Store the GST rate on the job card at the time of billing. If the rate changes later, old invoices must not change.

> **Tip:** Draw the tables on paper or in dbdiagram.io and show the client. "Can one vehicle have many job cards?" is a question they can answer, and it catches mistakes before code.

## Indexes
Add indexes for what users search: \`create index on vehicles (reg_no);\` and on \`job_cards (status, created_at)\` for the daily report.`,
        },
        {
          title: "Building the Express API with validation",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Organise by feature: routes/jobs.js, routes/auth.js, a db.js with a shared pool.
- Validate every request body with a schema library like zod before it touches the database.
- Use parameterised queries ($1, $2) so user input can never become SQL.
- Return consistent errors: an HTTP status plus { error: { message } }.

## Transcript
Let's build the job-card API. I create an Express app, a pg Pool using DATABASE_URL from an env file, and a router for jobs. For creating a job card, I first validate the body with zod: vehicle number must be a non-empty string, labour must be a whole number.

Then the query, always parameterised: insert into job_cards values $1, $2. Kabhi bhi user input ko string mein jod ke SQL mat banao. That's how SQL injection happens.

Finally the error handler. Every error returns the same shape, so the React admin can show a clean message instead of crashing. Commit, push, and we'll add login next.`,
        },
        {
          title: "Authentication and role-based access",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Who is calling, and are they allowed?

Authentication answers "who are you". Authorisation answers "can you do this".

## Login with hashed passwords
\`\`\`js
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

app.post("/api/auth/login", async (req, res) => {
  const { phone, password } = req.body;
  const { rows } = await pool.query("select * from users where phone = $1", [phone]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash)))
    return res.status(401).json({ error: { message: "Wrong phone or password." } });
  const token = jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: "7d" });
  res.json({ token });
});
\`\`\`

## A role middleware
\`\`\`js
const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : res.status(403).json({ error: { message: "Not allowed." } });

router.get("/reports/daily", requireAuth, requireRole("OWNER"), dailyReport);
\`\`\`

## Rules
- Never store plain passwords; never log tokens.
- Secrets live in environment variables, not in the repository.
- Check permissions on the server. Hiding a button in the UI is not security.
- A mechanic should only update jobs assigned to them: check \`job.mechanic_id === req.user.id\`.

> **Tip:** Write a tiny permissions table in your README (role vs action). Clients understand it, and it doubles as a test plan.

## Audit trail
For business systems, store who changed what: a simple \`job_events\` table with job id, user id, old status, new status and time. Owners love it during disputes with staff.`,
        },
        {
          title: "Build the API",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: "Build the job-card API with login and roles.",
          assignment: {
            brief: `## Your task
Build the REST API for the service-centre job-card MVP.

## Steps
1. Create the Postgres schema (users, customers, vehicles, job cards, parts).
2. Add login with hashed passwords and JWT.
3. Endpoints: create/list/update job cards, add parts, daily report (owner only).
4. Validate inputs and return consistent errors.
5. Write a README with setup steps and a role vs action table.

## Deliverable
A public GitHub repository link. Include a seed script with sample data.`,
            rubric: [
              { criterion: "Schema is correct with constraints and integer money", points: 25 },
              { criterion: "Auth and role checks enforced on the server", points: 30 },
              { criterion: "Validation and consistent errors; parameterised queries", points: 25 },
              { criterion: "README, seed data and permissions table", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Admin UI and Testing",
      lessons: [
        {
          title: "A React admin panel people can actually use",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Admin screens are about speed

The front desk creates 40 job cards on a busy Saturday. Every extra click costs them time. Design for the most common task first.

## Screens for our MVP
- **Job list:** search by vehicle number, filter by status, newest first
- **Job detail:** status buttons, parts table, total with GST
- **New job:** vehicle number first; if it exists, prefill the customer
- **Daily report:** jobs delivered, revenue, pending (owner only)

## Data fetching
\`\`\`jsx
const { data, isLoading, error } = useQuery({
  queryKey: ["jobs", status, q],
  queryFn: () => api.get(\`/api/jobs?status=\${status}&q=\${q}\`),
});
if (isLoading) return <Skeleton />;
if (error) return <ErrorBox message={error.message} />;
if (!data.length) return <Empty text="No jobs yet today." />;
\`\`\`
Always handle loading, error and empty states. Real users see all three.

## Forms that don't lose work
- Disable the submit button while saving
- Show field errors next to the field, using the API's messages
- Keep keyboard navigation: Tab through fields, Enter submits

## Mobile matters
Mechanics will use a phone. Make the job list a stacked card layout below 640px with big status buttons.

> **Tip:** Sit with the actual user for 20 minutes (or call them on video) while they try your staging link. You will find more problems than in a week of guessing.

## Role-aware UI
Hide owner-only menu items for other roles, but remember the server still enforces it.`,
        },
        {
          title: "Testing the parts that cost money",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- You don't need 100% coverage; test what would hurt the business if it broke.
- Priority tests: invoice totals and GST, permissions, status transitions.
- Use node:test or Vitest with supertest to call real endpoints against a test database.
- Run tests before every deploy, ideally automatically with GitHub Actions.

## Transcript
Testing sounds boring until a client calls to say the invoice total is wrong. I start with the money: a test that creates a job with labour of ₹600 and two parts, and checks the total with 18% GST is exactly right.

Next, permissions. A mechanic token calling the daily report must get 403. A test like that takes two minutes and protects you forever.

Then status flow. A job can't go from OPEN to DELIVERED without READY. Ye rules client ke business ke rules hain, so they deserve tests.`,
        },
        {
          title: "Check: API and UI decisions",
          type: "QUIZ",
          durationMinutes: 7,
          content: "Pick the safe, practical option.",
          quiz: {
            questions: [
              {
                prompt: "How should money be stored in the database?",
                options: ["As floats like 599.99", "As integers in rupees or paise", "As text", "Only in the frontend"],
                correct: 1,
                explanation: "Integers avoid rounding errors that cause wrong totals.",
              },
              {
                prompt: "A mechanic can open the owner's report by typing its URL. What's the fix?",
                options: ["Hide the menu link", "Enforce role checks in the API and return 403", "Rename the URL", "Ask mechanics not to do it"],
                correct: 1,
                explanation: "Security must be enforced on the server. UI hiding is only convenience.",
              },
              {
                prompt: "Which test gives the most value first?",
                options: ["Button colour snapshot", "Invoice total with GST and permission checks", "Footer text", "Logo size"],
                correct: 1,
                explanation: "Test what costs the client money or trust if it breaks.",
              },
              {
                prompt: "Where should the JWT secret live?",
                options: ["In the README", "Hard-coded in server.js", "In an environment variable on the server", "In the React app"],
                correct: 2,
                explanation: "Secrets stay in environment variables and never reach the repository or the browser.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Ship It",
      lessons: [
        {
          title: "Deploying the MVP and importing client data",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Production checklist

### Hosting
- **API:** Render, Railway, a small VPS, or Vercel serverless for light loads
- **Database:** managed Postgres (Neon, Supabase, Railway) with daily backups
- **Frontend:** Vercel, Netlify or Cloudflare Pages

Typical running cost for a small business MVP: ₹0–₹2,000 a month. Put this in writing before launch.

### Environment
- Separate staging and production databases
- \`DATABASE_URL\`, \`JWT_SECRET\` and CORS origins set per environment
- HTTPS everywhere

## Importing data from Excel
Clients almost always have an existing sheet. Plan the import:
1. Get a copy of the sheet and list columns vs your tables
2. Clean it: trim spaces, fix phone formats, remove duplicate vehicle numbers
3. Write a small import script and run it on staging first
4. Show the client counts: "Imported 1,842 customers and 2,310 vehicles; 12 rows skipped (listed in skipped.csv)"

> **Tip:** Never run an import on production without a backup taken a minute before. It costs nothing and saves the project.

## Handover
- Admin credentials for the owner, with a forced password change
- A short video showing daily use
- README with how to deploy and restore a backup
- Support window and maintenance offer in writing`,
        },
        {
          title: "Check: going to production",
          type: "QUIZ",
          durationMinutes: 5,
          content: "Avoid the launch-day mistakes that cost clients data.",
          quiz: {
            questions: [
              {
                prompt: "You're about to import 2,000 customer rows into production. What must happen first?",
                options: ["Nothing, just run it", "Take a backup and test the import on staging", "Delete old data", "Email all customers"],
                correct: 1,
                explanation: "A fresh backup and a staging rehearsal make a bad import recoverable.",
              },
              {
                prompt: "Why keep separate staging and production databases?",
                options: ["It's cheaper", "So testing never touches real business data", "Postgres requires it", "To confuse attackers"],
                correct: 1,
                explanation: "Staging lets you test changes and imports without risking the client's live data.",
              },
              {
                prompt: "How should you report an import to the client?",
                options: ["'Done'", "Counts imported, rows skipped and why, with a file of skipped rows", "Send the SQL logs", "Don't report it"],
                correct: 1,
                explanation: "Clear counts and a skipped-rows file show nothing was silently lost.",
              },
            ],
          },
        },
        {
          title: "Deploy your MVP",
          type: "ASSIGNMENT",
          durationMinutes: 80,
          content: "Put the MVP online with a staging link and a milestone plan.",
          assignment: {
            brief: `## Your task
Deploy the job-card MVP and prepare it for a client review.

## Steps
1. Build the four admin screens against your API.
2. Deploy API, database and frontend. Share a staging link with demo logins for each role.
3. Write tests for GST totals, one permission rule and one status rule.
4. Write a milestone plan with estimates for the remaining work.

## Deliverable
A Google Doc with: live link, demo logins, repo link, test output screenshot and the milestone plan.`,
            rubric: [
              { criterion: "Deployed app works for all three roles", points: 35 },
              { criterion: "Tests cover money, permissions and status rules", points: 25 },
              { criterion: "Usable admin UI with loading, empty and error states", points: 20 },
              { criterion: "Realistic milestone plan with buffer", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Annapurna Tiffin Services, a Pune tiffin business with 300 daily subscribers, tracks subscriptions, pauses and payments in Excel and loses money on missed renewals.

**Your task**
- Write a one-page MVP scope with roles (owner, kitchen staff, delivery), user stories and an out-of-scope list.
- Design the Postgres schema and build an Express API with login, roles and validation.
- Build a React admin with subscriber list, pause/resume, daily meal count and a renewals-due report.
- Test renewal dates, payment totals and one permission rule.
- Deploy it and write a milestone plan with an estimate.

**Deliver:** a live link with demo logins, a public repository with a README, and a short note on your decisions.`,
    allowedFormats: ["link", "text"],
    criteria: [
      { id: "requirements", label: "MVP requirements met", weight: 30, critical: true, guide: "Every screen and rule in the brief works; nothing core is missing." },
      { id: "security", label: "Security and data", weight: 25, critical: true, guide: "Server-side role checks, hashed passwords, parameterised queries, integer money, no secrets in the repo." },
      { id: "quality", label: "Code quality and tests", weight: 20, critical: false, guide: "Readable structure, consistent errors, meaningful tests on money and permissions." },
      { id: "scope", label: "Scope and estimate", weight: 15, critical: false, guide: "Clear scope with out-of-scope list; milestones tied to visible results." },
      { id: "deploy", label: "Live and documented", weight: 10, critical: false, guide: "Deployed with demo logins; README explains setup and decisions." },
    ],
  },
};
