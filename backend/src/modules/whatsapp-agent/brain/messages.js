// Every fixed message, button and label the WhatsApp question bot (agent.js) sends, with its
// built-in text. Admins change them in Admin → WhatsApp Bot Control → Messages; only the changed
// ones are stored (content.messages = { key: text }), so a built-in text that is improved in code
// still reaches every message the team has not touched.
//
//   createTexts(overrides, lang) → t(key, vars)   the text to send, {placeholders} filled in
//   validateMessages(input) → { value, errors }
//   messageCatalog()       → the list the admin page shows
//
// Placeholders are written {name}. Each message lists the ones it can use; anything else is refused
// on save, so a typo can never reach a customer as "{nmae}".
//
// Language: English by default; each chat keeps the language it started in (agent.js). A Hinglish
// (or Hindi) chat gets the team's own Hinglish text of a message ("hinglish:<key>" in
// content.messages, Bot Control → Messages → Hinglish), else the built-in Hinglish text
// (messages-i18n.js), and only when neither exists the team's English text. So a Hinglish chat never
// gets English where a Hinglish text exists.

import { TRANSLATIONS } from "./messages-i18n.js";
import { singleGstPlus } from "../plain-words.js"; // round 8 (B1)
import { SALES_MESSAGE_GROUPS, SALES_MESSAGES, SALES_TRANSLATIONS } from "../sales/sales-messages.js";

/** WhatsApp's own limits per kind of text (characters). Bodies leave room for what the bot adds. */
export const KIND_LIMITS = Object.freeze({
  text: 1500, // a plain message
  body: 900, // the text above buttons or a list (WhatsApp allows 1024 in all)
  line: 300, // a sentence the bot puts together with other text
  button: 20, // reply button
  cta: 20, // link button
  listButton: 20, // the button that opens a list
  section: 24, // list section title
  row: 24, // list row title
  rowDesc: 72, // list row description
  header: 60,
  footer: 60,
  label: 40, // a word in a summary ("Budget")
});

export const KIND_NAMES = Object.freeze({
  text: "Message",
  body: "Message above buttons",
  line: "Sentence",
  button: "Button",
  cta: "Link button",
  listButton: "List button",
  section: "List heading",
  row: "List item",
  rowDesc: "List item description",
  header: "Header",
  footer: "Footer (small grey text)",
  label: "Word",
});

export const MESSAGE_GROUPS = Object.freeze([
  { id: "signup", title: "Welcome and sign-up", description: "What a new number sees before it has an account." },
  { id: "menu", title: "Main menu", description: "The menu for clients and for experts." },
  { id: "services", title: "Choosing a service", description: "The service list. Order and hidden services are in Settings." },
  { id: "questions", title: "Project questions", description: "Wording around the questions. The questions themselves are in Admin → Service Questions." },
  { id: "draft", title: "Description, budget and timeline", description: "Asked only when a service has no question for them. The budget is never asked: the bot recommends one from the price table." },
  { id: "price", title: "Prices", description: "Answers to \"how much does it cost?\". The ranges come from Admin → Sales Bot → Prices." },
  { id: "review", title: "Review and proposal", description: "The summary before the proposal is written, and the proposal card." },
  { id: "quote", title: "Price and Accept", description: "The one price after the questions (from Admin → Sales Bot → Prices and the client's budget), the Accept button, the reply when the client says the price is high, and the payment message after Accept. The order of these steps is in the Sales flow tab." },
  { id: "proposal", title: "Proposal options", description: "The two priced options on the proposal card (prices and what's included come from Admin → Sales Bot → Prices), the payment plan, change rounds and the 48-hour refund." },
  { id: "pay", title: "Payment step", description: "After the client picks an option: the 20% advance and its payment link (sent by the Sales Bot), or the website when WhatsApp cannot take the payment." },
  // round 8 (B4)
  { id: "international", title: "Clients outside India", description: "For a client outside India: prices in their currency (the rates are in Admin → WhatsApp Sales Bot → International clients), the no GST note, and the answers about paying from abroad. They always pay in Indian rupees." },
  ...SALES_MESSAGE_GROUPS,
  { id: "experts", title: "Finding experts", description: "Expert matches, expert cards and sending the proposal." },
  { id: "projects", title: "My projects", description: "The client's project list and project card." },
  { id: "expert_side", title: "Expert side", description: "What experts (freelancers) see: job offers, accept and decline." },
  { id: "updates", title: "Updates to clients", description: "Sent to the client when an expert answers." },
  { id: "team", title: "Talk to a human", description: "When someone asks for a person." },
  // round 8 (B1)
  { id: "live", title: "Clients with a live project", description: "When a client (or the hired expert) of a running project writes: the message goes to the project chat and the project manager is told (Settings → When a number with a live project writes). Never a price." },
  { id: "links", title: "Website links", description: "The sign-in link to the website." },
  { id: "other", title: "Other messages", description: "Common buttons, voice notes, errors." },
  { id: "labels", title: "Words in summaries", description: "Short words used in project, proposal and job-offer summaries." },
]);

const m = (key, group, kind, label, text, options = {}) => ({ key, group, kind, label, text, vars: options.vars || [], hint: options.hint || "", optional: Boolean(options.optional) });

