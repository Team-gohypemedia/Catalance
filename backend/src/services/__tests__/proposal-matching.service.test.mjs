import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://localhost:5432/catalance_test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER =
  process.env.PASSWORD_PEPPER || "1234567890abcdef";

const { __testables } = await import("../proposal-matching.service.js");
const {
  applyAiInsightsToResults,
  buildFreelancerPoolLoadStages,
  buildTargetProfileFromPayload,
  normalizeMatchPercentage,
  rankAgencyFreelancersFromData,
  rankFreelancersFromData,
  rerankResultsWithAiShortlist,
} = __testables;

const createTargetProfile = () =>
  buildTargetProfileFromPayload({
    title: "Northstar storefront",
    serviceKey: "web-development",
    serviceType: "Web Development",
    budget: 80000,
    businessCategory: "Fashion",
    targetAudience: "D2C fashion shoppers",
    proposalContent: `
Service Type: Web Development
Project Overview: Build a premium ecommerce storefront.
Features/Deliverables Included:
- Admin dashboard
- Shopify integration
Launch Timeline: 6 weeks
Budget: INR 80,000
Website Type: E-commerce store
Frontend Framework: Next.js
Backend Technology: Node.js
Database: PostgreSQL
Hosting: Vercel
    `,
  });

const createFreelancer = ({
  id,
  fullName,
  openToWork = true,
  skills = [],
  services = ["web-development"],
  portfolioProjects = [],
  profileDetails = {},
  rating = 4.8,
  reviewCount = 10,
} = {}) => ({
  id,
  fullName,
  openToWork,
  available: true,
  status: "ACTIVE",
  onboardingComplete: true,
  skills,
  services,
  portfolioProjects,
  profileDetails,
  rating,
  reviewCount,
  updatedAt: "2026-04-10T00:00:00.000Z",
  createdAt: "2026-03-01T00:00:00.000Z",
});

const createCompletedProject = ({
  id,
  freelancerIds,
  title = "Completed commerce build",
  skills = ["Next.js", "Node.js", "PostgreSQL"],
  niche = "Fashion",
  projectType = "E-commerce store",
  budgetMin = 80000,
  budgetMax = 80000,
  serviceKey = "web-development",
  completedAt = "2026-03-20T00:00:00.000Z",
} = {}) => ({
  id,
  freelancerIds,
  title,
  skills,
  niche,
  projectType,
  budgetMin,
  budgetMax,
  serviceKey,
  serviceType: "Web Development",
  tags: ["Admin dashboard"],
  completedAt,
  matchingSeed: {
    matchingQuery: {
      category: serviceKey,
      techStack: skills,
      industriesOrNiches: [niche],
      serviceSpecializations: [projectType],
      minBudget: budgetMin,
      maxBudget: budgetMax,
    },
    fitProfile: {
      requiredSkills: skills,
      deliverables: ["Admin dashboard"],
    },
  },
});

const createServiceDetailsProfile = ({
  serviceKey = "web-development",
  title = "Web Development",
  skillsAndTechnologies = ["Next.js", "Node.js", "PostgreSQL"],
  keywords = ["Admin dashboard"],
  niches = ["Fashion"],
  caseStudy = {},
} = {}) => ({
  serviceDetails: {
    [serviceKey]: {
      title,
      skillsAndTechnologies,
      keywords,
      niches,
      caseStudy,
    },
  },
});

const createMultiServiceDetailsProfile = (serviceDetails = {}) => ({
  serviceDetails,
});

test("Level 1 matching uses completed projects", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-1",
      fullName: "Rhea Dev",
      skills: ["Next.js", "Node.js", "PostgreSQL"],
    }),
    createFreelancer({
      id: "freelancer-2",
      fullName: "Other Fit",
      skills: ["Next.js"],
      profileDetails: createServiceDetailsProfile({
        skillsAndTechnologies: ["Next.js"],
        keywords: ["Marketing website"],
        niches: ["General"],
        caseStudy: {
          id: "case-study-1",
          title: "Generic web project",
          description: "Built a small marketing website.",
          budget: 50000,
        },
      }),
    }),
  ];
  const completedProjects = [
    createCompletedProject({
      id: "completed-1",
      freelancerIds: ["freelancer-1"],
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects,
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results[0].id, "freelancer-1");
  assert.equal(ranked.results[0].sourceLevel, 1);
  assert.equal(ranked.results[0].matchSource, "completed_project");
});

