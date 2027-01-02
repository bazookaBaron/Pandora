// Made-up posts for the sample site (dev.mjs). Long title, missing excerpt and minutes, table, list, quote and code: one of each.
const at = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const body = `Most career sites ask for the same facts. Prepare them once and each form takes a few minutes.

## Keep these ready

- Notice period, in days
- Current and expected pay
- Two people who can speak for your work

## What each form asks

| Question | Where it is asked | Tip |
|---|---|---|
| Notice period | Almost everywhere | Give a number, not "soon" |
| Expected pay | Most large companies | A range is fine |
| Work permit | Jobs abroad | Check before you apply |

> A short, true answer is better than a long one.

### File names

Use a name a recruiter can find again, such as \`asha-example-accountant.pdf\`.

\`\`\`
firstname-lastname-job-title.pdf
\`\`\`

1. Save the file as PDF.
2. Open it on your phone and check that it reads well.

See [how Auto Apply uses your answers](/autoapply) or the [job search](/jobs).`;
export const POSTS = [
  { slug: "answers-to-keep-ready", title: "The answers every application form asks for", excerpt: "Notice period, expected pay, references: write them down once and use them everywhere.", category: "Applying", reading_time_minutes: 4, published_at: at(3), content: body },
  { slug: "nurse-resume", title: "A nurse's resume: what a hospital looks for first", excerpt: "Registration, ward and shift experience belong on the first half of the page.", category: "Resume", reading_time_minutes: 6, published_at: at(12), content: body },
  { slug: "first-day-questions", title: "Questions to ask before you accept an offer, from the probation period to who pays for the move to another city", excerpt: null, category: "Offers", reading_time_minutes: null, published_at: at(41), content: body },
  { slug: "pay-range", title: "How to read a pay range in a job advert", excerpt: "Why the lower number is often the real one.", category: "Pay", reading_time_minutes: 3, published_at: at(400), content: body },
].map((p) => ({ cover_image_url: null, meta_title: null, meta_description: null, updated_at: p.published_at, ...p }));
