/**
 * Content for the four main service landing pages (/services/:slug).
 *
 * Plain data only (no imports) so it can be used both by the React page
 * (src/components/pages/ServiceLandingPage.jsx) and by the post-build
 * prerender script (scripts/prerender.mjs).
 */

export const SITE_URL = "https://catalance.in";

/** Where every "Get Free Proposal" button points (same flow as the homepage's main CTA). */
export const FREE_PROPOSAL_PATH = "/services";

const metaDescriptionFor = (service) =>
  `Hire trusted ${service} experts. Your own project manager, fixed price and a money-back guarantee. Get a free proposal.`;

export const SERVICE_LANDING_PAGES = [
  {
    slug: "website-development",
    path: "/services/website-development",
    serviceName: "Website Development",
    seoTitle: "Website Development Company in Delhi | Catalance",
    metaDescription: metaDescriptionFor("website development"),
    keywords: [
      "website development company",
      "website design services",
      "hire web developer",
      "ecommerce website",
      "business website",
    ],
    eyebrow: "Website Development",
    h1: "Website Development, Done for You",
    promise:
      "A fast, good-looking website that turns visitors into enquiries, built by experts and managed end to end by your own project manager.",
    intro: [
      "Your website is usually the first place a customer decides whether to trust you. Catalance is a website development company that takes the whole job off your plate: planning, design, development, content setup and launch. You explain what your business needs, we put the right web developer and designer on it, and your project manager keeps everything on track until your site is live.",
      "Whether you need a simple business website, a landing page for ads or a full ecommerce website, you get a fixed price before work starts and a clear plan for what will be delivered and when.",
    ],
    whatYouGet: [
      {
        title: "Custom website design services",
        text: "A clean, modern design made for your brand and your customers, not a generic template. You review the design before development begins.",
      },
      {
        title: "Business website that works on every device",
        text: "Pages that load quickly and look right on mobile, tablet and desktop, with clear calls to action, contact forms and WhatsApp or call buttons.",
      },
      {
        title: "Ecommerce website setup",
        text: "Product pages, cart, checkout and payment gateway integration so you can start selling online, with an admin panel you can manage yourself.",
      },
      {
        title: "SEO-ready from day one",
        text: "Proper page titles, meta descriptions, headings, image optimisation and site speed basics, so your new website is ready to rank on Google.",
      },
      {
        title: "A skilled web developer, managed for you",
        text: "Hire web developer talent without the hiring hassle. Our team handles the build, testing, domain and hosting setup, and a smooth handover.",
      },
    ],
    howItWorks: [
      {
        title: "Tell us what you need",
        text: "Share your business, the pages you want and any websites you like. It takes a few minutes and you can do it online.",
      },
      {
        title: "Get your free proposal",
        text: "We send a clear proposal with scope, timeline and a fixed price. No hidden costs and no hourly billing surprises.",
      },
      {
        title: "We build, you approve",
        text: "Your project manager shares progress at every milestone. You review, request changes and approve before we launch.",
      },
    ],
    guarantee: {
      title: "Your own project manager and a money-back guarantee",
      paragraphs: [
        "Every website project gets a dedicated project manager. They are your single point of contact: they brief the developers, chase deadlines, share updates and make sure what gets built matches what you asked for. You never have to manage freelancers yourself.",
        "If we do not deliver what was agreed in your proposal, you are covered by our money-back guarantee. Your payment is released in milestones, so you only pay as the work moves forward.",
      ],
    },
    workIntro:
      "A look at websites, designs and creatives delivered by our team for businesses like yours.",
    faqs: [
      {
        question: "How much does a website cost?",
        answer:
          "It depends on the scope: the number of pages, the design, features like ecommerce or bookings, and how much content you need written. Instead of a price list, you get a fixed price in your free proposal, based on exactly what your business needs. The price does not change unless you change the scope.",
      },
      {
        question: "How long does it take to build a website?",
        answer:
          "Most business websites are ready in two to four weeks once we have your content. Larger ecommerce websites or custom features can take longer. Your proposal includes a clear timeline with milestones, and your project manager keeps you updated throughout.",
      },
      {
        question: "Can you build an ecommerce website?",
        answer:
          "Yes. We build ecommerce websites with product catalogues, cart, checkout, payment gateway integration, order notifications and an easy admin panel, on platforms like Shopify, WordPress with WooCommerce or a custom build, depending on what suits your business best.",
      },
      {
        question: "Will my website be mobile friendly and SEO ready?",
        answer:
          "Yes. Every website we build is responsive and tested on mobile. We also set up page titles, meta descriptions, headings, image compression and basic speed improvements so the site is ready for SEO from launch.",
      },
      {
        question: "What happens after my website goes live?",
        answer:
          "You get full ownership of your website, its content and login details. We help with domain and hosting setup, and if you want ongoing updates, SEO or ads, your project manager can add them to a new proposal.",
      },
    ],
    closing: {
      title: "Ready for a website that brings you customers?",
      text: "Tell us about your business and get a free proposal with a fixed price and timeline.",
    },
  },
  {
    slug: "seo",
    path: "/services/seo",
    serviceName: "SEO",
    seoTitle: "SEO Services & Google My Business | Catalance",
    metaDescription: metaDescriptionFor("SEO"),
    keywords: [
      "SEO services",
      "local SEO",
      "Google My Business",
      "SEO agency in Delhi",
      "rank on Google",
    ],
    eyebrow: "SEO Services",
    h1: "SEO Services That Bring You Customers",
    promise:
      "Rank on Google for the searches your customers make, with SEO experts doing the work and your own project manager reporting the results.",
    intro: [
      "When someone near you searches for what you sell, your business should be one of the first they see. Catalance provides SEO services that focus on real outcomes: more calls, more enquiries and more visits from people who are ready to buy. Our SEO experts handle the technical fixes, content and local SEO, while your project manager keeps you informed in plain language.",
      "Whether you are a local shop, a clinic, a service business or an online brand, we start by understanding your customers and your competitors, then build a plan with a fixed price and clear monthly deliverables.",
    ],
    whatYouGet: [
      {
        title: "Google My Business optimisation",
        text: "We set up or improve your Google My Business profile with the right categories, photos, services, posts and review strategy so you show up in local map results.",
      },
      {
        title: "Local SEO for your area",
        text: "Location pages, local citations and on-page changes that help you rank for searches like your service plus your city or neighbourhood.",
      },
      {
        title: "Keyword research and on-page SEO",
        text: "We find the searches your customers actually use and optimise your titles, headings, content and internal links to match them.",
      },
      {
        title: "Technical SEO fixes",
        text: "Site speed, mobile issues, broken links, indexing and structured data checked and fixed, so Google can crawl and understand your website.",
      },
      {
        title: "Clear reports on how you rank on Google",
        text: "Simple monthly reports on rankings, traffic and enquiries, explained by your project manager, so you always know what your SEO services are delivering.",
      },
    ],
    howItWorks: [
      {
        title: "Tell us about your business",
        text: "Share your website, your services and the areas you serve. We take a first look at where you stand on Google today.",
      },
      {
        title: "Get your free proposal",
        text: "You receive an SEO plan with the work we will do, the timeline and a fixed price. No long lock-in contracts.",
      },
      {
        title: "We optimise, you grow",
        text: "Our SEO team gets to work and your project manager shares progress and results every month.",
      },
    ],
    guarantee: {
      title: "Your own project manager and a money-back guarantee",
      paragraphs: [
        "You get a dedicated project manager who understands your goals, coordinates the SEO specialists and reports progress to you. No jargon, no chasing people for updates.",
        "SEO results take time, but the work itself should never be in doubt. If we do not deliver the tasks agreed in your proposal, you are covered by our money-back guarantee.",
      ],
    },
    workIntro:
      "A look at websites, content and creatives delivered by our team for growing businesses.",
    faqs: [
      {
        question: "How long does SEO take?",
        answer:
          "Most businesses see early improvements, such as better Google My Business visibility and rankings for less competitive keywords, within two to three months. Stronger results for competitive searches usually take four to six months of consistent work. Your project manager shares progress every month so you can see the trend.",
      },
      {
        question: "How much do SEO services cost?",
        answer:
          "It depends on your website, your competition and how many locations or keywords you want to target. You get a fixed monthly price in your free proposal, based on the exact work your business needs, with no hidden extras.",
      },
      {
        question: "Can you guarantee the number one position on Google?",
        answer:
          "No honest SEO agency can guarantee a specific ranking, because Google decides the results. What we do guarantee is the work: every task agreed in your proposal is delivered, reported and backed by our money-back guarantee.",
      },
      {
        question: "Do you help with Google My Business and local SEO?",
        answer:
          "Yes. Local SEO and Google My Business are often the fastest way for a local business to get more calls. We optimise your profile, help you collect reviews, fix your listings across directories and improve your website for local searches.",
      },
      {
        question: "Do I need a new website for SEO?",
        answer:
          "Usually not. We start by improving the website you already have. If there are serious problems such as very slow speed or a site that does not work on mobile, we will explain the options and include them in your proposal only if you want them.",
      },
    ],
    closing: {
      title: "Ready to rank on Google?",
      text: "Tell us about your business and get a free SEO proposal with a fixed price and clear deliverables.",
    },
  },
  {
    slug: "social-media-marketing",
    path: "/services/social-media-marketing",
    serviceName: "Social Media Marketing",
    seoTitle: "Social Media Marketing Agency in Delhi | Catalance",
    metaDescription: metaDescriptionFor("social media marketing"),
    keywords: [
      "social media marketing services",
      "Instagram marketing",
      "social media management",
      "reels",
    ],
    eyebrow: "Social Media Marketing",
    h1: "Social Media Marketing, Managed for You",
    promise:
      "Consistent posts, reels and stories that grow your brand, created by social media experts and managed by your own project manager.",
    intro: [
      "Posting regularly, making reels, replying to comments and keeping up with trends takes hours every week. Catalance offers social media marketing services that handle all of it for you. Our content creators, designers and social media managers plan your calendar, create the content and publish it, while your project manager makes sure everything matches your brand and gets your approval.",
      "From Instagram marketing to Facebook and LinkedIn, you get a monthly plan with a fixed price and a clear list of what will be posted.",
    ],
    whatYouGet: [
      {
        title: "Monthly content calendar",
        text: "A planned calendar of posts, reels and stories built around your products, offers and important dates, shared with you before anything goes live.",
      },
      {
        title: "Reels and short videos",
        text: "Scroll-stopping reels with scripts, editing, music and captions, the format that reaches the most new people on Instagram and Facebook today.",
      },
      {
        title: "Instagram marketing and growth",
        text: "Hashtag and caption strategy, profile optimisation and engagement routines that help you build a real, relevant following.",
      },
      {
        title: "Full social media management",
        text: "Scheduling, publishing and basic community management across Instagram, Facebook and LinkedIn, so your pages stay active without you lifting a finger.",
      },
      {
        title: "Branded designs and monthly reports",
        text: "On-brand post designs and carousels, plus a simple monthly report on reach, followers and engagement from your project manager.",
      },
    ],
    howItWorks: [
      {
        title: "Tell us about your brand",
        text: "Share your business, your audience and the pages you want us to manage. Add a few accounts you admire for reference.",
      },
      {
        title: "Get your free proposal",
        text: "You receive a plan with the number of posts and reels, the platforms covered and a fixed monthly price.",
      },
      {
        title: "We create, you approve",
        text: "We share content in advance for your approval, then publish on schedule and report the results every month.",
      },
    ],
    guarantee: {
      title: "Your own project manager and a money-back guarantee",
      paragraphs: [
        "Your project manager is your single point of contact. They brief the designers and video editors, share content for approval and keep posting on schedule, so you never have to chase anyone.",
        "If we do not deliver the content agreed in your proposal, you are covered by our money-back guarantee. You always know what you are paying for each month.",
      ],
    },
    workIntro:
      "A look at posts, reels and creatives delivered by our team for brands like yours.",
    faqs: [
      {
        question: "How much do social media marketing services cost?",
        answer:
          "It depends on the number of platforms, how many posts and reels you need each month and whether you want shoots or only edited content. You get a fixed monthly price in your free proposal, based on exactly what you choose.",
      },
      {
        question: "How many posts and reels will I get each month?",
        answer:
          "That is up to you. We recommend a mix of posts, carousels, stories and reels based on your goals, and the exact number is written into your proposal so there is no confusion.",
      },
      {
        question: "Do I get to approve content before it is posted?",
        answer:
          "Yes. Your project manager shares the content calendar and the creatives in advance. Nothing goes live without your approval, and changes are handled quickly.",
      },
      {
        question: "Which platforms do you manage?",
        answer:
          "We mainly manage Instagram, Facebook and LinkedIn, and can also support YouTube Shorts. We will suggest the platforms that make the most sense for your customers.",
      },
      {
        question: "How soon will I see results from social media marketing?",
        answer:
          "Consistency is what drives growth. Most brands see better reach and engagement within the first one to two months, and steadier follower growth and enquiries over three months or more, especially when content is combined with paid ads.",
      },
    ],
    closing: {
      title: "Ready to grow on social media?",
      text: "Tell us about your brand and get a free proposal with a fixed monthly price and a clear content plan.",
    },
  },
  {
    slug: "paid-advertising",
    path: "/services/paid-advertising",
    serviceName: "Paid Advertising",
    seoTitle: "Facebook & Google Ads Agency | Catalance",
    metaDescription: metaDescriptionFor("Google and Meta ads"),
    keywords: [
      "Facebook ads agency",
      "Google ads services",
      "performance marketing",
      "lead generation",
    ],
    eyebrow: "Google & Meta Ads",
    h1: "Google & Meta Ads That Bring Leads",
    promise:
      "Ad campaigns on Google, Facebook and Instagram that bring real leads and sales, run by ads experts and reported by your own project manager.",
    intro: [
      "Ads can bring customers fast, or burn through your budget just as fast. Catalance runs Google ads services and Facebook and Instagram campaigns with one goal: more leads and sales for the money you spend. Our performance marketing specialists set up tracking, write and design the ads, target the right people and keep improving the campaigns, while your project manager reports results in plain language.",
      "You decide your ad budget. Our management work is quoted as a fixed price in your proposal, so you always know what you are paying for.",
    ],
    whatYouGet: [
      {
        title: "Google ads services",
        text: "Search, display and Performance Max campaigns built around the keywords your customers search, with negative keywords and bidding set up to avoid wasted spend.",
      },
      {
        title: "Facebook and Instagram ads",
        text: "A Facebook ads agency approach to Meta campaigns: audience research, ad creatives, copy and placements across Facebook and Instagram.",
      },
      {
        title: "Lead generation campaigns",
        text: "Lead forms, landing pages and WhatsApp click-to-chat ads designed to bring enquiries you can actually follow up.",
      },
      {
        title: "Conversion tracking set up properly",
        text: "Google tag, Meta pixel and conversion events set up so every lead and sale is measured, and every rupee can be traced to results.",
      },
      {
        title: "Ongoing performance marketing and reports",
        text: "Regular testing of new ads and audiences, budget optimisation and clear reports on cost per lead and return, explained by your project manager.",
      },
    ],
    howItWorks: [
      {
        title: "Tell us your goals",
        text: "Share what you sell, who you want to reach and the results you want, such as calls, leads, bookings or online sales.",
      },
      {
        title: "Get your free proposal",
        text: "You receive a campaign plan with platforms, targeting approach, timeline and a fixed management price.",
      },
      {
        title: "We launch and optimise",
        text: "We set up tracking, launch your campaigns and keep improving them, with regular updates from your project manager.",
      },
    ],
    guarantee: {
      title: "Your own project manager and a money-back guarantee",
      paragraphs: [
        "A dedicated project manager coordinates your ads specialists, shares results and answers your questions. You get one person to talk to, not a group of freelancers to manage.",
        "If we do not deliver the campaign work agreed in your proposal, you are covered by our money-back guarantee. Your ad budget is always yours and is spent directly on the ad platforms.",
      ],
    },
    workIntro:
      "A look at ad creatives, designs and campaigns delivered by our team for growing businesses.",
    faqs: [
      {
        question: "How much do Google and Meta ads cost?",
        answer:
          "There are two parts: your ad budget, which you control and pay directly to Google or Meta, and our management fee. The management fee depends on the platforms, the number of campaigns and the creatives needed, and you get it as a fixed price in your free proposal.",
      },
      {
        question: "How soon will I get leads from ads?",
        answer:
          "Ads can start bringing enquiries within days of launch. The first few weeks are used to learn which audiences, keywords and creatives work best, and results usually improve steadily after that as we optimise.",
      },
      {
        question: "Should I run Google ads or Facebook ads?",
        answer:
          "Google ads are best when people already search for what you sell. Facebook and Instagram ads are great for reaching new customers and building demand. Many businesses use both, and we will recommend the right mix in your proposal.",
      },
      {
        question: "Do you create the ad designs and videos?",
        answer:
          "Yes. Our team writes the ad copy and creates the images, carousels and short videos for your campaigns, and shares them with you for approval before they go live.",
      },
      {
        question: "Will I have access to my ad accounts and results?",
        answer:
          "Yes. Your ad accounts stay in your name and you keep full access at all times. Your project manager also sends simple reports showing spend, leads, cost per lead and what we are improving next.",
      },
    ],
    closing: {
      title: "Ready for ads that bring leads?",
      text: "Tell us your goals and get a free proposal with a fixed management price and a clear campaign plan.",
    },
  },
];

export const getServiceLandingPage = (slug = "") =>
  SERVICE_LANDING_PAGES.find((page) => page.slug === String(slug).trim().toLowerCase()) || null;

/** FAQPage + Service structured data for a service landing page. */
export const buildServiceLandingJsonLd = (page) => ({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Service",
      name: page.serviceName,
      serviceType: page.serviceName,
      description: page.metaDescription,
      url: `${SITE_URL}${page.path}`,
      areaServed: "IN",
      provider: {
        "@type": "LocalBusiness",
        name: "Catalance",
        url: `${SITE_URL}/`,
      },
    },
    {
      "@type": "FAQPage",
      mainEntity: page.faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: faq.answer,
        },
      })),
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Services", item: `${SITE_URL}/services` },
        { "@type": "ListItem", position: 3, name: page.serviceName, item: `${SITE_URL}${page.path}` },
      ],
    },
  ],
});