test("Level 2 fallback works when Level 1 is insufficient", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-3",
      fullName: "Case Study Fit",
      profileDetails: createServiceDetailsProfile({
        caseStudy: {
          id: "case-study-2",
          title: "Fashion commerce rebuild",
          description:
            "Built a premium ecommerce storefront with admin workflows.",
          budget: 80000,
          timeline: "6 weeks",
          niche: "Fashion",
          updatedAt: "2026-03-25T00:00:00.000Z",
        },
      }),
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results[0].id, "freelancer-3");
  assert.equal(ranked.results[0].sourceLevel, 2);
  assert.equal(ranked.results[0].matchSource, "case_study");
  assert.equal(ranked.results[0].caseStudyMatch.hasCaseStudy, true);
  assert.deepEqual(ranked.results[0].matchedCaseStudyTitles, ["Fashion commerce rebuild"]);
  assert.equal(ranked.results[0].serviceMatch, true);
  assert.ok(Array.isArray(ranked.results[0].matchedSkills));
  assert.ok(Number.isFinite(Number(ranked.results[0].budgetFitPercent)));
  assert.ok(Number.isFinite(Number(ranked.results[0].skillsMatchPercent)));
});

test("Level 3 fallback works when Levels 1 and 2 are insufficient", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-4",
      fullName: "Profile Fit",
      skills: ["Next.js", "Node.js", "PostgreSQL"],
      profileDetails: {
        globalIndustryFocus: ["Fashion"],
        serviceDetails: {
          "web-development": {
            startingPrice: "80000",
            skillsAndTechnologies: ["Next.js", "Node.js", "PostgreSQL"],
            serviceSpecializations: ["E-commerce store"],
            deliverables: ["Admin dashboard"],
          },
        },
      },
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results[0].id, "freelancer-4");
  assert.equal(ranked.results[0].sourceLevel, 3);
  assert.equal(ranked.results[0].matchSource, "global_skills");
});

test("Level 3 fallback does not treat unrelated service profiles as a direct service match", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-service-mismatch",
      fullName: "Design Only",
      skills: ["Brand Identity"],
      services: ["graphic-design"],
      profileDetails: {
        serviceDetails: {
          "graphic-design": {
            startingPrice: "50000",
            skillsAndTechnologies: ["Figma", "Illustrator"],
            serviceSpecializations: ["Brand Identity"],
          },
        },
      },
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results.length, 0);
});

test("service-first retrieval stages keep exact service first before widening", () => {
  const stages = buildFreelancerPoolLoadStages({
    serviceKeys: ["Website Development"],
  });

  assert.deepEqual(stages[0], {
    label: "exact_service",
    serviceKeys: ["web_development"],
  });
  assert.equal(stages[1].label, "service_family_fallback");
  assert.ok(stages[1].serviceKeys.includes("web_development"));
  assert.ok(stages[1].serviceKeys.includes("frontend_development"));
  assert.equal(stages[stages.length - 1].label, "global_fallback");
});

test("AI insights merge onto results without changing ranking order", () => {
  const merged = applyAiInsightsToResults(
    [
      { id: "freelancer-1", matchPercent: 91 },
      { id: "freelancer-2", matchPercent: 84 },
    ],
    [
      {
        freelancerId: "freelancer-2",
        summary: "Strong ecommerce fit.",
        highlights: ["Next.js overlap", "Relevant case study"],
        concerns: ["Less evidence for SEO"],
        confidence: "high",
        semanticFitScore: 88,
      },
    ],
  );

  assert.deepEqual(
    merged.map((entry) => entry.id),
    ["freelancer-1", "freelancer-2"],
  );
  assert.equal(merged[0].aiMatch, undefined);
  assert.equal(merged[1].matchPercent, 84);
  assert.equal(merged[1].aiMatch.summary, "Strong ecommerce fit.");
  assert.equal(merged[1].aiMatch.confidence, "high");
});

