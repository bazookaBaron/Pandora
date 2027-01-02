// Posts about parts of the site that were removed (coding questions, system design rounds, referrals) stay in the database but are no longer shown:
// not in the list, not in the sitemap, and their address goes to /blog. Decided from the address, title and category, never from the text of the post:
// a post on pay may well mention a referral.
const RETIRED = /\b(dsa|lld|hld|leetcode|referrals?|(low|high)[ -]level[ -]design|system[ -]design|data[ -]structures?|coding[ -](interviews?|questions?|rounds?|tests?|patterns?)|dynamic[ -]programming)\b/i;

export const isRetiredPost = (post) => [post?.slug, post?.title, post?.category].some((t) => RETIRED.test(String(t || "").replace(/_/g, " ")));
