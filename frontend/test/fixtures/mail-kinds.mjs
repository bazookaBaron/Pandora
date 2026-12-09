/**
 * Labelled mail samples for the Inbox classifier (lib/autoapply/classify.js detectKind / classifyMail).
 * Each: { name, subject, text, expect: 'interview' | 'assessment' | 'offer' | null, ...extra mail fields }.
 * expect null = must NOT land in the Interview / Test / Offer tabs (it goes to All / Other / Applied / Rejected).
 * Add a case here whenever a real mail is mis-filed.
 */
export const RECEIVED_AT = "2026-11-20T06:00:00Z";

export const POSITIVE = [
  // ── interview ──
  { name: "interview with date + time", expect: "interview", subject: "Interview for Backend Engineer at Acme", text: "Hi Priya,\nYour interview is scheduled on 24 Nov 2026 at 3:00 PM IST. Join: https://meet.google.com/abc-defg-hij" },
  { name: "calendar invite", expect: "interview", subject: "Invitation: Technical round @ Tue 24 Nov", text: "You have been invited.", ics: "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261124T093000Z\nEND:VEVENT\nEND:VCALENDAR" },
  { name: "scheduling link", expect: "interview", subject: "Next steps with Globex", text: "We'd love to set up a 30 minute interview. Please pick a time here: https://calendly.com/globex-recruiting/30min" },
  { name: "explicit invitation, no time yet", expect: "interview", subject: "Interview invitation - Data Engineer", text: "We would like to invite you to an interview for the Data Engineer role. Please share your availability for next week." },
  { name: "meeting link + time", expect: "interview", subject: "Next steps", text: "Join us on https://zoom.us/j/123456789 tomorrow at 11 am for a quick chat with the hiring manager." },
  { name: "recruiter asks for availability", expect: "interview", subject: "Your application at Initech", text: "Hi, I'd like to schedule a phone interview with you. What times work for you this week?", is_human: true },
  { name: "greenhouse scheduling", expect: "interview", subject: "Schedule your interview with Stripe", text: "Please choose a slot: https://app.greenhouse.io/scheduling/abc123/availability" },
  // ── assessment ──
  { name: "hackerrank invite with link", expect: "assessment", subject: "HackerRank test invitation from Acme", text: "You have been invited to take the Acme Backend test. Start: https://www.hackerrank.com/tests/abc123/login?b=xyz The test is 90 minutes. Complete it by 28 Nov 2026." },
  { name: "codility deadline", expect: "assessment", subject: "Acme - Codility coding task", text: "Please complete the Codility task within 5 days of receiving this mail." },
  { name: "online assessment with link", expect: "assessment", subject: "Online assessment for SDE 1", text: "Please attempt the online assessment using this link: https://assess.example.com/t/987 before 25 November 2026, 11:59 PM." },
  { name: "mettl", expect: "assessment", subject: "Your Mettl assessment", text: "Access your assessment at https://tests.mettl.com/authenticateKey/abcd. Duration: 60 minutes." },
  { name: "take-home with deadline", expect: "assessment", subject: "Take-home assignment", text: "Attached is the take-home assignment. Please submit your solution by Friday, 27 Nov 2026." },
  { name: "test link only (from worker)", expect: "assessment", subject: "Next step for your application", text: "Click below to begin.", test_links: ["https://app.codesignal.com/test/abc"] },
  // ── offer ──
  { name: "offer letter", expect: "offer", subject: "Your offer letter from Acme", text: "Please find attached your offer letter for the role of SDE 2. Kindly accept by 30 Nov 2026." },
  { name: "pleased to offer", expect: "offer", subject: "Congratulations!", text: "We are pleased to offer you the position of Product Analyst at Globex. Your CTC will be INR 18,00,000 per annum." },
  { name: "extend an offer", expect: "offer", subject: "Update from Initech", text: "Following your interviews, we are excited to extend you an offer to join as Senior Engineer. Date of joining: 4 January 2027." },
];

export const NEGATIVE = [
  // the screenshot cases: a bare "Interview" subject and generic company mail
  { name: "bare 'Interview' subject", subject: "Interview", text: "Thank you for your interest in SimCorp. We have received your profile." },
  { name: "generic company mail", subject: "Blackstone · Risk & Compliance", text: "Thank you for your interest in Blackstone. Learn more about our risk assessment and compliance teams." },
  { name: "generic careers newsletter", subject: "Life at Cognite", text: "Read how our engineers prepare for interviews and grow their careers. Unsubscribe." },
  // application confirmations that mention interviews
  { name: "confirmation, conditional interview", subject: "Thank you for applying", text: "We have received your application. If shortlisted, we will contact you to schedule an interview." },
  { name: "confirmation mentions process", subject: "Application received - Zscaler", text: "Thanks for applying. Our interview process has 3 rounds; the team will reach out if there is a match." },
  // next steps without an invite
  { name: "next steps, no invite", subject: "Next steps for your application", text: "Our team is reviewing your profile and will update you on next steps." },
  // rejections (they go to Rejected)
  { name: "rejection after interview", subject: "Thank you for interviewing with Initech", text: "Unfortunately, we have decided not to proceed further with your candidacy." },
  { name: "rejection unable to offer", subject: "Hooli careers", text: "Unfortunately, we are unable to offer you a position at this time." },
  // marketing "offer" / benefits
  { name: "we offer benefits", subject: "Why work at Acme", text: "We offer great benefits, flexible hours and learning budgets. Explore open roles." },
  { name: "discount offer", subject: "Limited-time offer: 50% off Premium", text: "Upgrade today with this special offer. Use promo code SAVE50." },
  { name: "job digest", subject: "New jobs for you", text: "Job alert: 12 new jobs matching Backend Engineer. Top job offer this week from Acme." },
  // tests that are not invites
  { name: "assessment completed", subject: "Assessment completed", text: "Thank you for completing the HackerRank assessment. The team will review your results." },
  { name: "assessment word alone", subject: "Assessment", text: "Your profile assessment is in progress." },
  { name: "interview prep content", subject: "Top 50 interview questions for SDE", text: "Prepare for your coding interview with these questions. Mock test inside: https://example.com/mock" },
  { name: "webinar on zoom", subject: "Join our webinar", text: "Join our hiring webinar on Zoom on 5 Dec 2026 at 6 PM: https://zoom.us/j/555" },
  // code mails stay codes
  { name: "verification code", subject: "Verify your email", text: "Your verification code is 482913", codes: ["482913"] },
];