// prettier-ignore
const CATALOG = [
  // ------------------------------------------------------------ welcome and sign-up
  m("signup.welcome", "signup", "body", "Welcome message", "Welcome to *Catalance*! We help you get work done by trusted experts: websites, apps, AI, design and marketing.\n\nWhat would you like to do?"),
  m("signup.btn_client", "signup", "button", "Button: hire an expert", "Hire an expert"),
  m("signup.btn_expert", "signup", "button", "Button: get hired", "Get hired"),
  m("signup.ask_name", "signup", "text", "Asks for the name", "Great. What's your full name?"),
  m("signup.ask_name_suggested", "signup", "body", "Asks for the name (WhatsApp name known)", "Great. What's your full name? Tap below if it's *{suggested}*, or type your name.", { vars: ["suggested"], hint: "{suggested} is the name on their WhatsApp profile." }),
  m("signup.btn_use_name", "signup", "button", "Button: use the WhatsApp name", "Use {suggested}", { vars: ["suggested"], hint: "Cut to 20 characters by WhatsApp, so keep the words before {suggested} short." }),
  m("signup.name_invalid", "signup", "text", "Name not understood", "Please type your full name (for example: Priya Sharma)."),
  m("signup.ask_email", "signup", "body", "Asks for the email (new experts)", "Thanks! What's your email? We'll send your project updates and bills there.", { hint: "Asked to new experts at sign-up. Clients are asked after their first proposal instead. Not sent when Settings → Sign-up → Ask for email is off." }),
  m("signup.email_after", "signup", "body", "Asks a client for the email after the proposal", "Want your proposal and project updates by email too? Just type your email address.", { hint: "Sent once, after a client's first proposal is saved. Not sent when Settings → Sign-up → Ask for email is off." }),
  m("signup.email_saved", "signup", "text", "Email saved", "Thanks! Project updates will also go to {email}.", { vars: ["email"] }),
  m("signup.email_taken", "signup", "text", "Email already used by another account", "That email already has a Catalance account, so this one stays on your phone number. You can sign in on the website with your phone."),
  m("signup.email_skipped", "signup", "text", "Email skipped", "No problem. You can add your email later in your profile on the website."),
  m("signup.btn_skip_email", "signup", "button", "Button: skip the email", "Skip for now"),
  m("signup.email_invalid", "signup", "body", "Email not valid", "That doesn't look like an email. Please type it again, or skip."),
  m("signup.email_linked", "signup", "text", "Email already has an account", "(That email already has a Catalance account, so I linked this one to your phone number. You can sign in with your phone on the website.)"),
  m("signup.ready_client", "signup", "text", "Account ready (client)", "You're all set, {first_name}! Your Catalance account is ready.", { vars: ["first_name"] }),
  m("signup.client_next", "signup", "body", "What to do next (client)", "Just tell me what work you need (for example: \"a website to sell cakes for my bakery\") and I'll write your project details and find experts for you."),
  m("signup.client_seed_next", "signup", "line", "Next step when the first message described a project", "Let's turn your message into a proposal."),
  m("signup.ready_expert", "signup", "text", "Account ready (expert)", "Your Catalance account is ready, {first_name}. Now let's get you hired!", { vars: ["first_name"] }),
  m("signup.expert_profile", "signup", "body", "Asks the expert to fill in the profile", "Next, fill in your profile (your skills, past work and price) so clients can find you. Once it's approved, new job offers will come right here on WhatsApp."),
  m("signup.btn_fill_profile", "signup", "cta", "Link button: fill the profile", "Fill my profile"),
  m("signup.to_expert", "signup", "text", "A client wants to get hired too", "Sure! Let's set you up as an expert on Catalance too. Your client account and your projects stay as they are.", { hint: "Sent when a client says they want work (\"I want to get hired\", \"kaam chahiye\"). The same chat then runs the expert sign-up and adds the expert role. Settings → Sign-up → Clients can sign up as experts." }),

  // ------------------------------------------------------------ main menu
  m("menu.client", "menu", "body", "Client menu", "Hi {first_name}! I'm the Catalance assistant. Just tell me what work you need done, or pick an option:", { vars: ["first_name"] }),
  m("menu.btn_new", "menu", "button", "Button: start a project", "Start a project"),
  m("menu.btn_projects", "menu", "button", "Button: my projects", "My projects"),
  m("menu.btn_human", "menu", "button", "Button: talk to a human", "Talk to a human"),
  m("menu.client_footer", "menu", "footer", "Client menu footer", "Catalance · Hire trusted experts", { optional: true }),
  m("menu.client_footer_expert", "menu", "footer", "Client menu footer (person is also an expert)", "Type job offers to see work sent to you", { optional: true }),
  m("menu.expert", "menu", "body", "Expert menu", "Hi {first_name}! New job offers will come to you right here. Need someone for your own work? Tap *Hire an expert*.", { vars: ["first_name"] }),
  m("menu.btn_job_offers", "menu", "button", "Button: my job offers", "My job offers"),
  m("menu.btn_hire", "menu", "button", "Button: hire an expert", "Hire an expert"),
  m("menu.expert_footer", "menu", "footer", "Expert menu footer", "Catalance · Get hired · Type website to open it", { optional: true }),

  // ------------------------------------------------------------ choosing a service
  m("services.intro", "services", "body", "Service list message", "We offer {count} services. Pick one, or just tell me what you need (for example \"I need a logo for my bakery\").", { vars: ["count"] }),
  m("services.intro_more", "services", "body", "Service list message (next page)", "More services. Pick one, or just tell me what you need."),
  m("services.list_button", "services", "listButton", "List button", "Choose service"),
  m("services.list_button_more", "services", "listButton", "List button (next page)", "More services"),
  m("services.section", "services", "section", "List heading", "Services"),
  m("services.row_more", "services", "row", "List item: more services", "More services"),
  m("services.row_back", "services", "row", "List item: back to the first page", "Back to top services"),
  m("services.row_back_desc", "services", "rowDesc", "Description of \"back to the first page\"", "Website, app, AI automation, SEO and more"),
  m("services.which_after_seed", "services", "body", "Asks which service fits their message", "Got it. Which service fits best? Pick one, or type it."),
  m("services.no_match", "services", "body", "Service not understood", "I couldn't match that to a service. Please pick one from the list, or describe it in other words."),
  m("services.after_side_answer", "services", "line", "Back to the list after answering a question", "Now, which service do you need?"),

  // ------------------------------------------------------------ project questions
  m("questions.intro", "questions", "text", "Before the first question", "Great, let's plan your *{service}* project. I'll ask a few quick questions so I can find you the right experts.", { vars: ["service"] }),
  m("questions.prefilled_one", "questions", "line", "One answer taken from their message", "I've already noted 1 detail from your message."),
  m("questions.prefilled_many", "questions", "line", "Several answers taken from their message", "I've already noted {count} details from your message.", { vars: ["count"] }),
  m("questions.btn_skip", "questions", "button", "Button: skip an optional question", "Skip"),
  m("questions.optional_hint", "questions", "line", "Under an optional question", "_Optional: type your answer or tap {skip}._", { vars: ["skip"], hint: "{skip} is the Skip button's text." }),
  m("questions.list_hint", "questions", "line", "Under a question with a list of options", "Tap *{button}* to pick one, or type your answer.", { vars: ["button"], hint: "{button} is the list button's text." }),
  m("questions.list_button", "questions", "listButton", "List button for options", "Choose"),
  m("questions.list_section", "questions", "section", "List heading for options", "Options"),
  m("questions.row_skip", "questions", "row", "List item: skip this question", "Skip this question"),
  m("questions.single_hint", "questions", "line", "Under numbered options (pick one)", "_Reply with the number, or type your own answer._"),
  m("questions.multi_hint", "questions", "line", "Under numbered options (pick several)", "_Reply with one or more numbers, e.g. 1, 3, or type your own answer._"),
  m("questions.skip_hint", "questions", "line", "Under an optional question with many options", "_Type *skip* if it doesn't apply._", { hint: "The bot understands the English word skip." }),
  m("questions.back", "questions", "line", "Back to the question after answering one", "Back to the question:"),
  m("questions.old_button", "questions", "line", "An old question's button was tapped", "That button was for an earlier question. Here's the current one:"),
  m("questions.required", "questions", "line", "Tried to skip a required question", "This one is needed for your proposal."),
  m("questions.answer_please", "questions", "line", "A question asked mid-way (AI answers off)", "Please answer the question below. To ask our team something, type *agent*."),
  m("questions.pick_option", "questions", "line", "Answer not understood", "Please pick an option or type your answer."),
  m("questions.new_project", "questions", "body", "Their answer sounds like a different project", "That sounds like a new *{service}* project. Start it instead, or use your message as the answer to: _{question}_", { vars: ["service", "question"] }),
  m("questions.btn_start_new", "questions", "button", "Button: start the new project", "Start new project"),
  m("questions.btn_use_answer", "questions", "button", "Button: use it as the answer", "Use as answer"),
  m("questions.edit_pick", "questions", "body", "Which answer to change", "Which answer would you like to change?"),
  m("questions.edit_list_button", "questions", "listButton", "List button: choose the question", "Choose question"),
  m("questions.edit_section", "questions", "section", "List heading: their answers", "Your answers"),
  m("questions.edit_skipped", "questions", "rowDesc", "A skipped answer in that list", "Skipped"),
  m("questions.edit_send_new", "questions", "line", "Asks for the new answer", "Sure. Send your new answer:"),
  m("questions.welcome_back", "questions", "body", "Coming back to unfinished questions", "Welcome back! Let's continue your *{service}* project. (Type *menu* to stop.)", { vars: ["service"] }),
  m("questions.ai_edit_prompt", "questions", "text", "AI questions: after tapping Change an answer", "Sure. What would you like to change? Just tell me in your own words."),
  m("questions.ai_details_label", "questions", "label", "AI questions: their project description in the summary", "What you need", { hint: "Used when a service has no questions of its own." }),
  m("questions.ai_extra_label", "questions", "label", "AI questions: other details in the summary", "Other details", { hint: "Facts the client mentioned that no question covers, such as their city." }),

  // ------------------------------------------------------------ description, budget, timeline
  m("draft.ask_description", "draft", "body", "Asks for a description", "Got it: *{service}*. Describe what you need: goals, key features or pages, and anything you'd like to see.", { vars: ["service"] }),
  m("draft.ask_budget", "draft", "body", "Asks for the budget (old chats only)", "What's your budget? Pick a range or type an amount (for example 60000 or 1.5 lakh).", { hint: "No longer asked: the bot recommends a budget instead. Only chats started before that change can still see it." }),
  m("draft.ask_timeline", "draft", "body", "Asks for the timeline", "When do you need it delivered?"),

  // ------------------------------------------------------------ prices
  m("price.range", "price", "line", "A price range", "*{scenario}*: {range} + {gst}% GST, {time}.", { vars: ["scenario", "range", "gst", "time"], hint: "{scenario}, {range} and {time} come from the price table, e.g. \"Business website\", \"₹10,000 to ₹25,000\", \"2 to 3 weeks\"." }),
  m("price.range_no_time", "price", "line", "A price range (no time in the table)", "*{scenario}*: {range} + {gst}% GST.", { vars: ["scenario", "range", "gst"] }),
  m("price.time", "price", "line", "How long it takes", "*{scenario}*: usually {time}.", { vars: ["scenario", "time"], hint: "Sent when a client asks how long the work takes. {time} comes from the price table, e.g. \"2 to 3 weeks\"." }),
  m("price.depends", "price", "line", "After the price range", "The exact price depends on what you need. Experts confirm it in their quotes."),
  m("price.no_table", "price", "line", "A service with no price in the table", "The price for {service} depends on the work. Once your project is posted, experts send you their quotes.", { vars: ["service"] }),
  m("price.first", "price", "line", "Price range in the first reply", "Most *{scenario}* projects cost {range} + {gst}% GST (usual time: {time}). Your exact price comes with your proposal.", { vars: ["scenario", "range", "gst", "time"], hint: "Sent once, before the first question, as soon as the service is clear. {scenario}, {range} and {time} come from the price table. Turn it off in Settings → Show the price range in the first reply." }),
  m("price.first_no_time", "price", "line", "Price range in the first reply (no time in the table)", "Most *{scenario}* projects cost {range} + {gst}% GST. Your exact price comes with your proposal.", { vars: ["scenario", "range", "gst"] }),

  // ------------------------------------------------------------ review and proposal
  m("review.heading", "review", "line", "Above the summary", "Here's what I have:"),
  m("review.confirm_create", "review", "line", "Asks to create the proposal", "Shall I prepare your proposal?"),
  m("review.confirm_update", "review", "line", "Asks to update the proposal", "Shall I update the proposal?"),
  m("review.save_note", "review", "line", "What creating the proposal does", "I'll write it and save it to your Catalance account."),
  m("review.btn_create", "review", "button", "Button: create the proposal", "Prepare my proposal"),
  m("review.btn_update", "review", "button", "Button: update the proposal", "Update proposal"),
  m("review.btn_change_answer", "review", "button", "Button: change an answer", "Change an answer"),
  m("review.btn_start_over", "review", "button", "Button: start over", "Start over"),
  m("review.change_what", "review", "body", "They said no to the summary", "No problem. What would you like to change? Type it (for example \"budget 80000\"), or pick an option."),
  m("review.writing", "review", "text", "While the proposal is written", "Writing your proposal now. This can take up to a minute..."),
  m("review.ready_header", "review", "header", "Proposal card header (new)", "Proposal ready"),
  m("review.updated_header", "review", "header", "Proposal card header (changed)", "Proposal updated"),
  m("review.ready_next", "review", "line", "Proposal card: next step (no payment on WhatsApp)", "It's saved in your Catalance account. You can open it on the website, change it, or talk to our team.", { hint: "Shown when the card has no options to pick (no price for this service, or WhatsApp cannot take the payment). Experts are shown only after the 20% payment." }),
  m("review.btn_find", "review", "button", "Button: find experts", "Find experts", { hint: "Only on cards of projects that already started. Never shown before the 20% payment." }),
  m("review.btn_edit", "review", "button", "Button: edit", "Edit"),
  m("review.edit_prompt", "review", "body", "Asks what to change in a saved project", "What would you like to change in *{project}*? For example: \"budget 80000\", \"timeline 6 weeks\" or \"also add online payments\".", { vars: ["project"] }),
  m("review.budget_recommended", "review", "line", "A budget the bot recommended", "{amount} (recommended)", { vars: ["amount"], hint: "Shown in the summary when the client did not name a budget." }),
  m("review.budget_open", "review", "label", "No budget yet", "To be discussed", { hint: "The client named no budget and the price table has no price for this service." }),
  m("review.timeline_open", "review", "label", "No timeline yet", "To be discussed", { hint: "In the summary when there is no timeline, and the timeline when the client twice wrote something else at the timeline question." }),
  m("review.budget_note", "review", "line", "Under a recommended budget", "That's the budget we recommend for this work. Have a different budget in mind? Just type it (for example \"budget 15000\")."),
  m("summary.service", "review", "line", "Summary: the service and the features named", "*{service}*: {features}", { vars: ["service", "features"], hint: "The first line of the short summary (at most 4 lines). {features} is every feature the client named, comma separated." }),
  m("summary.service_only", "review", "line", "Summary: the service (no features named)", "*{service}*", { vars: ["service"] }),
  // round 8 (B3, 3.5): the price card's first line is the project's clean name, never the raw answers.
  m("summary.title", "review", "line", "Price card: the project's name (first line)", "*{title}*", { vars: ["title"], hint: "The first line of the price card. {title} is the project's name, the same as on the proposal: the business name, else the business type, with the service (for example Website Development for Smile Studio Dental). What the client asked for is listed under What's included." }),
  m("summary.price", "review", "line", "Summary: the price range", "Price: {range} + {gst}% GST", { vars: ["range", "gst"], hint: "{range} comes from the price table row of this work." }),
  m("summary.timeline", "review", "line", "Summary: the timeline", "Timeline: {timeline}", { vars: ["timeline"], hint: "The client's timeline, else the price table's usual time. Never \"To be discussed\"." }),
  m("summary.budget", "review", "line", "Summary: the budget the client named", "Your budget: {budget}", { vars: ["budget"], hint: "Only when the client named an amount themselves." }),

  // ------------------------------------------------------------ round 4 (B1): one price, Accept, then the proposal
  m("quote.price", "quote", "line", "The one price", "*{scenario}*\nYour price: *{price}* + {gst}% GST", { vars: ["price", "gst", "scenario", "time"], hint: "Under the short summary. {price} is the one price chosen from the price table row and the client's answers and budget (\"₹23,000\" or \"₹9,000 a month\"); {scenario} and {time} come from the row. The Sales flow tab can replace it." }),
  m("quote.includes", "quote", "label", "Above what the price includes", "What's included:"),
  m("quote.time", "quote", "line", "The usual time", "Usual time: {time}", { vars: ["time"], hint: "From the price table row. Left out when the summary already says the timeline." }),
  m("quote.accept_note", "quote", "line", "Asks to accept the price", "Tap *Accept* to get your proposal and the payment link.", { vars: ["price"], hint: "The last line of the price message. The Sales flow tab can replace it." }),
  m("quote.btn_accept", "quote", "button", "Button: accept the price", "Accept {price}", { vars: ["price"], hint: "{price} is the price, e.g. ₹23,000. WhatsApp cuts buttons to 20 characters." }),
  m("quote.btn_change", "quote", "button", "Button: change answers", "Change answers"),
  m("quote.budget_fit", "quote", "line", "The price fits the client's budget", "To fit your budget of {budget}, this is a smaller version of the work.", { vars: ["budget"], hint: "When the client's budget was below the usual row and a smaller row of the same service fits it." }),
  m("proposal.budget_low", "quote", "line", "The client's budget is below every price", "Your budget of {budget} is a little below what this work costs. Our lowest price for it is {price}.", { vars: ["budget", "price"], hint: "One polite line when the budget the client named is below the lowest price row of the service. The lowest row's price follows." }),
  m("quote.high", "quote", "body", "The client says the price is high", "I understand. {price} includes {includes}.\n\nA smaller start that costs less: *{smaller_scope}* for *{smaller_price}* + {gst}% GST, with {smaller_includes}.", { vars: ["price", "includes", "smaller_scope", "smaller_price", "smaller_includes", "gst"], hint: "Sent once, when the client says the price is too high at the price step (English, Hinglish or Hindi). The smaller start is the row's Basic scope and price, with its own Accept button." }),
  m("quote.no_smaller", "quote", "body", "Price is high, and nothing is smaller", "I understand. {price} includes {includes}. This is already the smallest version of this work. Tap Accept when you're ready, or talk to our team.", { vars: ["price", "includes"] }),
  m("quote.high_again", "quote", "body", "Price is high, a second time", "This is already our best price for this work. Tap Accept when you're ready, or talk to our team."),
  m("quote.stale", "quote", "line", "An older Accept button was tapped", "Your price changed with your answers. Here it is again:"),
  // round 6 (R4): an app whose phones the client never named: asked before the price (app-platform.js).
  m("quote.ask_platform", "quote", "body", "Asks Android, iPhone or both (apps)", "Android, iPhone or both? The price depends on it.", { hint: "Sent before an app's price when the client has not said which phones the app is for. The price then comes from the row of their choice (one platform, or Android + iPhone). Never asked when they already said it." }),
  m("quote.btn_android", "quote", "button", "Button: Android", "Android"),
  m("quote.btn_iphone", "quote", "button", "Button: iPhone", "iPhone"),
  m("quote.btn_both", "quote", "button", "Button: both phones", "Both"),
  // round 8 (W3): the website chat (Cata on the site) shows the same price card, then the proposal after Accept.
  m("quote.web_accept_note", "quote", "line", "Website chat: asks to accept the price", "Tap Accept to get your proposal with this price.", { vars: ["price"], hint: "The last line of the price card in the website chat (Cata). The proposal is written after Accept, with this price." }),
  m("quote.web_still", "quote", "line", "Website chat: the price after an answer", "Your price is still {price} + {gst}% GST. Tap Accept when you're ready, or talk to a human.", { vars: ["price", "gst"], hint: "In the website chat, after Cata answers a question at the price card. The Accept button follows." }),
  m("quote.web_human", "quote", "body", "Website chat: the client asks for a person", "Sure. Tap Help at the top to chat with our team on WhatsApp. Or tap Accept to get your proposal now.", { hint: "In the website chat, when the client types that they want a person at the price card." }),
  m("quote.web_retry", "quote", "line", "Website chat: the proposal could not be written", "I could not write your proposal just now. Please tap Accept again in a moment.", { hint: "In the website chat, when writing the proposal fails after Accept. The price card's buttons follow." }),
  // round 8 (B2): several services in one message, a question or a discount ask at the price, Premium.
  m("quote.multi_intro", "quote", "body", "Several services asked for at once", "You asked for {count} services: {services}. We'll price them one by one, each with its own price and Accept. First: *{first}*.", { vars: ["count", "services", "first"], hint: "Sent when one message asks for several services (\"Website, Instagram and a logo\"). The first service's questions follow; the others are offered after its Accept." }),
  m("quote.multi_budget", "quote", "line", "A total budget for several services", "Your total budget of {total} is shared between them by their usual prices.", { vars: ["total"], hint: "Under the message above when the client gave one total budget. Each service gets a share, never the whole total." }),
  m("quote.budget_share", "quote", "line", "On the price: this service's share of the budget", "Your total budget of {total} is for all {count} services. About {share} of it is for this one.", { vars: ["total", "count", "share"], hint: "On the price card of one of several services asked for together, when the client gave one total budget." }),
  m("quote.multi_next", "quote", "line", "On the price: the services that come next", "After this: {services}, each with its own price.", { vars: ["services"], hint: "On the price card of one of several services asked for together." }),
  m("quote.multi_offer", "quote", "body", "After Accept: the next service", "Next: *{service}*. Shall I work out its price now?", { vars: ["service"], hint: "Sent after the Accept of one of several services asked for together (after the payment link)." }),
  m("quote.btn_next", "quote", "button", "Button: price the next service", "Yes, next one"),
  m("quote.btn_later", "quote", "button", "Button: the next service later", "Not now"),
  m("quote.multi_later", "quote", "line", "The next service later", "Sure. Type *next* any time and I'll price *{service}*.", { vars: ["service"] }),
  m("quote.counter_no", "quote", "line", "The client asks for a lower figure than we can do", "We can't do this work for {budget}.", { vars: ["budget"], hint: "On top of the smaller start (or \"this is already the smallest version\") when the client asks for a price lower than even the smaller start." }),
  m("quote.premium", "quote", "body", "The client wants a bigger version (Premium)", "Want the bigger version? *Premium*: {premium_price} + {gst}% GST, with {premium_includes}.\n\nOr keep your current price of {price}.", { vars: ["price", "premium_price", "premium_includes", "gst"], hint: "Sent at the price when the client asks for more, bigger or the best version. {premium_price} and {premium_includes} come from the row's Premium in Admin → Sales Bot → Prices. Its own Accept button follows." }),
  m("quote.no_premium", "quote", "body", "A bigger version, and the row has no Premium", "A bigger version of this work is planned by our manager. Tap *Talk to a human* and they'll prepare it for you. Or keep your current price of {price}.", { vars: ["price"], hint: "When the client asks for more and the price row has no Premium price." }),
  m("quote.ask_team", "quote", "line", "A question at the price the bot can't answer", "Our team can answer that. Tap *Talk to a human*, or see your price below.", { hint: "On top of the price card again when a question at the price has no answer in the team's knowledge (or the AI is off)." }),
  m("quote.budget_noted", "quote", "line", "The AI noted a budget (instead of agreeing to it)", "Noted. I'll check it against our prices and show you the price that fits.", { hint: "Replaces an AI sentence like \"we can work with that\": only the price shows whether a budget fits." }),
  m("proposal.ready_line", "quote", "line", "The proposal is ready", "Your proposal *{project}* is ready and saved in your Catalance account.", { vars: ["project"], hint: "Sent after Accept, with the payment message. The Sales flow tab can replace it." }),
  m("proposal.btn_view", "quote", "button", "Button: view the proposal", "View proposal"),
  m("proposal.md_price_heading", "quote", "label", "Website proposal: price heading", "Price", { hint: "The heading of the price on the proposal page on the website (English)." }),
  m("pay.accepted", "quote", "body", "With the payment link (one price)", "Your price: *{price}* + {gst}% GST.\nTo start, pay the {percent}% advance: *{advance}* (with GST).\n\nOnce you pay the {percent}% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within 48 hours, you get a full refund.", { vars: ["price", "gst", "advance", "percent"], hint: "Sent above the payment link after Accept. {percent} and {advance} come from the project's payment plan (Admin → Services → Payment plan): the first part and the amount the link charges, with GST. Keep the 48-hour sentence: it is the written refund promise." }),

  // ------------------------------------------------------------ proposal options
  m("proposal.options_intro", "proposal", "line", "Above the two options", "*{scenario}* ({time}). Two ways to start:", { vars: ["scenario", "time"], hint: "{scenario} and {time} come from the price table, e.g. \"Business website\" and \"2 to 3 weeks\". Empty brackets are left out." }),
  m("proposal.option_recommended", "proposal", "line", "The Recommended option", "*Recommended: {price}* + {gst}% GST\n{includes}", { vars: ["price", "gst", "includes"], hint: "{price} is the Recommended price (\"₹23,000\" or \"₹9,000 a month\"); {includes} is what it includes, one • line each." }),
  m("proposal.option_basic", "proposal", "line", "The smaller option", "*Smaller start: {price}* + {gst}% GST\n{includes}", { vars: ["price", "gst", "includes"], hint: "{price} is the Basic price; {includes} is what it includes, one • line each." }),
  m("proposal.plan", "proposal", "line", "The payment plan", "Pay in parts, each + 18% GST: {plan}.", { vars: ["plan"], hint: "{plan} is the payment plan of the project's service (Admin → Services → Payment plan), e.g. \"20% to start, 40% after the design is approved and 40% before going live\". Keep {plan} so every service says its own plan; the proposal on the website uses the same words." }),
  m("proposal.rounds_limited", "proposal", "line", "Change rounds (with a limit)", "Up to {rounds} rounds of changes in each phase, free.", { vars: ["rounds"], hint: "Used instead of \"Change rounds\" only when Admin → AI PM Control → Rules → \"Change rounds included in each part\" has a number (not No limit). {rounds} is that number." }),
  m("proposal.rounds", "proposal", "line", "Change rounds", "Free changes in each phase until you approve it.", { vars: ["rounds"], hint: "Round 4: changes have no limit by default (Admin → AI PM Control → Rules → \"Change rounds included in each part\": No limit), so the built-in text has no number. {rounds} is that rule's number; with No limit it reads \"unlimited\"." }),
  m("proposal.pm", "proposal", "line", "Project manager", "Your own project manager keeps the work on track and sends you daily updates."),
  m("proposal.refund", "proposal", "line", "The 48-hour refund", "Once you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within 48 hours, you get a full refund.", { hint: "The only refund promise (the business documents). Any other refund question is answered with the website's Refund Policy page." }),
  m("proposal.refund_policy", "proposal", "line", "Any other refund question", "For anything else, our Refund Policy applies: {link}", { vars: ["link"], hint: "Said after the 48-hour sentence when a client asks about any other refund. {link} is the website's Refund Policy page." }),
  m("proposal.md_heading", "proposal", "label", "Website proposal: options heading", "Options", { hint: "The heading of the options on the proposal page on the website (English)." }),
  m("proposal.md_plan_label", "proposal", "label", "Website proposal: payment plan label", "Payment plan", { hint: "Before the payment plan on the proposal page on the website (English)." }),
  m("proposal.pick", "proposal", "body", "Asks to pick an option", "Pick an option to get the 20% payment link. Want to change something? Type *edit*.", { hint: "The bot understands the English word edit (it opens the change step)." }),
  m("proposal.btn_recommended", "proposal", "button", "Button: the Recommended option", "Go with {price}", { vars: ["price"], hint: "{price} is the Recommended price, e.g. ₹23,000. WhatsApp cuts buttons to 20 characters." }),
  m("proposal.btn_basic", "proposal", "button", "Button: the smaller option", "Smaller start"),
  m("proposal.label_recommended", "proposal", "label", "Name of the Recommended option", "Recommended", { hint: "Used in the payment message: \"You chose Recommended\"." }),
  m("proposal.label_basic", "proposal", "label", "Name of the smaller option", "Smaller start"),

  // ------------------------------------------------------------ payment step
  m("pay.intro", "pay", "body", "With the 20% payment link", "You chose *{option}*: {price} + {gst}% GST.\nTo start, pay the 20% advance: *{advance}* (with GST).\n\nOnce you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within 48 hours, you get a full refund.", { vars: ["option", "price", "gst", "advance"], hint: "Sent above the payment link. {advance} is 20% of the price plus GST on it, the amount the link charges. Keep the 48-hour sentence: it is the written refund promise." }),
  m("pay.preview", "pay", "line", "Preview only: where the link goes", "(Preview) The 20% payment link is sent here.", { hint: "Shown only in the admin preview, which never sends a real payment link." }),
  // ------------------------------------------------------------ round 8 (B4): clients outside India
  m("intl.amount", "international", "line", "A price in the client's currency", "{local} ({inr})", { vars: ["local", "inr"], hint: "Every rupee price a client outside India sees (the price, the advance, a range): {local} is the amount in their currency at your rate, {inr} the rupee amount they pay. Only when their currency has a rate." }),
  m("intl.rate_note", "international", "line", "First price in their currency: the rate note", "Prices in {currency} use our rate. You pay in Indian rupees (₹).", { vars: ["currency"], hint: "Added once per chat, under the first message that shows their currency." }),
  m("intl.pay_note_card", "international", "line", "Under the payment link: international cards on", "You pay in Indian rupees (₹). International cards work, and your bank converts the amount.", { hint: "When \"International cards are on in Razorpay\" is on." }),
  m("intl.pay_note_help", "international", "line", "Under the payment link: international cards off", "You pay in Indian rupees (₹). If your card does not work, reply *human* and our team will help you pay.", { hint: "When \"International cards are on in Razorpay\" is off." }),
  m("intl.no_gst", "international", "line", "No GST note", "No GST: export of services.", { hint: "Replaces the GST words for a client outside India while \"No GST for clients outside India\" is on." }),
  m("intl.answer_currency", "international", "body", "Answer: can I pay in my currency? (rate set)", "Yes. I show your price in {currency} at our rate: 1 {currency} = {rate}. The payment itself is in Indian rupees (₹), and your bank converts it.", { vars: ["currency", "rate"], hint: "{currency} is the currency they asked about, {rate} your rate for it (e.g. ₹22.7)." }),
  m("intl.answer_currency_inr", "international", "body", "Answer: can I pay in my currency? (no rate)", "Our prices and payments are in Indian rupees (₹). When you pay, your bank converts the amount to {currency}.", { vars: ["currency"], hint: "When their currency has no rate." }),
  m("intl.answer_card_on", "international", "body", "Answer: can I pay by international card? (on)", "Yes, you can pay by international card. The amount is charged in Indian rupees (₹), and your bank converts it."),
  m("intl.answer_card_off", "international", "body", "Answer: can I pay by international card? (off)", "International cards are not switched on for online payment yet. Tap the button below to talk to our team, and they will help you pay.", { hint: "Sent with a Talk to a human button." }),
  m("intl.answer_gst", "international", "body", "Answer: is there GST? (client outside India, no GST)", "No GST is added for clients outside India. It is an export of services."),
  m("intl.your_currency", "international", "label", "Words for an unknown currency", "your currency"),
  m("intl.receipt_no_gst", "international", "line", "Receipt email: the amount without GST", "{base} ({pct}% of the price). No GST: export of services.", { vars: ["base", "pct"], hint: "The receipt line of a payment made without GST." }),

  m("pay.website", "pay", "body", "Payment on the website instead", "Your proposal *{project}* is saved. To pay the 20% advance and continue, open it on the website, or talk to our team.", { vars: ["project"], hint: "When WhatsApp cannot take the payment (the Sales Bot is off, or this number already has a paid project in progress)." }),

  // ------------------------------------------------------------ finding experts
  m("experts.none", "experts", "body", "No match found", "I couldn't find a strong match for *{project}* right now. Our team can hand-pick experts for you, or you can look on the website.", { vars: ["project"] }),
  m("experts.btn_ask_team", "experts", "button", "Button: ask the team", "Ask the team"),
  m("experts.btn_browse", "experts", "button", "Button: browse the website", "Browse website"),
  m("experts.list_header", "experts", "header", "Match list header", "Top matches", { optional: true }),
  m("experts.found_one", "experts", "body", "One match found", "I found 1 freelancer for *{project}*. Tap one to see the profile and send your proposal.", { vars: ["project"] }),
  m("experts.found_many", "experts", "body", "Several matches found", "I found {count} freelancers for *{project}*. Tap one to see the profile and send your proposal.", { vars: ["count", "project"] }),
  m("experts.list_button", "experts", "listButton", "List button", "View experts"),
  m("experts.list_section", "experts", "section", "List heading", "Best matches"),
  m("experts.list_footer", "experts", "footer", "Match list footer", "Ranked by Catalance matching", { optional: true }),
  m("experts.row_score", "experts", "line", "Match score in the list", "{score}% match", { vars: ["score"], hint: "Shown only when Settings → Experts → Show match score is on." }),
  m("experts.agency_tag", "experts", "label", "After an agency's name", "(Agency)"),
  m("experts.card_rating", "experts", "line", "Expert card: rating", "Rating {rating}/5", { vars: ["rating"] }),
  m("experts.card_experience", "experts", "line", "Expert card: experience", "{experience} experience", { vars: ["experience"] }),
  m("experts.card_score", "experts", "line", "Expert card: match score", "Match: {score}%", { vars: ["score"] }),
  m("experts.card_skills", "experts", "line", "Expert card: skills", "Skills: {skills}", { vars: ["skills"] }),
  m("experts.card_rate", "experts", "line", "Expert card: rate", "Rate: {rate}", { vars: ["rate"] }),
  m("experts.card_why", "experts", "line", "Expert card: why this expert", "Why: {reason}", { vars: ["reason"] }),
  m("experts.btn_send", "experts", "button", "Button: send the proposal", "Send proposal"),
  m("experts.btn_profile", "experts", "button", "Button: view the profile", "View profile"),
  m("experts.btn_back", "experts", "button", "Button: back to the list", "Back to list"),
  m("experts.sent", "experts", "body", "Proposal sent", "Done! Your proposal was sent to *{expert}*. I'll message you here as soon as they respond.", { vars: ["expert"] }),
  m("experts.btn_invite_another", "experts", "button", "Button: invite another", "Invite another"),
  m("experts.btn_project_status", "experts", "button", "Button: project status", "Project status"),
  m("experts.profile_body", "experts", "body", "Link to the expert's profile", "Here's the full profile with portfolio and reviews."),
  m("experts.profile_site", "experts", "body", "Link to the proposal page (no public profile)", "See this freelancer's full profile alongside your proposal on Catalance."),
  m("experts.no_project", "experts", "text", "No project to find experts for", "No project found. Create a proposal first."),

  // ------------------------------------------------------------ my projects
  m("projects.none", "projects", "body", "No projects yet", "You don't have any projects yet. Want to start one?"),
  m("projects.list_body", "projects", "body", "Project list message", "Your projects. Tap one to see its status and proposals."),
  m("projects.list_button", "projects", "listButton", "List button", "View projects"),
  m("projects.list_section", "projects", "section", "List heading", "Projects"),
  m("projects.row_proposals", "projects", "line", "Number of proposals in the list", "{count} proposals", { vars: ["count"] }),
  m("projects.not_found", "projects", "text", "Project not found", "I couldn't find that project in your account."),
  m("projects.proposals_heading", "projects", "label", "Project card: proposals heading", "Proposals:"),
  m("projects.no_proposals", "projects", "line", "Project card: no proposals yet", "No proposals sent yet."),

  // ------------------------------------------------------------ expert side
  m("expert_side.hire_offer", "expert_side", "body", "An expert seems to want to hire", "Want to hire an expert for your own work? I'll ask a few quick questions, write up your project and help you send it to the right experts."),
  m("expert_side.btn_yes_hire", "expert_side", "button", "Button: yes, hire", "Yes, hire expert"),
  m("expert_side.hiring_on", "expert_side", "text", "Switched to hiring", "Hiring mode is on. I'll ask about your project, write it up and help you send it to experts. Type *job offers* anytime to go back to work sent to you."),
  m("expert_side.mode_on", "expert_side", "body", "Switched back to getting hired", "Get-hired mode is on. Here are your options. Type *hire* anytime to post your own project."),
  m("expert_side.invite_header", "expert_side", "header", "New invite header", "New project invite", { optional: true }),
  m("expert_side.invite_intro", "expert_side", "line", "New invite first line", "Hi {first_name}, {client} invited you to a project on Catalance.", { vars: ["first_name", "client"] }),
  m("expert_side.btn_accept", "expert_side", "button", "Button: accept", "Accept"),
  m("expert_side.btn_decline", "expert_side", "button", "Button: decline", "Decline"),
  m("expert_side.btn_details", "expert_side", "button", "Button: view details", "View details"),
  m("expert_side.not_found", "expert_side", "text", "Job offer not found", "I couldn't find that proposal for your account."),
  m("expert_side.declined", "expert_side", "body", "Declined", "Declined. Thanks for letting the client know."),
  m("expert_side.accepted_quote", "expert_side", "body", "Accepted, quote sent", "Accepted! Your quote of {amount} for *{project}* was sent to the client. I'll tell you here when they hire you.", { vars: ["amount", "project"] }),
  m("expert_side.accepted", "expert_side", "body", "Accepted, on the project", "You're on *{project}*! The client has been notified.", { vars: ["project"] }),
  m("expert_side.btn_open_project", "expert_side", "button", "Button: open the project", "Open project"),
  m("expert_side.decline_ask", "expert_side", "body", "Asks why they decline", "Sorry this one isn't a fit. Why are you declining? (It helps the client and our matching.)"),
  m("expert_side.decline_list_button", "expert_side", "listButton", "List button: choose a reason", "Choose reason"),
  m("expert_side.decline_section", "expert_side", "section", "List heading: reasons", "Reasons"),
  m("expert_side.reason.budget_not_fit.title", "expert_side", "row", "Reason 1", "Budget too low"),
  m("expert_side.reason.budget_not_fit.desc", "expert_side", "rowDesc", "Reason 1 description", "Budget does not fit the project scope", { optional: true }),
  m("expert_side.reason.timeline_unrealistic.title", "expert_side", "row", "Reason 2", "Timeline too short"),
  m("expert_side.reason.timeline_unrealistic.desc", "expert_side", "rowDesc", "Reason 2 description", "Timeline is not realistic", { optional: true }),
  m("expert_side.reason.scope_unclear.title", "expert_side", "row", "Reason 3", "Scope unclear"),
  m("expert_side.reason.scope_unclear.desc", "expert_side", "rowDesc", "Reason 3 description", "Project requirements are unclear", { optional: true }),
  m("expert_side.reason.skill_mismatch.title", "expert_side", "row", "Reason 4", "Not my skill"),
  m("expert_side.reason.skill_mismatch.desc", "expert_side", "rowDesc", "Reason 4 description", "Project is outside my current expertise", { optional: true }),
  m("expert_side.reason.workload_capacity.title", "expert_side", "row", "Reason 5", "No capacity now"),
  m("expert_side.reason.workload_capacity.desc", "expert_side", "rowDesc", "Reason 5 description", "I do not have capacity right now", { optional: true }),
  m("expert_side.no_offers", "expert_side", "body", "No job offers", "No open invites right now. I'll message you here as soon as a client invites you."),
  m("expert_side.btn_open_account", "expert_side", "button", "Button: open my account", "Open my account"),
  m("expert_side.offers_body", "expert_side", "body", "Job offer list message", "Your proposals. Tap one for details."),
  m("expert_side.offers_button", "expert_side", "listButton", "List button", "View job offers"),
  m("expert_side.offers_section", "expert_side", "section", "List heading", "Proposals"),

  // ------------------------------------------------------------ updates to clients
  m("updates.declined", "updates", "body", "Expert declined", "{expert} declined your proposal for *{project}*. Want me to show you other experts?", { vars: ["expert", "project"] }),
  m("updates.quoted", "updates", "body", "Expert accepted and sent a quote", "Good news! {expert} accepted your proposal for *{project}* and sent a quote. Review it and hire on the website.", { vars: ["expert", "project"] }),
  m("updates.accepted", "updates", "body", "Expert accepted", "{expert} accepted your proposal for *{project}*. Open the website to complete the next step.", { vars: ["expert", "project"] }),
  m("updates.btn_review_hire", "updates", "button", "Button: review and hire", "Review & hire"),

  // ------------------------------------------------------------ talk to a human
  m("team.handoff", "team", "text", "Team asked to join", "I've asked the Catalance team to join this chat. A team member will reply here shortly (Monday to Saturday, 10am to 7pm). You can keep typing your question meanwhile.", { hint: "Put your real working hours here." }),

  // ------------------------------------------------------------ website links
  m("links.body", "links", "body", "Sign-in link message", "Tap below to continue on Catalance. You will be signed in automatically (link valid for 15 minutes)."),
  m("links.button", "links", "cta", "Link button", "Open Catalance"),
  m("links.btn_open_website", "links", "button", "Button: open the website", "Open website"),

  // ------------------------------------------------------------ other
  m("other.btn_menu", "other", "button", "Button: menu", "Menu"),
  m("other.btn_cancel", "other", "button", "Button: cancel", "Cancel"),
  m("other.btn_talk_team", "other", "button", "Button: talk to a human", "Talk to a human"),
  m("other.media", "other", "text", "Voice note or file received", "I can't listen to voice notes or open files here yet. Please type your answer."),
  m("other.pick_option", "other", "line", "After the voice-note message", "Or pick an option:"),
  m("other.no_ai", "other", "body", "A question the bot cannot answer (AI off)", "I can't look that up right now, but our team can answer it. Tap *Talk to a human*, or start a project:"),
  m("other.error", "other", "line", "Something went wrong", "Something went wrong on our side. Please try again in a moment."),
  m("other.which_project", "other", "body", "Which project an update is for", "Which project is this update for?", { hint: "When a client with more than one project sends an update for the project manager: the projects follow as buttons." }),
  // ------------------------------------------------------------ round 8 (B1): a number with a live project
  m("live.noted", "live", "body", "Message added to the project chat", "Thanks, I've added your message to the chat of *{project}*. Your project manager will reply to you soon.", { vars: ["project"], hint: "Sent when a client or expert of a running project writes (Settings → Send the message to the project chat is on). Buttons: Talk to a human and Open project." }),
  m("live.told", "live", "body", "Project manager told (chat off)", "Thanks, I've told your project manager about your message on *{project}*. They will reply to you soon.", { vars: ["project"], hint: "Used when Send the message to the project chat is off and Email the project manager is on." }),
  m("live.off", "live", "body", "Both switches off", "Thanks. For *{project}*, please write in the project chat on Catalance, or tap Talk to a human.", { vars: ["project"], hint: "Used when both switches in Settings → When a number with a live project writes are off." }),
  m("live.pick", "live", "body", "Which project the message is about", "Which project is this about?", { hint: "A client with more than one running project: the projects follow as buttons." }),
  m("live.ask_new", "live", "body", "About the project or a new one (one project)", "Is this about your project *{project}*, or is it a new project?", { vars: ["project"], hint: "A client with a running project asks for a service: they choose before anything else is sent." }),
  m("live.ask_new_many", "live", "body", "About a project or a new one (several)", "Is this about one of your projects, or is it a new project?"),
  m("live.btn_about", "live", "button", "Button: about my project", "About my project"),
  m("live.btn_new", "live", "button", "Button: new project", "New project"),
  m("live.btn_open", "live", "button", "Button: open the project", "Open project"),
  m("live.open_body", "live", "body", "Above the project link", "Open *{project}* on Catalance:", { vars: ["project"] }),
  m("live.gone", "live", "body", "The project is no longer running", "That project is not open here any more. Please write in the project chat on Catalance, or tap Talk to a human."),
  m("live.type_again", "live", "line", "The message to send was lost", "Please type your message again."),
  // round 8 (B1), senior's 2 Jan list 2.6: a new request while a price waits starts a new quote; the old one stays.
  m("newquote.saved", "quote", "line", "A new request while a price waits", "Your price for *{service}* ({price}) is saved. You can still tap Accept on it above.", { vars: ["service", "price"], hint: "Sent when a client asks for a different service while a price with Accept is waiting. The new quote starts right after; the old Accept button still works." }),
  m("other.retry", "other", "body", "Error message (with a Retry button)", "Something went wrong. Tap Retry and I'll try again.", { hint: "Retry handles their last message again, once, within 15 minutes." }),
  m("other.btn_retry", "other", "button", "Button: retry", "Retry"),
  m("other.retry_failed", "other", "body", "Error message after Retry failed too", "Sorry, that didn't work again. Tap *Talk to a human* and our team will help, or type *menu* to start again."),
  m("other.opted_out", "other", "text", "They sent STOP", "Done, we won't send you any more messages. You can still message us any time. Send START to get updates again.", { hint: "Sent when someone sends STOP. Follow-ups and automatic messages stop for good; if they write to us later the bot still answers. START turns updates back on (keep the word START in English)." }),

  // ------------------------------------------------------------ words in summaries
  m("labels.your_project", "labels", "label", "A project without a title", "Your project"),
  m("labels.service", "labels", "label", "Service", "Service"),
  m("labels.no_service", "labels", "label", "No service picked yet", "Not chosen yet"),
  m("labels.project_title", "labels", "label", "Project name with a business name", "{service} for {business}", { vars: ["service", "business"], hint: "The project's name when the client gave their business name, for example Website for Sweet Crumbs. In English: it is the project's name on the website." }),
  // round 6 (R5): no business name → the business type and the service, never the client's first message.
  m("labels.project_title_type", "labels", "label", "Project name without a business name", "{business}: {service}", { vars: ["business", "service"], hint: "The project's name when the client gave no business name: their business type and the service, for example Gym: Social Media Marketing. Never their first message or budget. In English: it is the project's name on the website." }),
  m("labels.budget", "labels", "label", "Budget", "Budget"),
  m("labels.timeline", "labels", "label", "Timeline", "Timeline"),
  m("labels.features", "labels", "label", "Features", "Features"),
  m("labels.per_month", "labels", "label", "After a monthly amount", "a month"),
  m("labels.status", "labels", "label", "Status", "Status"),
  m("labels.payout", "labels", "label", "Expert's payout", "Your payout"),
  m("labels.client", "labels", "label", "Client", "Client"),
  m("labels.a_client", "labels", "label", "A client without a name", "a client"),
  m("labels.freelancer", "labels", "label", "An expert without a name", "Freelancer"),
  m("labels.the_freelancer", "labels", "label", "An expert without a name (start of a sentence)", "The freelancer"),
  m("labels.project", "labels", "label", "A project without a title (job offers)", "Project"),

  // ------------------------------------------------------------ Sales Bot texts (sales/sales-messages.js)
  ...SALES_MESSAGES.map((entry) => m(entry.key, entry.group, entry.kind, entry.label, entry.text, entry)),
];