test("AI shortlist reranks only the evaluated window using semantic fit score", () => {
  const reranked = rerankResultsWithAiShortlist(
    applyAiInsightsToResults(
      [
        { id: "freelancer-1", matchPercent: 96 },
        { id: "freelancer-2", matchPercent: 92 },
        { id: "freelancer-3", matchPercent: 88 },
      ],
      [
        {
          freelancerId: "freelancer-1",
          summary: "Strong fit.",
          highlights: ["Commerce overlap"],
          concerns: [],
          confidence: "medium",
          semanticFitScore: 81,
        },
        {
          freelancerId: "freelancer-2",
          summary: "Best semantic fit.",
          highlights: ["Stronger platform overlap"],
          concerns: [],
          confidence: "high",
          semanticFitScore: 95,
        },
      ],
    ),
    {
      aiInsightLimit: 2,
    },
  );

  assert.deepEqual(
    reranked.map((entry) => entry.id),
    ["freelancer-2", "freelancer-1", "freelancer-3"],
  );
  assert.equal(reranked[0].aiMatch.shortlistRank, 1);
  assert.equal(reranked[1].aiMatch.shortlistRank, 2);
  assert.equal(reranked[2].aiMatch, undefined);
});

test("agency multi-service matching intersects freelancers across all requested services", () => {
  const targetProfile = buildTargetProfileFromPayload({
    title: "Growth stack buildout",
    serviceKey: "web-development",
    serviceType: "Web Development",
    budget: 90000,
    isAgencyProposal: true,
    proposalContext: {
      flowMode: "agency",
      selectedServiceIds: ["web-development", "seo"],
    },
    proposalContent: `
Service Type: Web Development
Project Overview: Need both a marketing site and SEO growth setup.
Features/Deliverables Included:
- Website build
- On-page SEO
Launch Timeline: 8 weeks
Budget: INR 90,000
Frontend Framework: Next.js
    `,
  });

  const freelancers = [
    createFreelancer({
      id: "agency-fit",
      fullName: "Agency Fit",
      services: ["web-development", "seo"],
      profileDetails: {
        profileRole: "agency",
        ...createMultiServiceDetailsProfile({
          "web-development": {
            startingPrice: "70000",
            skillsAndTechnologies: ["Next.js", "Node.js"],
            serviceSpecializations: ["Marketing website"],
            deliverables: ["Website build"],
          },
          seo: {
            startingPrice: "20000",
            skillsAndTechnologies: ["Technical SEO", "On-page SEO"],
            serviceSpecializations: ["SEO"],
            deliverables: ["On-page SEO"],
          },
        }),
      },
      skills: ["Next.js", "Technical SEO"],
    }),
    createFreelancer({
      id: "web-only",
      fullName: "Web Only",
      services: ["web-development"],
      profileDetails: {
        profileRole: "individual",
        ...createMultiServiceDetailsProfile({
          "web-development": {
            startingPrice: "60000",
            skillsAndTechnologies: ["Next.js", "Node.js"],
            serviceSpecializations: ["Marketing website"],
            deliverables: ["Website build"],
          },
        }),
      },
      skills: ["Next.js"],
    }),
    createFreelancer({
      id: "seo-only",
      fullName: "SEO Only",
      services: ["seo"],
      profileDetails: {
        profileRole: "individual",
        ...createMultiServiceDetailsProfile({
          seo: {
            startingPrice: "15000",
            skillsAndTechnologies: ["Technical SEO", "On-page SEO"],
            serviceSpecializations: ["SEO"],
            deliverables: ["On-page SEO"],
          },
        }),
      },
      skills: ["Technical SEO"],
    }),
  ];

  const ranked = rankAgencyFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjectsByService: new Map([
      ["web_development", []],
      ["seo", []],
    ]),
    activeProjectCounts: new Map(),
    limit: 20,
    minResults: 5,
  });

  assert.equal(ranked.results.length, 1);
  assert.equal(ranked.results[0].id, "agency-fit");
  assert.equal(ranked.results[0].profileRole, "agency");
  assert.deepEqual(ranked.meta.agencyServiceKeys, ["web_development", "seo"]);
  assert.equal(ranked.meta.intersectionStrategy, "all_services");
  assert.equal(ranked.results[0].serviceMatches.length, 2);
});

