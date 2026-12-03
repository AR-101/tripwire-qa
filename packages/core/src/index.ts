// @tripwire/core: the engine behind App mode (and shared pieces used by Claude Code mode).
export * from "./config.ts";
export * from "./board.ts";
export * from "./cases.ts";
export * from "./playbooks.ts";
export * from "./safety.ts";
export * from "./cost.ts";
export * from "./llm/index.ts";
export * from "./runner.ts";
export * from "./team.ts";
export { renderReport, reportHtml, md, type ReportOptions } from "./report.ts";
export { agentName, collectBugs, challengePolicy, writeBugFiles, harvestBugFiles, renderBugFile, saveFixGuides, readFixGuides, parseGuideText, guideFor, listTraces, readFeedback, writeFeedback, FEEDBACK_FILE, FOOTER as BUG_FILE_FOOTER, type BoardFinding, type BugContext, type FixGuide, type Feedback } from "./bugfile.ts";
export { makeClips, readClips, clipWindow, chooseSession, CLIP, type Clip, type ClipResult } from "./clips.ts";
export { findFfmpeg } from "./media.ts";
export { exportPdf, relativizePdfLinks, countPages, REL_BASE } from "./pdf.ts";
export { writeZip, safeZipName, type ZipEntry } from "./zip.ts";
export { buildHandoffPack, packContents, packName } from "./pack.ts";
export { buildReport, type BuildResult } from "./reporting.ts";
export { defineTool, executeTool, toDefinitions, type Tool, type ToolContext, type StepLog } from "./tools/registry.ts";
export { BrowserSession, browserTools, locate, TargetSchema, hostResolverRules, browserEngines, installBrowsers, installHint, describeDialogs, ENGINES, type BrowserName, type DialogEntry } from "./tools/browser.ts";
export { layoutCheck, type LayoutIssue, type LayoutResult } from "./tools/layout.ts";
export { startEgressProxy, type EgressProxy, type EgressKind } from "./tools/egress.ts";
export { secondEngineTools, replayWithSelenium, secondEngineStatus, ReplayStepSchema, SELENIUM_VERSION, type ReplayStep, type ReplayResult } from "./tools/second-engine.ts";
export { JourneySchema, saveJourney, listJourneys, replayJourney, repairJourney, renderPlaywrightSpec, describeStep, saveJourneyResult, readJourneyResult, type JourneyLast, type Journey, type JourneyResult, type Repair } from "./journeys.ts";
export { verifyConnector, installConnector, removeConnector, CONNECT_CLIENTS, type ConnectClient, type ConnectionCheck, type InstallResult } from "./mcp/connect.ts";
export { serveConnector, serveProject, projectSource, connectorHandlers, connectorConfig, CONNECTOR_TOOLS } from "./mcp/server.ts";
export { writeStarter, starterConfig, targetOrigin, STARTER_GITIGNORE, type StarterEnv, type StarterResult } from "./init.ts";
export { fixPrompt, fixableBugs, type FixPromptOptions } from "./fixprompt.ts";
export { siteCheck, type SiteCheckOptions, type SiteCheckResult } from "./sitecheck.ts";
export { checkUpdates, pinnedEngines, compareVersions, type PinnedEngine, type UpdateRow, type UpdateState } from "./updates.ts";
export { engineTools, detectStack, toolchain, canRunJava, pickEngines, renderRestAssured, writeRestAssured, methodNames, className, runRestAssured, readSurefire, restAssuredStatus, compareApiRun, renderVitest, writeVitest, testTitles, runVitest, vitestStatus, vitestBin, VITEST_VERSION, JUNIT_VERSION, SUREFIRE_VERSION, ApiCheckSchema, REST_ASSURED_VERSION, REST_ASSURED_POM, type EnginePick, type Stack, type ApiCheck, type Toolchain, type ApiTestRun, type ApiTestResult } from "./engines.ts";
export { netTools, apiRequest, crawlSite, lighthouseAudit } from "./tools/net.ts";
export { boardTools } from "./tools/board.ts";

import { browserTools } from "./tools/browser.ts";
import { netTools } from "./tools/net.ts";
import { boardTools } from "./tools/board.ts";
/** Every Phase 4 tool. Agents get a subset picked by their playbook (Phase 5). */
export const allTools = [...browserTools, ...netTools, ...boardTools];

// Branch and pull request runs.
export { git, checkRef, checkPath, isRepo, repoTop, resolveRef, changedFiles, diffText, listFiles, readAt, grepAt, gitTools, GitError, type ChangedFile, type ChangeType } from "./pr/git.ts";
export { classifyFile, summarizeChange, summarizeFiles, fixedPlan, planFromImpact, fallbackPlan, matchCases, prVerdict, verdictPasses, saveChange, readChange, changeMarkdown, ChangeImpactOutput, type ChangeSummary, type ChangePlan, type ChangeRecord, type PlannedAgent, type PrInfo, type PrVerdict, type FileClass, type Risk } from "./pr/change.ts";
export { prepareBuilds, stopBuilds, readBuilds, localBuild, localUrl, prPorts, buildEnv, fill, waitForUrl, stopTree, portInUse, worktreesDir, BuildError, type BuildSide, type PrBuilds } from "./pr/build.ts";
export { renderPrComment, checkRunOutput, prResult, safeCell, COMMENT_MARKER, type CommentLinks, type PrResult } from "./pr/comment.ts";
export { preparePr, savePlanFromImpact, saveFallbackPlan, compileModeA, finishPr, runPr, planContext, type PrStart, type Prepared, type FinishOptions } from "./pr/flow.ts";
export * from "./tickets/index.ts";
export { McpConnection, McpError, withMcp, describeServer, checkServerConfig, resolveSecretRefs, resultText, type McpServerConfig, type McpCall, type McpTicketMapping, type McpToolInfo, type McpCallResult } from "./mcp/client.ts";
export { reaTools, reaEnabled, reaServer, closeRea, summarizeInspection, REA_PACKAGE } from "./tools/rea.ts";
export * from "./arena/index.ts";
export * from "./challenge.ts";
export { witnessBugs, witnessLine, witnessResult, WitnessOutput, WITNESS_ID, WITNESS_MAX_BYTES, type WitnessSummary } from "./witness.ts";
export * from "./crowd.ts";
export * from "./fix-arena.ts";
export { securityCheck, importSarif, type SecurityCheckOptions, type SecurityCheckResult } from "./security/check.ts";
export { checkAgentFiles, parseJsonc, type AgentFileFinding, type AgentFilesResult } from "./security/agentfiles.ts";
export { readSarif, writeSarif, sarifSeverity, type SarifFinding } from "./security/sarif.ts";
export { zeroSec, findZeroSec, zeroInstallHint, ZEROSEC_TESTED, type ZeroSec } from "./security/zerosec.ts";
export { codegraph, findCodegraph, findCodeMap, openCodeMap, refreshCodeMap, pagesForChange, routeLabel, routeRegex, parseRoute, codegraphInstallHint, CodeMap, CODEGRAPH_TESTED, type Codegraph, type CodeMapReport, type ChangeReach } from "./codegraph.ts";