const BY_KEY = new Map(CATALOG.map((entry) => [entry.key, entry]));

export const messageKeys = () => CATALOG.map((entry) => entry.key);
export const getMessageEntry = (key) => BY_KEY.get(key) || null;
export const defaultText = (key) => BY_KEY.get(key)?.text ?? "";

// The team's own text of a message in another language: content.messages["hinglish:<key>"].
export const TEXT_LANGUAGES = Object.freeze(["hinglish", "hi"]);
const LANGUAGE_KEY_RE = /^(hinglish|hi):(.+)$/;
/** "hinglish:menu.btn_new" → { lang: "hinglish", key: "menu.btn_new" }; a plain key → { lang: "en", key }. */
export const splitLanguageKey = (raw) => {
  const match = LANGUAGE_KEY_RE.exec(String(raw ?? ""));
  return match ? { lang: match[1], key: match[2] } : { lang: "en", key: String(raw ?? "") };
};
export const languageKey = (lang, key) => (TEXT_LANGUAGES.includes(lang) ? `${lang}:${key}` : key);

/**
 * The catalog for the admin page: every message with its built-in text, limit and placeholders, and
 * its built-in Hinglish and Hindi texts ("" when it has none: the English text is then used).
 */
export const messageCatalog = () =>
  CATALOG.map((entry) => ({
    ...entry,
    vars: [...entry.vars],
    max: KIND_LIMITS[entry.kind],
    kindName: KIND_NAMES[entry.kind],
    hinglish: ALL_TRANSLATIONS.hinglish?.[entry.key] || "",
    hi: ALL_TRANSLATIONS.hi?.[entry.key] || "",
  }));