test("agency service ids are normalized so alias duplicates do not create phantom intersection failures", () => {
  const targetProfile = buildTargetProfileFromPayload({
    title: "Agency app plus web build",
    serviceKey: "Web Development, Mobile App Development",
    serviceType: "Web Development, Mobile App Development",
    budget: 90000,
    isAgencyProposal: true,
    proposalContext: {
      flowMode: "agency",
      selectedServiceIds: ["Web_dev", "app_dev"],
      selectedServiceNames: ["Web Development", "Mobile App Development"],
    },
  });

  assert.deepEqual(targetProfile.agencyServiceKeys, ["web_development", "app_development"]);
});

test("filtering excludes unavailable or overloaded freelancers", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-5",
      fullName: "Unavailable",
      openToWork: false,
      skills: ["Next.js", "Node.js"],
    }),
    createFreelancer({
      id: "freelancer-6",
      fullName: "Overloaded",
      skills: ["Next.js", "Node.js"],
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [
      createCompletedProject({
        id: "completed-2",
        freelancerIds: ["freelancer-5", "freelancer-6"],
      }),
    ],
    activeProjectCounts: new Map([["freelancer-6", 5]]),
  });

  assert.equal(ranked.results.length, 0);
});

test("scoring orders candidates correctly", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-7",
      fullName: "Strong Fit",
      skills: ["Next.js", "Node.js", "PostgreSQL"],
    }),
    createFreelancer({
      id: "freelancer-8",
      fullName: "Partial Fit",
      skills: ["Next.js"],
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [
      createCompletedProject({
        id: "completed-3",
        freelancerIds: ["freelancer-7"],
      }),
      createCompletedProject({
        id: "completed-4",
        freelancerIds: ["freelancer-8"],
        skills: ["Next.js"],
        niche: "General",
        projectType: "Business website",
        budgetMin: 60000,
        budgetMax: 60000,
      }),
    ],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results[0].id, "freelancer-7");
  assert.ok(ranked.results[0].matchScore > ranked.results[1].matchScore);
});

test("duplicate freelancer handling keeps the strongest source level", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-9",
      fullName: "Multi-source Fit",
      skills: ["Next.js", "Node.js", "PostgreSQL"],
      profileDetails: createServiceDetailsProfile({
        caseStudy: {
          id: "case-study-9",
          title: "Fashion commerce app",
          description: "Developed a fashion commerce app with admin dashboard.",
          budget: 80000,
          niche: "Fashion",
        },
      }),
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [
      createCompletedProject({
        id: "completed-9",
        freelancerIds: ["freelancer-9"],
      }),
    ],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results.length, 1);
  assert.equal(ranked.results[0].id, "freelancer-9");
  assert.equal(ranked.results[0].sourceLevel, 1);
});

test("service-aligned skill matches outrank weak completed-project signals", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-weak-level1",
      fullName: "Weak Completed Match",
      skills: ["Brand Identity"],
      services: ["graphic-design"],
      profileDetails: {
        serviceDetails: {
          "graphic-design": {
            startingPrice: "80000",
            skillsAndTechnologies: ["Figma", "Illustrator"],
            serviceSpecializations: ["Brand Identity"],
          },
        },
      },
    }),
    createFreelancer({
      id: "freelancer-strong-level2",
      fullName: "Strong Case Study Match",
      services: ["web-development"],
      skills: ["Next.js", "Node.js", "PostgreSQL"],
      profileDetails: createServiceDetailsProfile({
        keywords: ["Admin dashboard", "Shopify integration"],
        caseStudy: {
          id: "case-strong-1",
          title: "Fashion ecommerce platform",
          description: "Built a Shopify-connected ecommerce platform for fashion.",
          budget: 80000,
          niche: "Fashion",
        },
      }),
    }),
  ];

  const completedProjects = [
    createCompletedProject({
      id: "completed-weak-1",
      freelancerIds: ["freelancer-weak-level1"],
      skills: ["Brand Identity"],
      niche: "Fashion",
      projectType: "Brand Website",
      serviceKey: "graphic-design",
      budgetMin: 80000,
      budgetMax: 80000,
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects,
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results[0].id, "freelancer-strong-level2");
  assert.equal(ranked.results[0].serviceMatch, true);
  assert.ok((ranked.results[0].matchedSkills || []).length > 0);
});

