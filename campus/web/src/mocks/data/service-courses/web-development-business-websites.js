/** Web Development: Build Business Websites That Get Enquiries — Learn & Earn course for the Catalance "Web Development" service (website_uiux). */
export default {
  serviceKey: "website_uiux",
  slug: "web-development-business-websites",
  title: "Web Development: Build Business Websites That Get Enquiries",
  subtitle: "Choose the right platform, build a fast responsive site and hand it over like a professional",
  description:
    "Learn how freelancers actually deliver websites for Indian small businesses. You will decide between WordPress, Shopify, Webflow and a coded site for each client, build responsive pages with HTML, CSS and JavaScript, wire up enquiry forms and a WhatsApp button, and make the site fast and findable. You finish by deploying on a real domain and handing it over with a clean checklist.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#2563EB", to: "#14B8A6", pattern: "grid" },
  mentorId: "m_2",
  durationDays: 30,
  outcome: "Build, deploy and hand over a responsive business website that turns visitors into enquiries.",
  whoFor: "Beginners who want to build websites for local businesses. No coding experience needed.",
  skills: ["HTML", "CSS", "JavaScript", "Responsive Design", "WordPress", "Website Speed", "Basic SEO", "Deployment"],
  whatYouBuild: [
    "A platform recommendation note for a real client brief",
    "A responsive five-section landing page for a local business",
    "An enquiry form and WhatsApp click-to-chat button that actually reach the owner",
    "A live site on a custom domain with HTTPS",
    "A handover document the client can use without calling you",
  ],
  requirements: [
    "A laptop (Windows, Mac or Linux) with a modern browser",
    "VS Code installed (free)",
    "No prior coding experience; comfort with typing and files is enough",
  ],
  modules: [
    {
      title: "How Business Websites Are Sold and Built",
      lessons: [
        {
          title: "What a client really buys when they buy a website",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- A small business does not want "a website"; it wants enquiries, bookings and trust.
- Every site you build should answer three questions in five seconds: what is this, is it for me, how do I contact them.
- There are two ways to deliver: platform-based (WordPress, Shopify, Webflow, Wix) and coded (HTML/CSS/JS or React).
- The right choice depends on budget, who will update the site and what features are needed, not on what you like.
- In this course you build one complete business site and learn to explain your choices to a client.

## Transcript
Hi, I'm Rahul Mehta. I've built more than 120 websites for clients on Catalance, from a dental clinic in Indore to a Shopify store for a Jaipur block-print label. The first lesson I learned the hard way: clients don't care about your tech stack. They care whether the phone rings.

So in this course, every decision we make connects back to one goal: enquiries. A clean hero section, a visible WhatsApp button, a form that actually lands in the owner's inbox, a page that loads in under three seconds on a Jio 4G connection. Yahi cheezein matter karti hain.

We'll start by learning how to read a client brief and pick between a platform and a coded site. Then we build, step by step, and finish with deployment and handover. Pick one local business you know, maybe a coaching centre or a cafe near your college. That will be your practice client.`,
        },
        {
          title: "Platform or code? Choosing the right build for each client",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Two ways to deliver a website

Catalance clients ask for either a **platform-based website** or a **coded website**. Neither is better in general. Each is better for a specific kind of client.

### Platform-based sites
| Platform | Best for | Typical client |
|---|---|---|
| WordPress + Elementor | Content sites, blogs, service businesses | A CA firm in Lucknow that posts GST updates |
| Shopify | Online stores with payments and shipping | A Surat saree seller with 200 products |
| WooCommerce | Stores that also need lots of content | An organic food brand with recipes |
| Webflow / Framer | Design-heavy marketing sites | A Bengaluru startup landing page |
| Wix | Very small budgets, owner edits everything | A home baker in Kochi |

Platforms give the owner a dashboard to change prices, photos and text without you. The trade-off is monthly fees (Shopify plans start around ₹1,500–₹2,000 a month) and less control over speed and custom features.

### Coded sites
A coded site (HTML, CSS, JavaScript, or React for bigger apps) is right when:
- The site has few pages that rarely change, and speed matters
- The client needs custom features a plugin can't do cleanly
- There should be no monthly platform fee

The trade-off: every change needs a developer, so plan a small monthly maintenance fee.

## Five questions that decide it
1. **Who updates the site, and how often?** Owner weekly means a platform.
2. **Is it selling products online?** Yes means Shopify or WooCommerce.
3. **What features are needed?** Login, dashboards, bookings, OTP and multi-vendor panels push you toward custom code.
4. **What is the budget, including yearly costs?** Domain (₹800–₹1,200/year), hosting, platform fees, plugins.
5. **How soon?** A template-based WordPress site can go live in a week.

> **Tip:** Write your recommendation in two lines the owner can understand: "WordPress, because you'll add new course batches every month yourself. Total yearly running cost about ₹6,000." Clients trust clear reasoning more than jargon.

## Writing the recommendation
Always send a short note with: the platform, why, what the client will be able to do themselves, yearly running cost, and what is out of scope. This one page prevents most arguments later.`,
        },
        {
          title: "Reading a client brief: pages, features and scope",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## The brief is where projects go right or wrong

Most website disputes on freelance platforms come from unclear scope, not bad code. Before you quote, turn the client's message into a written scope.

## Example brief
> "Need website for my physiotherapy clinic in Nagpur. Should look professional. Want people to book appointments."

That is not a scope yet. Ask:
- **Pages:** Home, Services, About the doctor, Testimonials, Contact? Or a single long landing page?
- **Primary action:** call, WhatsApp, form or online booking with a calendar?
- **Content:** who writes the text and provides photos? (If nobody, add copywriting to the quote or use placeholders the owner replaces.)
- **Features:** Google Maps embed, reviews, blog, Hindi version?
- **Integrations:** Google Analytics, Meta Pixel, email inbox for forms.

## Write it down like this
\`\`\`text
Project: Clinic website (coded, single landing page + 1 services page)
Sections: hero, services (6), doctor profile, reviews, FAQ, contact + map
Actions: WhatsApp button, enquiry form to clinic@gmail.com
Not included: online payments, appointment calendar, blog
Content: client provides text and 10 photos by day 3
Timeline: 7 working days after content
Revisions: 2 rounds
\`\`\`

## Features that change the price
Logins, user dashboards, admin panels, OTP login, payment gateways (Razorpay), multi-language and bookings all add real work. List them separately so the client sees what each one costs.

> **Tip:** Put "Not included" in every scope. It is the most useful line you will ever write for a client.

## Milestones
Split payment into milestones: design approval, development complete, go-live. Catalance projects follow the same idea, so you get used to it early.`,
        },
        {
          title: "Check: choosing and scoping",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Apply platform and scope decisions to real client situations.",
          quiz: {
            questions: [
              {
                prompt: "A Surat saree seller has 300 products, wants UPI and card payments and will add new stock every week herself. What do you recommend?",
                options: ["A hand-coded HTML site", "Shopify (or WooCommerce)", "A single landing page with a WhatsApp button only", "A Webflow portfolio template"],
                correct: 1,
                explanation: "Many products, online payments and an owner who updates stock weekly is exactly what an e-commerce platform is for.",
              },
              {
                prompt: "Which line most prevents disputes in a website scope?",
                options: ["The colour palette", "A clear 'Not included' list", "The font name", "Your portfolio link"],
                correct: 1,
                explanation: "Listing what is out of scope stops 'I thought this was included' arguments later.",
              },
              {
                prompt: "A clinic wants a fast 5-section site that rarely changes and no monthly platform fee. Best fit?",
                options: ["Shopify", "A coded static site", "Magento", "A multi-vendor marketplace"],
                correct: 1,
                explanation: "A small static site is fast, cheap to host and has no platform fee. Changes are rare, so developer edits are fine.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Building Responsive Pages",
      lessons: [
        {
          title: "HTML structure for a business landing page",
          type: "VIDEO",
          durationMinutes: 11,
          content: `## Key points
- Use semantic tags: header, nav, main, section, footer. They help SEO and screen readers.
- One h1 per page, describing the business and city, then h2 for each section.
- Every image needs alt text that describes it, like "Physiotherapy session at Nagpur clinic".
- Put the main call to action (WhatsApp or call) in the hero and repeat it at the end.

## Transcript
Chalo, let's write real code. Open VS Code, create a folder called clinic-site and a file called index.html. We'll build the skeleton first: a header with the logo and a call button, a hero section, services, the doctor's profile, reviews, and contact.

Notice I'm using section tags with clear ids, like id="services". That lets us link from the menu and keeps the code readable when the client comes back after a year. One h1 only: "Physiotherapy Clinic in Dharampeth, Nagpur". Google and the visitor both understand it instantly.

Write the content first, even if it's rough. Styling comes next lesson. A page that reads well with no CSS is a page that will work everywhere.`,
        },
        {
          title: "CSS that works on every phone: flexbox, grid and breakpoints",
          type: "ARTICLE",
          durationMinutes: 14,
          content: `## Mobile first, always

In India, most visitors to a small business site arrive on a phone, often from a Google Maps listing or an Instagram bio. Design for a 375px screen first, then add rules for bigger screens.

## The base setup
\`\`\`css
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; font-family: Inter, system-ui, sans-serif; line-height: 1.6; color: #1f2937; }
img { max-width: 100%; height: auto; display: block; }
.container { width: min(1100px, 100% - 32px); margin-inline: auto; }
\`\`\`
\`max-width: 100%\` on images alone fixes most "page scrolls sideways on mobile" bugs.

## Flexbox for rows, grid for cards
\`\`\`css
.header { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.services { display: grid; grid-template-columns: 1fr; gap: 16px; }
@media (min-width: 640px) { .services { grid-template-columns: repeat(2, 1fr); } }
@media (min-width: 1024px) { .services { grid-template-columns: repeat(3, 1fr); } }
\`\`\`
One column on phones, two on tablets, three on laptops. That covers almost every client.

## Readable type and tap targets
- Body text at least 16px, so iPhones don't zoom into forms.
- Buttons at least 44px tall with clear contrast.
- Line length around 60–75 characters on desktop.

## Testing
Open Chrome DevTools, toggle the device toolbar and check 360px, 390px and 768px. Then test on a real cheap Android phone if you can. If any section scrolls sideways, find the element wider than the screen (often a fixed width or a long URL).

> **Tip:** Keep a "client-starter.css" file with your container, buttons and grid rules. Your second site will take half the time.

## Common mistakes
- Fixed heights on sections (text overflows when the client adds a line)
- Text on photos without a dark overlay (unreadable in sunlight)
- Hiding the phone number on mobile, which is exactly where people want to tap it`,
        },
        {
          title: "Forms and a WhatsApp button that actually reach the owner",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Enquiries are the whole point

A beautiful site with a broken form is a failed project. Test every contact route before handover.

## WhatsApp click-to-chat
\`\`\`html
<a class="btn" href="https://wa.me/919812345678?text=Hi%2C%20I%20want%20to%20book%20a%20physio%20session"
   target="_blank" rel="noopener">Chat on WhatsApp</a>
\`\`\`
Use the full number with country code (91), no plus sign or spaces. The pre-filled text tells the owner where the lead came from.

A floating button in the bottom-right corner on mobile often doubles enquiries for local businesses.

## Call button
\`\`\`html
<a href="tel:+919812345678">Call 98123 45678</a>
\`\`\`

## Forms without a backend
For a static site, use a form service like Formspree, Netlify Forms or Google Apps Script that emails the owner:
\`\`\`html
<form action="https://formspree.io/f/your-id" method="POST">
  <label for="name">Name</label>
  <input id="name" name="name" required>
  <label for="phone">Phone</label>
  <input id="phone" name="phone" type="tel" pattern="[0-9]{10}" required>
  <button type="submit">Request a callback</button>
</form>
\`\`\`
Keep forms short: name, phone, and one question. Every extra field loses people.

## Small JavaScript touches
\`\`\`js
document.querySelector("form").addEventListener("submit", () => {
  document.querySelector("button[type=submit]").textContent = "Sending...";
});
\`\`\`

> **Tip:** Submit a test enquiry from your own phone, then ask the owner to confirm it arrived. Write "Form tested on (date) and received by owner" in your handover note.

## Privacy basics
Add one line under the form: "We'll only use your number to reply to this enquiry." Don't collect data you don't need.`,
        },
        {
          title: "Build the landing page",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: "Build the responsive landing page for your practice client.",
          assignment: {
            brief: `## Your task
Build a responsive one-page website for a local business (your practice client from Module 1).

## Steps
1. Write a 6–8 line scope including a "Not included" list.
2. Build sections: hero with h1 and CTA, services, about, reviews, FAQ, contact.
3. Add a working WhatsApp button, a call link and a short enquiry form.
4. Test at 360px, 768px and 1280px. No horizontal scroll.

## Deliverable
A GitHub repository link (with a README showing the scope and screenshots). Deployed link optional at this stage.`,
            rubric: [
              { criterion: "Semantic structure and clear content hierarchy", points: 25 },
              { criterion: "Responsive layout with no overflow at 360px", points: 30 },
              { criterion: "Working WhatsApp, call and form actions", points: 30 },
              { criterion: "README with scope and screenshots", points: 15 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Speed, SEO and Trust",
      lessons: [
        {
          title: "Make it fast on Indian mobile networks",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Why speed is a business problem

Many visitors open a small business site on a mid-range Android phone with patchy 4G. If the page takes more than three seconds, a big share of them leave before seeing the phone number.

## The big wins
1. **Images.** Convert to WebP and resize to the size shown. A 4MB phone photo used as a 400px card is the most common problem.
   - Use Squoosh (free) or an image plugin on WordPress.
   - Add \`loading="lazy"\` to images below the first screen.
2. **Fonts.** Use one font family with two weights. Each extra weight is another download.
3. **Scripts.** Remove sliders, animation libraries and chat widgets you don't need. A WhatsApp link needs no script.
4. **Hosting.** Static hosts like Netlify, Vercel or Cloudflare Pages serve from servers close to Indian users at no cost for small sites.

## Measure it
Run **PageSpeed Insights** on the mobile tab. Focus on:
- **LCP** (Largest Contentful Paint) under 2.5 seconds
- **CLS** (layout shift) under 0.1, set width and height on images
- Total page weight ideally under 1.5MB

> **Tip:** Screenshot the PageSpeed score before and after your fixes. "Mobile score went from 41 to 92" is a line clients remember and repeat.

## WordPress specifics
- Avoid heavy multipurpose themes with 30 demos
- Use a caching plugin and limit plugins to what you actually need
- Choose hosting with servers in India or Singapore`,
        },
        {
          title: "Basic SEO every business site needs",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Get the basics right at build time

You are not doing a full SEO campaign, but a site built without these basics starts with a handicap.

## On every page
\`\`\`html
<title>Physiotherapy Clinic in Dharampeth, Nagpur | Dr. Mehra Physio</title>
<meta name="description" content="Back, knee and sports injury physiotherapy in Dharampeth, Nagpur. Book a session on WhatsApp. Open Mon to Sat, 9am to 8pm.">
<meta name="viewport" content="width=device-width, initial-scale=1">
\`\`\`
- Title under 60 characters, with the service and city
- Description under 155 characters, with a reason to click
- One h1, logical h2s, descriptive alt text

## Local business signals
- Name, address and phone (NAP) exactly the same as on Google Business Profile
- An embedded Google Map on the contact section
- LocalBusiness structured data:
\`\`\`html
<script type="application/ld+json">
{ "@context": "https://schema.org", "@type": "MedicalClinic", "name": "Dr. Mehra Physio",
  "telephone": "+91-98123-45678", "address": { "@type": "PostalAddress", "addressLocality": "Nagpur", "addressRegion": "MH" } }
</script>
\`\`\`

## After launch
- Add the site to **Google Search Console** and submit the sitemap
- Link the site from the Google Business Profile and Instagram bio
- Install Google Analytics or a privacy-friendly alternative so the owner can see visits

> **Tip:** Hand the owner access to Search Console under their own Gmail. The account belongs to the business, not to you.`,
        },
        {
          title: "Check: speed and SEO",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Spot the fix that matters most.",
          quiz: {
            questions: [
              {
                prompt: "A bakery site scores 38 on mobile PageSpeed. The hero image is a 5MB JPG. What do you fix first?",
                options: ["Add more meta keywords", "Compress and resize the hero image to WebP", "Change the font colour", "Add a loading animation"],
                correct: 1,
                explanation: "Oversized images are the usual cause of slow LCP. Fixing the hero image alone often moves the score dramatically.",
              },
              {
                prompt: "Which title tag is best for a Pune salon?",
                options: ["Home", "Welcome to our website", "Bridal Makeup and Hair Salon in Baner, Pune | Glow Studio", "Salon salon best salon cheap salon"],
                correct: 2,
                explanation: "It names the service, the location and the brand, in a readable way.",
              },
              {
                prompt: "Who should own the Google Search Console and Analytics accounts?",
                options: ["The freelancer, permanently", "The business owner, with the freelancer added as a user", "Nobody, they're optional", "The hosting company"],
                correct: 1,
                explanation: "Business data belongs to the business. You get access as a user so the client is never locked out.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Deploy and Hand Over",
      lessons: [
        {
          title: "Deploying on Netlify or Vercel with a custom domain",
          type: "VIDEO",
          durationMinutes: 10,
          content: `## Key points
- Push the site to GitHub, then import the repository in Netlify or Vercel. Every push redeploys automatically.
- Buy the domain in the client's name (GoDaddy, Hostinger, BigRock) and keep login details with them.
- Point DNS with the records the host gives you; HTTPS is issued free in a few minutes.
- Check www and non-www both work, and that forms still submit on the live domain.

## Transcript
Deployment used to be the scary part. Now it's ten minutes. I push the clinic site to GitHub, open Netlify, click "Import from Git", choose the repo, and it's live on a netlify.app address.

Ab domain. Always buy it in the client's name with their email. I've seen freelancers hold domains hostage, and I've seen clients lose their domain because the freelancer disappeared. Neither is okay. Add the DNS records Netlify shows, wait a few minutes, and the padlock appears.

Last step: test everything on the live URL. The form, the WhatsApp button, the call link, the map. Things that worked locally sometimes break live, especially forms.`,
        },
        {
          title: "The handover: documents, access and maintenance",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## A good handover gets you referrals

Clients judge the whole project by the last week. A clear handover makes you look like an agency, even when you work alone.

## Handover document (one page)
- Live URL and what each section is for
- Where the domain is registered, renewal date and cost
- Hosting details and who has access
- How enquiries arrive (form email, WhatsApp number)
- How to request changes and your response time
- What is covered in the free support period (for example 15 days of bug fixes)

## Access checklist
- Domain registrar: client owns, you have delegate access if needed
- Hosting / GitHub: client added as owner or given a transfer
- Google Search Console and Analytics: client's Gmail as owner
- WordPress or Shopify: client has an admin account; you remove yours or keep an agreed role

## Offering maintenance
Offer a small monthly plan, for example ₹1,500–₹3,000 a month for content updates, backups, plugin updates and a monthly speed check. Many owners prefer this over hunting for a developer later.

> **Tip:** Record a 5-minute Loom or phone screen recording showing the owner how to read their enquiries and edit simple text. It cuts support messages by half.

## Ask for feedback
After go-live, ask for a short review on the platform and permission to show the site in your portfolio.`,
        },
        {
          title: "Check: deployment and handover",
          type: "QUIZ",
          durationMinutes: 5,
          content: "Make the launch-day calls a professional would make.",
          quiz: {
            questions: [
              {
                prompt: "Whose name should the client's domain be registered in?",
                options: ["The freelancer's", "The client's, with their email", "The hosting company's", "Nobody's until the project is paid"],
                correct: 1,
                explanation: "The domain is the client's asset. Registering it in their name avoids lock-in and disputes.",
              },
              {
                prompt: "The form worked locally but enquiries don't arrive after deploying. What do you do before handover?",
                options: ["Hand over anyway", "Test the form on the live domain and fix it, then confirm with the owner", "Remove the form", "Tell the owner to use WhatsApp only"],
                correct: 1,
                explanation: "Forms often need configuration on the live domain. Test every contact action live before handover.",
              },
              {
                prompt: "What belongs in a handover document?",
                options: ["Only the live URL", "URL, domain and hosting details, how enquiries arrive, support terms", "Your college marks", "The full source code printed"],
                correct: 1,
                explanation: "The owner needs to know what they own, where it lives, and how to get help.",
              },
            ],
          },
        },
        {
          title: "Go live and hand over",
          type: "ASSIGNMENT",
          durationMinutes: 75,
          content: "Deploy your site and write the handover document.",
          assignment: {
            brief: `## Your task
Take your landing page live and prepare a client-ready handover.

## Steps
1. Deploy on Netlify, Vercel or Cloudflare Pages (a free subdomain is fine if you don't own a domain).
2. Run PageSpeed Insights on mobile and fix the top two issues. Record before and after scores.
3. Add title, description and LocalBusiness structured data.
4. Write a one-page handover document using the checklist.

## Deliverable
A Google Doc link containing: live URL, repo link, PageSpeed before/after screenshots and the handover document.`,
            rubric: [
              { criterion: "Site is live and every contact action works", points: 35 },
              { criterion: "Speed improved with evidence", points: 20 },
              { criterion: "SEO basics implemented correctly", points: 20 },
              { criterion: "Handover document is clear for a non-technical owner", points: 25 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Shree Ganesh Coaching Classes, a Class 9–12 tuition centre in Indore, wants a website that brings admission enquiries for the new session.

**Your task**
- Write a short platform recommendation and scope (with a "Not included" list).
- Build a responsive site: hero, courses and batch timings, faculty, results, FAQ and contact with a Google Map.
- Add a WhatsApp button with a pre-filled message, a call link and an enquiry form that reaches an inbox.
- Reach a mobile PageSpeed score of 80+ and add title, description and structured data.
- Deploy it and write a one-page handover document.

**Deliver:** a live link, the repository link and a Google Doc with your scope, PageSpeed screenshot and handover note.`,
    allowedFormats: ["link", "text"],
    criteria: [
      { id: "requirements", label: "Brief and scope covered", weight: 30, critical: true, guide: "Every required section and contact action exists and works on the live link." },
      { id: "responsive", label: "Responsive and fast", weight: 25, critical: false, guide: "No overflow at 360px; mobile PageSpeed 80+ with evidence." },
      { id: "code", label: "Clean build", weight: 15, critical: false, guide: "Semantic HTML, organised CSS, no broken links or console errors." },
      { id: "seo", label: "SEO basics", weight: 10, critical: false, guide: "Title, description, single h1, alt text and structured data are correct." },
      { id: "handover", label: "Live and handed over", weight: 20, critical: true, guide: "Deployed site plus a handover note a non-technical owner can follow." },
    ],
  },
};
