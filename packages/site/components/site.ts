// One place for the links the page points at. OWNER is replaced before the first push (docs/releasing.md).
export const REPO = "https://github.com/OWNER/tripwire-qa";
export const LINKS = {
  repo: REPO,
  playbooks: `${REPO}/tree/main/playbooks`,
  appMode: `${REPO}/blob/main/docs/app-mode.md`,
  prTesting: `${REPO}/blob/main/docs/pr-testing.md`,
  safety: `${REPO}/blob/main/docs/safety-and-privacy.md`,
  cost: `${REPO}/blob/main/docs/cost-guide.md`,
  start: `${REPO}/blob/main/docs/getting-started.md`,
};
export const TEAM = ["lead", "recon", "smoke", "functional", "end-to-end", "exploratory", "forms", "payments", "api", "cross-browser", "usability-accessibility", "performance", "security-hygiene", "regression", "change-impact", "reviewer", "report"] as const;