test("proposal tool mentions become freelancer skill matches", () => {
  const targetProfile = buildTargetProfileFromPayload({
    title: "Framer launch page",
    serviceKey: "web-development",
    serviceType: "Web Development",
    budget: 60000,
    proposalContext: {
      serviceTools: ["Framer", "Webflow"],
      techStack: ["Framer", "Webflow"],
    },
    proposalContent: `
Service Type: Web Development
Project Overview: Build a conversion-focused launch page.
Launch Timeline: 4 weeks
Budget: INR 60,000
    `,
  });

  const freelancers = [
    createFreelancer({
      id: "freelancer-tools-fit",
      fullName: "Tool Fit",
      services: ["web-development"],
      profileDetails: {
        serviceDetails: {
          "web-development": {
            startingPrice: "50000",
            skillsAndTechnologies: ["Framer", "Webflow"],
            deliverables: ["Landing page"],
          },
        },
      },
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results.length, 1);
  assert.equal(ranked.results[0].id, "freelancer-tools-fit");
  assert.ok(ranked.results[0].matchedSkills.includes("Framer"));
  assert.ok(ranked.results[0].matchedSkills.includes("Webflow"));
});

test("missing rating does not outrank equally matched rated freelancer", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-no-rating",
      fullName: "No Rating",
      rating: 0,
      reviewCount: 0,
      profileDetails: createServiceDetailsProfile({
        caseStudy: {
          id: "case-rating-1",
          title: "Ecommerce site build",
          description: "Built a storefront with admin dashboard and integrations.",
          budget: 80000,
          timeline: "6 weeks",
          niche: "Fashion",
        },
      }),
    }),
    createFreelancer({
      id: "freelancer-rated",
      fullName: "Rated Match",
      rating: 4.9,
      reviewCount: 25,
      profileDetails: createServiceDetailsProfile({
        caseStudy: {
          id: "case-rating-2",
          title: "Ecommerce site build",
          description: "Built a storefront with admin dashboard and integrations.",
          budget: 80000,
          timeline: "6 weeks",
          niche: "Fashion",
        },
      }),
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results[0].id, "freelancer-rated");
});

test("service-only sparse case studies are excluded without overlap evidence", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-sparse-case-study",
      fullName: "Sparse Evidence",
      services: ["web-development"],
      skills: [],
      profileDetails: createServiceDetailsProfile({
        skillsAndTechnologies: [],
        keywords: [],
        niches: [],
        caseStudy: {
          id: "case-sparse-1",
          title: "Astrophotography Portfolio Revamp",
        },
      }),
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results.length, 0);
});

test("legacy portfolio projects without canonical case studies do not create Level 2 matches", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-legacy-portfolio",
      fullName: "Legacy Portfolio Only",
      skills: [],
      services: ["web-development"],
      portfolioProjects: [
        {
          id: "legacy-case-1",
          title: "Fashion commerce rebuild",
          serviceKey: "web-development",
          techStack: ["Next.js", "Node.js", "PostgreSQL"],
          budget: 80000,
        },
      ],
      profileDetails: {},
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results.length, 0);
});

test("normalizeMatchPercentage clamps percentage boundaries", () => {
  assert.equal(normalizeMatchPercentage(100.8, 100), 100);
  assert.equal(normalizeMatchPercentage(-7, 100), 0);
  assert.equal(normalizeMatchPercentage("invalid", 100), 0);
});

test("normalized web development service keys resolve as a service match", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-webdev-normalized",
      fullName: "Normalized Service Fit",
      services: ["web_development"],
      profileDetails: createServiceDetailsProfile({
        serviceKey: "web_development",
        caseStudy: {
          id: "case-webdev-normalized",
          title: "Fashion storefront migration",
          description: "Migrated a fashion storefront to a faster stack.",
          budget: 80000,
          niche: "Fashion",
        },
      }),
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results.length, 1);
  assert.equal(ranked.results[0].id, "freelancer-webdev-normalized");
  assert.equal(ranked.results[0].serviceMatch, true);
});