const PLACEHOLDER_RE = /\{([^{}\s]{1,40})\}/g;

/** Fills {name} placeholders. Unknown ones stay as written (validation stops them being saved). */
export const fillPlaceholders = (template, vars = {}) =>
  String(template ?? "").replace(PLACEHOLDER_RE, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match
  );

export const MESSAGE_LANGUAGES = Object.freeze(["en", "hinglish", "hi"]);

// Built-in Hindi and Hinglish texts: the question bot's (messages-i18n.js) plus the Sales Bot's.
const ALL_TRANSLATIONS = Object.freeze(
  Object.fromEntries(Object.keys(TRANSLATIONS).map((lang) => [lang, Object.freeze({ ...(SALES_TRANSLATIONS[lang] || {}), ...TRANSLATIONS[lang] })]))
);

/**
 * t(key, vars) in the chat's language. English: the admin's text when they changed it, else the
 * built-in one. Hinglish / Hindi: the admin's own text in that language ("hinglish:<key>"), else the
 * built-in translation, else the admin's English text, else the built-in English. An optional text the
 * admin emptied (a footer) stays hidden in every language unless they wrote one for that language.
 */
export const createTexts = (overrides = {}, lang = "en") => {
  const own = overrides && typeof overrides === "object" ? overrides : {};
  const translated = lang !== "en" && ALL_TRANSLATIONS[lang] ? ALL_TRANSLATIONS[lang] : {};
  const has = (source, key) => Object.prototype.hasOwnProperty.call(source, key);
  const ownText = (key) => (has(own, key) && typeof own[key] === "string" ? own[key] : null);
  return (key, vars = {}) => {
    let template = null;
    if (lang !== "en") {
      const local = ownText(languageKey(lang, key));
      if (local !== null && (local.trim() || BY_KEY.get(key)?.optional)) template = local;
      else if (ownText(key) === "" && BY_KEY.get(key)?.optional) template = "";
      else if (has(translated, key)) template = translated[key];
    }
    if (template === null) template = ownText(key) ?? (BY_KEY.has(key) ? BY_KEY.get(key).text : key);
    // Round 4 (C2): a change-rounds limit switched on → the text with the number ("proposal.rounds_limited").
    if (key === "proposal.rounds" && vars && Number.isInteger(Number(vars.rounds)) && Number(vars.rounds) > 0) return createTexts(overrides, lang)("proposal.rounds_limited", vars);
    // {rounds} with "No limit" (0) reads "unlimited" (change-rounds.js roundsVar).
    if (vars && Object.prototype.hasOwnProperty.call(vars, "rounds") && !(Number(vars.rounds) > 0)) {
      return fillPlaceholders(template, { ...vars, rounds: lang === "hi" ? "असीमित" : "unlimited" });
    }
    // round 8 (B1): "₹1 lakh+ + 18% GST" never goes out (plain-words.js singleGstPlus).
    return singleGstPlus(fillPlaceholders(template, vars), lang);
  };
};

