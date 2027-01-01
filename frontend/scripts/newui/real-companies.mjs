// Real companies with made-up jobs, to look at the icons (SAMPLE_REAL=1). `row` is what crawler.company holds; without it the
// domain must come from the address of the job. Nothing here is a real opening or a real person.
const at = (host) => (n) => `https://${host}/job/sample-${n}`;
export const REAL = [
  { company: "EY", title: "Senior Consultant, Risk", url: at("careers.ey.com") },
  { company: "Deloitte", title: "Tax Analyst", url: at("southasiacareers.deloitte.com"), row: { domain: "deloitte.com" } },
  { company: "Wipro", title: "Project Manager", url: at("careers.wipro.com"), row: { domain: "wipro.com", icon_url: "https://jobseek-assets.colophon-group.org/companies/wipro/icon-d07ec3d20ab0b1f14b246006c8e8260dd96d26ac9ecdd1fcada4faeca43724ce.webp" } },
  { company: "Kotak Mahindra Bank", title: "Relationship Manager", url: at("hcbt.fa.em2.oraclecloud.com"), row: { domain: "kotak.com" } },
  { company: "HCLTech", title: "Technical Lead", url: at("careers.hcltech.com"), row: { domain: "hcltech.com", icon_url: "https://jobseek-assets.colophon-group.org/companies/hcltech/icon.webp" } },
  { company: "Amazon", title: "Program Manager", url: at("www.amazon.jobs"), row: { domain: "amazon.com", icon_url: "https://jobseek-assets.colophon-group.org/companies/amazon/icon.png" } },
  { company: "JPMorgan", title: "Business Analyst", url: at("jpmc.fa.oraclecloud.com"), row: { domain: "jpmorgan.com", icon_url: "https://jobseek-assets.colophon-group.org/companies/jpmorgan/icon.webp" } },
  { company: "Genpact", title: "Finance Associate", url: at("genpact.wd108.myworkdayjobs.com"), row: { domain: "genpact.com" } },
  { company: "JLL", title: "Facilities Coordinator", url: at("jll.wd1.myworkdayjobs.com"), row: { domain: "jll.com" } },
  { company: "Meesho", title: "Product Manager", url: at("jobs.lever.co"), row: { website: "https://www.meesho.com/" } },
  { company: "CRED", title: "Product Designer", url: at("jobs.lever.co"), row: { domain: "cred.club" } },
  { company: "BT", title: "Security Practitioner", url: at("jobs.bt.com") },
  { company: "Tata Motors", title: "Operations Manager", url: at("careers.tatamotors.com") },
  { company: "Nirvana", title: "Underwriter", url: at("jobs.ashbyhq.com"), row: { domain: "nirvana.com" } },
  { company: "Quiet Mills Example", title: "Office Manager", url: at("jobs.ashbyhq.com"), row: { domain: "quiet-mills-example.com" } },
];