test("branding kit projects normalize into the branding service family", async () => {
  const targetProfile = await buildTargetProfileFromPayload({
    title: "Detonate rebrand",
    serviceKey: "Branding Kit",
    serviceType: "Branding Kit",
    budget: 25000,
    businessCategory: "Beverages",
    targetAudience: "Youth",
    proposalContent: `
Service Type: Branding Kit
Project Overview: Full rebrand for an energy drink brand.
Features/Deliverables Included:
- Brand identity design
- Typography system
- Packaging design
- Social media assets
Budget: INR 25,000
    `,
  });
  const freelancers = [
    createFreelancer({
      id: "freelancer-branding-kit-fit",
      fullName: "Branding Fit",
      services: ["branding"],
      profileDetails: {
        serviceDetails: {
          branding: {
            startingPrice: "15000",
            title: "Branding Kit",
            skillsAndTechnologies: [
              "Adobe Illustrator",
              "Adobe Photoshop",
              "Adobe InDesign",
              "Figma",
            ],
            caseStudy: {
              id: "case-branding-kit-fit",
              title: "Branding Kit",
              serviceKey: "branding",
              description: "Built a full brand identity system for an FMCG launch.",
              budget: 15000,
            },
          },
        },
      },
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [],
    activeProjectCounts: new Map(),
  });

  assert.equal(ranked.results.length, 1);
  assert.equal(ranked.results[0].id, "freelancer-branding-kit-fit");
  assert.equal(ranked.results[0].serviceMatch, true);
});

test("service-aligned candidates rank ahead of mismatched fallback candidates", () => {
  const targetProfile = createTargetProfile();
  const freelancers = [
    createFreelancer({
      id: "freelancer-service-fit",
      fullName: "Service Fit",
      services: ["web-development"],
      rating: 0,
      reviewCount: 0,
      profileDetails: createServiceDetailsProfile({
        skillsAndTechnologies: ["Next.js"],
        keywords: [],
        caseStudy: {
          id: "case-service-fit",
          title: "Small storefront refresh",
          description: "Refreshed a storefront for a growing ecommerce brand.",
        },
      }),
    }),
    createFreelancer({
      id: "freelancer-service-mismatch-strong",
      fullName: "Mismatch Strong",
      services: ["graphic-design"],
      skills: ["Next.js", "Node.js", "PostgreSQL"],
      profileDetails: {
        serviceDetails: {
          "graphic-design": {
            startingPrice: "80000",
            skillsAndTechnologies: ["Next.js", "Node.js", "PostgreSQL"],
            serviceSpecializations: ["E-commerce store"],
          },
        },
      },
    }),
  ];

  const ranked = rankFreelancersFromData({
    targetProfile,
    freelancers,
    completedProjects: [
      createCompletedProject({
        id: "completed-service-mismatch-strong",
        freelancerIds: ["freelancer-service-mismatch-strong"],
        serviceKey: "graphic-design",
      }),
    ],
    activeProjectCounts: new Map([["freelancer-service-fit", 2]]),
  });

  assert.equal(ranked.results.length, 1);
  assert.equal(ranked.results[0].id, "freelancer-service-fit");
  assert.equal(ranked.results[0].serviceMatch, true);
  ranked.results.forEach((result) => {
    assert.ok(result.matchScore >= 0 && result.matchScore <= 100);
  });
});

test("a single catalog service resolves to one freelancer service key, not a phantom agency split", () => {
  // Catalog id + display name, as saved on projects from the website and WhatsApp. More than one
  // key here is what switches matching to agency mode (freelancers must match every key).
  const cases = [
    ["website_uiux", "Website Development", "web_development"],
    ["writing_content", "Writing & Content", "writing_content"],
    ["seo", "SEO / GMB", "seo"],
    ["crm_erp_integrated_solutions", "CRM & ERP Integrated Solutions", "crm_erp"],
    ["creative_design", "Creative & Design", "creative_design"],
    ["paid_advertising_performance", "Paid Advertising", "paid_advertising"],
    ["social_media_marketing_organic", "Social Media Marketing", "social_media_marketing"],
    ["app_dev", "Mobile App Development", "app_development"],
  ];
  for (const [serviceKey, serviceType, expected] of cases) {
    assert.deepEqual(__testables.collectAgencyServiceCandidates({ serviceKey, serviceType }), [expected], serviceType);
  }

  // A real multi-service request is still split into its services.
  assert.deepEqual(
    [...__testables.collectAgencyServiceCandidates({ serviceKey: "Web Development, SEO", serviceType: "Web Development, SEO" })].sort(),
    ["seo", "web_development"],
  );
});