const cleanText = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const varList = (vars) => (vars.length ? vars.map((name) => `{${name}}`).join(", ") : "");

/**
 * Keeps only real changes: unknown keys are dropped, a text equal to the built-in one is not stored,
 * an empty text means "use the built-in one" (except optional texts such as footers, where empty
 * hides it). → { value: { key: text }, errors: [plain sentences] }
 */
export const validateMessages = (input) => {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const value = {};
  const errors = [];
  for (const [key, raw] of Object.entries(source)) {
    // "hinglish:<key>" / "hi:<key>": the team's own text in that language (same rules as the English one).
    const { lang, key: baseKey } = splitLanguageKey(key);
    const entry = BY_KEY.get(baseKey);
    if (!entry || (typeof raw !== "string" && typeof raw !== "number")) continue;
    const builtIn = lang === "en" ? entry.text : ALL_TRANSLATIONS[lang]?.[baseKey] || "";
    let text = cleanText(raw);
    if (!text) {
      if (entry.optional) value[key] = "";
      continue;
    }
    if (text === builtIn) continue;
    const max = KIND_LIMITS[entry.kind];
    const name = lang === "en" ? `"${entry.label}"` : `"${entry.label}" (${lang === "hi" ? "Hindi" : "Hinglish"})`;
    if (["button", "cta", "listButton", "section", "row", "rowDesc", "header", "footer", "label"].includes(entry.kind) && text.includes("\n")) {
      errors.push(`${name}: must be one line.`);
      text = text.replace(/\s*\n\s*/g, " ");
    }
    if (text.length > max) {
      errors.push(`${name} is ${text.length} characters; WhatsApp allows ${max} here.`);
      text = text.slice(0, max);
    }
    const unknown = [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((match) => match[1]).filter((placeholder) => !entry.vars.includes(placeholder)))];
    if (unknown.length) {
      const allowed = varList(entry.vars);
      errors.push(
        `${name}: ${unknown.map((placeholder) => `{${placeholder}}`).join(", ")} ${unknown.length === 1 ? "is" : "are"} not filled in here. ${
          allowed ? `You can use ${allowed}.` : "This text has no placeholders."
        }`
      );
    }
    value[key] = text;
  }
  return { value, errors };
};
