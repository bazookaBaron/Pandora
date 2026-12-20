import test from "node:test";
import assert from "node:assert/strict";
import { isTechTitle } from "../lib/techTitles.js";

const KEEP = [
  "Software Engineer II", "Senior SDET", "Software Development Engineer in Test", "Application Security Engineer",
  "Platform Engineer", "Site Reliability Engineer", "DevOps Engineer", "Member of Technical Staff", "MTS 2", "SDE1", "SDE-2", "SDE III",
  "Staff Engineer", "Principal Software Engineer", "Systems Engineer", "AI Engineer", "Applied Scientist", "Product Security Engineer",
  "Data Scientist", "Machine Learning Engineer", "QA Automation Engineer", "Backend Developer (Java)", "Staff SRE", "ML Research Engineer",
  "Security Engineer, Detection", "Cloud Infrastructure Engineer", "Full Stack Developer", "iOS Engineer", "Engineering Manager, Platform",
];
const DROP = [
  "Technical Content Writer", "Technical Writer", "Technical Recruiter", "Sales Engineer", "Mechanical Engineer", "Field Service Engineer",
  "Marketing Manager", "Customer Success Manager", "Product Marketing Manager", "Product Designer", "HR Business Partner", "Senior Accountant",
  "Technical Support Specialist", "Account Executive", "Civil Engineer", "Content Strategist", "Social Media Manager", "Electrical Engineer",
  "Business Analyst - Customer Platform", "Power Platform Developer (Hybrid – NC Residents Only)", "Product Manager, Payments", "Senior Product Manager",
  "Technical Program Manager", "Data Analyst", "Salesforce Developer", "SAP ABAP Developer", "Cloud Sales Specialist", "Platform Operations Associate",
];

test("tech titles are kept", () => { for (const t of KEEP) assert.equal(isTechTitle(t), true, t); });
test("non-tech titles are dropped", () => { for (const t of DROP) assert.equal(isTechTitle(t), false, t); });
