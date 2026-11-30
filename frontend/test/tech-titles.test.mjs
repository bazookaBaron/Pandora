import test from "node:test";
import assert from "node:assert/strict";
import { isTechTitle } from "../lib/techTitles.js";

const KEEP = [
  "Software Engineer II", "Senior SDET", "Software Development Engineer in Test", "Cybersecurity Analyst", "Application Security Engineer",
  "Platform Engineer", "Site Reliability Engineer", "DevOps Engineer", "Product Manager, Payments", "Senior Product Manager",
  "Data Scientist", "Machine Learning Engineer", "QA Automation Engineer", "Backend Developer (Java)", "Staff SRE", "Technical Program Manager",
  "Security Engineer, Detection", "Cloud Infrastructure Engineer", "Full Stack Developer", "iOS Engineer", "Engineering Manager, Platform",
];
const DROP = [
  "Technical Content Writer", "Technical Writer", "Technical Recruiter", "Sales Engineer", "Mechanical Engineer", "Field Service Engineer",
  "Marketing Manager", "Customer Success Manager", "Product Marketing Manager", "Product Designer", "HR Business Partner", "Senior Accountant",
  "Technical Support Specialist", "Account Executive", "Civil Engineer", "Content Strategist", "Social Media Manager", "Electrical Engineer",
];

test("tech titles are kept", () => { for (const t of KEEP) assert.equal(isTechTitle(t), true, t); });
test("non-tech titles are dropped", () => { for (const t of DROP) assert.equal(isTechTitle(t), false, t); });
