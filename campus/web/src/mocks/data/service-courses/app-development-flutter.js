/** App Development: Ship an Android and iOS App with Flutter — Learn & Earn course for the Catalance "App Development" service (app_development). */
export default {
  serviceKey: "app_development",
  slug: "app-development-flutter",
  title: "App Development: Ship an Android and iOS App with Flutter",
  subtitle: "One codebase, two stores: screens, state, Firebase, Razorpay and a real release",
  description:
    "Learn how freelance app developers deliver business, consumer and marketplace apps with Flutter. You will build screens and navigation, manage state, add Firebase sign-in and a live database, accept payments with Razorpay and send push notifications. The course ends with signing, testing and publishing to the Play Store and App Store, plus handing the app over to the client.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#0EA5E9", to: "#2563EB", pattern: "dots" },
  mentorId: "m_7",
  durationDays: 30,
  outcome: "Build and release a Flutter app with sign-in, live data, payments and push notifications.",
  whoFor: "Learners who know basic programming and want to build Android and iOS apps for clients.",
  skills: ["Dart", "Flutter Widgets", "Navigation", "State Management", "Firebase Auth & Firestore", "Razorpay", "Push Notifications", "Play Store Release"],
  whatYouBuild: [
    "An app scope that picks the right app type and features for a client",
    "A multi-screen Flutter app with clean navigation and state",
    "Phone OTP sign-in and a live Firestore order list",
    "A Razorpay checkout and order confirmation push notification",
    "A signed release build with store listing assets",
  ],
  requirements: [
    "A laptop with 8GB RAM or more and Flutter SDK installed",
    "An Android phone or emulator (a Mac is needed only for iOS builds)",
    "Basic programming knowledge in any language",
  ],
  modules: [
    {
      title: "Planning a Client App",
      lessons: [
        {
          title: "Business, consumer and marketplace apps",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- Business/internal apps serve a company's staff: field sales, delivery, attendance.
- Consumer apps serve the public: ordering, booking, content; they need polish and store reviews.
- Marketplace apps have multiple user types (buyers, sellers, admin) and cost much more to build.
- Flutter gives you Android and iOS from one codebase, which is why clients ask for it.
- Clarify platforms early: Android only, iOS only, or both changes cost and timeline.

## Transcript
Namaste, I'm Kiran Patil. I've shipped more than 30 Flutter apps, from a delivery app for a Nashik dairy to a booking app for a chain of Pune salons. And every project started with the same question: what kind of app is this?

A business app for ten delivery boys doesn't need fancy animations. It needs to work on a ₹8,000 Android phone with bad network. A consumer app for a salon needs to look premium, because people judge it in five seconds. A marketplace with sellers and buyers is two apps in one, and you must price it that way.

In this course we build "Doodhwala", a milk subscription app: customers sign in, choose a plan, pay with Razorpay and get notified when the delivery is done. Real features clients ask for every week.`,
        },
        {
          title: "Scoping screens, features and the backend",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## List screens before features

Sketch every screen on paper. For Doodhwala:
1. Splash and onboarding
2. Phone login with OTP
3. Plans (cow milk 500ml, buffalo milk 1L, curd add-on)
4. Checkout (Razorpay)
5. My subscription (pause tomorrow, change quantity)
6. Order history
7. Profile and address

Seven screens. Each screen gets an estimate.

## Backend options
| Option | Good for |
|---|---|
| Firebase (Auth, Firestore, Functions) | Fast MVPs, real-time data, small teams |
| Supabase | SQL data, row-level security |
| Custom Node API | Complex business rules, existing systems |

For most first client apps, Firebase is the fastest path and has a free tier.

## Features that change the price
- Payments and refunds
- Real-time tracking (maps, location every few seconds)
- Chat between users
- Admin panel (often a separate web app)
- Multi-language (Hindi, Marathi)

## Platform costs the client pays
- Google Play developer account: one-time US$25
- Apple Developer Program: US$99 per year
- Firebase: free tier, then pay as you grow

> **Tip:** Ask the client to create the store accounts in their company's name. Publishing under your personal account causes huge problems when they move to another developer.

## Write the scope
Screens, features, backend, platforms, what's out of scope, and who provides the content (logo, plan prices, photos).`,
        },
        {
          title: "Check: app planning",
          type: "QUIZ",
          durationMinutes: 5,
          content: "Make the planning calls clients expect from you.",
          quiz: {
            questions: [
              {
                prompt: "A dairy wants an app for 12 delivery staff on budget Android phones. What matters most?",
                options: ["Complex animations", "Reliability on low-end phones and weak network", "An iOS-only release", "A dark mode toggle"],
                correct: 1,
                explanation: "Internal business apps must work reliably for the actual devices and conditions staff have.",
              },
              {
                prompt: "Whose account should the app be published under?",
                options: ["The freelancer's personal account", "The client's company developer account", "Any friend's account", "It doesn't matter"],
                correct: 1,
                explanation: "The app belongs to the client. Publishing under their account avoids transfer problems later.",
              },
              {
                prompt: "A client adds 'chat between buyers and sellers' after you quoted. What is it?",
                options: ["A tiny change", "A significant new feature that needs its own estimate", "Already included in Flutter", "Free with Firebase"],
                correct: 1,
                explanation: "Chat brings data modelling, real-time updates, notifications and moderation. Quote it separately.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Flutter Fundamentals",
      lessons: [
        {
          title: "Widgets and layout: building the plans screen",
          type: "ARTICLE",
          durationMinutes: 13,
          content: `## Everything is a widget

A Flutter screen is a tree of widgets. Layout widgets (Column, Row, Padding) arrange content widgets (Text, Image, ElevatedButton).

## The plans screen
\`\`\`dart
class PlansScreen extends StatelessWidget {
  const PlansScreen({super.key, required this.plans});
  final List<Plan> plans;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Choose your plan')),
      body: ListView.separated(
        padding: const EdgeInsets.all(16),
        itemCount: plans.length,
        separatorBuilder: (_, __) => const SizedBox(height: 12),
        itemBuilder: (context, i) => PlanCard(plan: plans[i]),
      ),
    );
  }
}
\`\`\`

## Reusable components
Make a \`PlanCard\` widget once and reuse it. Keep colours and text styles in a \`ThemeData\` so a brand change takes one edit, not fifty.

## Layout rules that avoid bugs
- Use \`ListView\` for anything that can grow; a \`Column\` overflows on small phones
- Wrap long text in \`Expanded\` or \`Flexible\` inside a Row
- Use \`SafeArea\` so content doesn't hide behind notches
- Test with large system font sizes; many older users increase them

## Formatting rupees
\`\`\`dart
final inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
Text(inr.format(plan.monthlyPrice)); // ₹1,860
\`\`\`

> **Tip:** Run the app on the cheapest Android phone you can borrow. If it feels smooth there, it will feel smooth everywhere.

## Images
Compress images before adding them to assets, and use \`cached_network_image\` for images from the internet so they don't reload on every scroll.`,
        },
        {
          title: "Navigation and state with Riverpod",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Use go_router for named routes and deep links like /subscription.
- Keep UI widgets simple; put state and logic in providers.
- Riverpod providers make data easy to read from any screen and easy to test.
- Show loading, error and empty states for every async call.

## Transcript
Now we connect the screens. I set up go_router with routes for login, plans, checkout and subscription. Deep links matter: when a push notification says "Delivery done", tapping it should open the order, not the home screen.

For state I use Riverpod. The selected plan lives in a provider, so checkout can read it without passing data through five constructors. Bahut saaf rehta hai code.

And every FutureProvider gets three states in the UI: a loader, an error with a retry button, and an empty state. Clients test on bad network, trust me, they will see the error state.`,
        },
        {
          title: "Build the app shell",
          type: "ASSIGNMENT",
          durationMinutes: 80,
          content: "Build the screens and navigation for Doodhwala.",
          assignment: {
            brief: `## Your task
Build the UI shell of the Doodhwala subscription app with mock data.

## Steps
1. Create a theme with brand colours and text styles.
2. Build plans, checkout (UI only), my subscription and order history screens.
3. Add go_router navigation and a Riverpod provider for the selected plan.
4. Handle loading, error and empty states with mock delays.
5. Test on a small screen and with large font size.

## Deliverable
A GitHub repository link with a README containing screenshots and an APK or screen recording link.`,
            rubric: [
              { criterion: "All required screens built with reusable widgets", points: 30 },
              { criterion: "Navigation and state handled cleanly", points: 30 },
              { criterion: "Loading, error and empty states present", points: 20 },
              { criterion: "Works on small screens; README with screenshots", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Firebase, Payments and Notifications",
      lessons: [
        {
          title: "Phone OTP sign-in and Firestore data",
          type: "ARTICLE",
          durationMinutes: 13,
          content: `## Phone login is what Indian users expect

Most consumer apps in India sign people in with a mobile number and OTP. Firebase Auth supports this out of the box.

\`\`\`dart
await FirebaseAuth.instance.verifyPhoneNumber(
  phoneNumber: '+91$phone',
  verificationCompleted: (cred) async => FirebaseAuth.instance.signInWithCredential(cred),
  verificationFailed: (e) => showError(e.message),
  codeSent: (verificationId, _) => goToOtpScreen(verificationId),
  codeAutoRetrievalTimeout: (_) {},
);
\`\`\`
On Android the OTP is often auto-read. Add your app's SHA-1 and SHA-256 keys in the Firebase console or verification will fail.

## Structuring Firestore
\`\`\`text
users/{uid}                 name, phone, address, area
subscriptions/{id}          uid, plan, qtyMl, status, pausedDates[], nextBillingDate
orders/{id}                 uid, date, items, amountInr, status
\`\`\`

## Security rules are not optional
\`\`\`text
match /subscriptions/{id} {
  allow read, update: if request.auth.uid == resource.data.uid;
  allow create: if request.auth.uid == request.resource.data.uid;
}
\`\`\`
Without rules, anyone could read every customer's address. Test rules in the Firebase emulator before launch.

> **Tip:** Store amounts as integers (rupees) and dates as Timestamps. Mixing strings and numbers in Firestore creates bugs that only appear months later.

## Real-time lists
Use \`snapshots()\` streams for the order list so the delivery status updates without refreshing.`,
        },
        {
          title: "Accepting payments with Razorpay",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## The safe payment flow

Never trust the app alone to say "payment successful". The flow must involve your server.

1. App asks your backend (a Cloud Function) to **create a Razorpay order** for the plan amount.
2. App opens Razorpay checkout with that order id (UPI, cards, netbanking, wallets).
3. On success, the app sends payment id, order id and signature to your backend.
4. Backend **verifies the signature** with the secret key, then marks the subscription active.
5. A **webhook** from Razorpay confirms it again, in case the app closed midway.

\`\`\`dart
_razorpay.open({
  'key': razorpayKeyId,          // key id only, never the secret
  'order_id': orderId,
  'amount': 186000,              // in paise
  'name': 'Doodhwala',
  'description': 'Monthly milk plan',
  'prefill': {'contact': phone},
});
\`\`\`

## Rules
- The key secret lives only on the server
- Amounts come from the server, never from the app
- Handle failure and cancellation with a clear retry message
- Show GST on the invoice if the client is GST-registered

## Store policies
Google Play requires its own billing for digital goods, but physical goods and services like milk delivery can use Razorpay. Check the category before you promise a payment method.

> **Tip:** Use Razorpay test mode and test UPI ids throughout development. Switch keys to live only after the client completes KYC on their Razorpay account.`,
        },
        {
          title: "Push notifications with Firebase Cloud Messaging",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Ask for notification permission at a useful moment, not on the first screen.
- Save each device's FCM token against the user in Firestore.
- Send notifications from the server (Cloud Functions) when data changes, like order delivered.
- Notifications should deep-link to the relevant screen.
- Respect quiet hours; nobody wants a promo at 11pm.

## Transcript
Notifications are where apps feel alive. When the delivery boy marks an order done, the customer gets "Your 1L buffalo milk was delivered at 6:42 am". I trigger that from a Cloud Function that listens to the orders collection.

Permission ka time important hai. On Android 13 and iOS you must ask. I ask right after the first successful order, when the user clearly sees the benefit.

And always send a data payload with the route, so tapping the notification opens that exact order. Test it with the app closed, in background and open. All three behave differently.`,
        },
        {
          title: "Check: Firebase and payments",
          type: "QUIZ",
          durationMinutes: 7,
          content: "Choose the secure and reliable option.",
          quiz: {
            questions: [
              {
                prompt: "Where should the Razorpay key secret be stored?",
                options: ["In the Flutter app", "In Firestore", "Only on the server, like a Cloud Function config", "In the README"],
                correct: 2,
                explanation: "Anything in the app can be extracted. Secrets belong on the server.",
              },
              {
                prompt: "The app shows 'payment successful' from the checkout callback. What else is required?",
                options: ["Nothing", "Server-side signature verification and a webhook", "A screenshot from the user", "A second payment"],
                correct: 1,
                explanation: "Verification on the server plus a webhook prevents fake or lost payment confirmations.",
              },
              {
                prompt: "Phone OTP fails on a release build but works in debug. Likely cause?",
                options: ["Wrong font", "Release SHA keys not added to Firebase", "Too many widgets", "Firestore is full"],
                correct: 1,
                explanation: "Firebase phone auth on Android needs the SHA-1/SHA-256 of each signing key, including release.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Release and Handover",
      lessons: [
        {
          title: "Publishing to Play Store and App Store",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Before you build the release
- App name, icon (1024px), splash and package id (com.clientname.app)
- Version number and build number
- Privacy policy URL (required by both stores)
- Test on at least two Android phones and one iPhone

## Android
1. Create an upload keystore and keep it safe (share a copy with the client, securely)
2. \`flutter build appbundle --release\`
3. In Play Console: store listing (short and full description, 4–8 screenshots, feature graphic), content rating, data safety form, target audience
4. Start with **internal testing**, then closed testing, then production
5. New personal developer accounts must run a closed test with testers before production; plan for it

## iOS
1. Bundle id and signing in Xcode with the client's Apple team
2. \`flutter build ipa\`, upload with Transporter
3. TestFlight for testing, then submit for review with screenshots and review notes
4. Give reviewers a demo login if the app needs sign-in

## Common rejections
- Missing privacy policy or account deletion option
- Crashes on the reviewer's device
- Login required with no demo account provided

> **Tip:** Keep a release checklist in the repo and tick it every time. Releases are where tired developers make mistakes.

## Handover
Hand over: source code repository, keystore (securely), Firebase project ownership, store account access, Razorpay dashboard access, and a short guide to releasing updates.`,
        },
        {
          title: "Check: store release",
          type: "QUIZ",
          durationMinutes: 5,
          content: "Get through review on the first try.",
          quiz: {
            questions: [
              {
                prompt: "Your app needs login and Apple rejects it because the reviewer couldn't sign in. What fixes it?",
                options: ["Remove login", "Provide a demo account in the review notes", "Submit again unchanged", "Switch to Android only"],
                correct: 1,
                explanation: "Reviewers must be able to use the app. A demo login in the review notes is standard.",
              },
              {
                prompt: "What happens if the Android upload keystore is lost?",
                options: ["Nothing", "Updates become much harder; keep it backed up and share it securely with the client", "Play Store emails a new one automatically", "The app is deleted"],
                correct: 1,
                explanation: "The keystore signs every update. Back it up and hand it over securely.",
              },
              {
                prompt: "Which is required by both Play Store and App Store?",
                options: ["A dark theme", "A privacy policy URL", "A website built in React", "An in-app chat"],
                correct: 1,
                explanation: "Both stores require a privacy policy describing what data the app collects.",
              },
            ],
          },
        },
        {
          title: "Release your app",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: "Connect Firebase and payments and prepare a release build.",
          assignment: {
            brief: `## Your task
Complete Doodhwala and prepare it for release.

## Steps
1. Add phone OTP login and Firestore subscriptions with security rules.
2. Add Razorpay checkout in test mode with server-side verification.
3. Send a push notification when an order is marked delivered.
4. Build a signed release (AAB or APK) and prepare a store listing draft.

## Deliverable
A Google Doc with the repo link, a screen recording of the full flow, the release build link and your store listing text.`,
            rubric: [
              { criterion: "Auth and Firestore with working security rules", points: 30 },
              { criterion: "Payment flow verified on the server", points: 30 },
              { criterion: "Push notification with deep link", points: 15 },
              { criterion: "Signed build and complete store listing draft", points: 25 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** FitZone, a chain of three gyms in Hyderabad, wants a member app for Android and iOS.

**Your task**
- Write a scope with screens, backend choice and out-of-scope items.
- Build phone OTP login, a class schedule from Firestore and class booking with limits.
- Add membership renewal with Razorpay (test mode, server-verified).
- Send a push reminder one hour before a booked class.
- Produce a signed Android build and a store listing draft.

**Deliver:** a repository link, a screen recording of the full flow, the build link and a short note on your decisions.`,
    allowedFormats: ["link", "text"],
    criteria: [
      { id: "requirements", label: "Features work end to end", weight: 30, critical: true, guide: "Login, schedule, booking, payment and reminder all work in the recording." },
      { id: "security", label: "Secure data and payments", weight: 25, critical: true, guide: "Firestore rules restrict data to the owner; payment verified on the server; no secrets in the app." },
      { id: "ux", label: "App quality", weight: 20, critical: false, guide: "Clean navigation, loading/error/empty states, works on small phones." },
      { id: "code", label: "Code structure", weight: 10, critical: false, guide: "Reusable widgets, state separated from UI, readable naming." },
      { id: "release", label: "Release ready", weight: 15, critical: false, guide: "Signed build plus store listing and privacy policy draft." },
    ],
  },
};
