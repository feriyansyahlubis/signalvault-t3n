/**
 * Terminal 3 client — session, tenant, contract, agent, usage.
 *
 * Follows docs.terminal3.io exactly:
 * - Quickstart: setEnvironment, loadWasmComponent, eth_get_address,
 *   metamask_sign, T3nClient { trustAnchor, wasmComponent, handlers },
 *   handshake, authenticate -> did.value (never hardcoded/derived).
 * - Register: tenant.contracts.register({ tail, version, wasm }) ->
 *   result.contract_id (returned ONCE — save it); then
 *   tenant.maps.create({ tail, visibility: "private",
 *   readers: { only: [contractId] }, writers: { only: [contractId] } }).
 * - Store (self): t3n.executeAndDecode({ contract_id, contract_version,
 *   function_name: "store", input }).
 * - Grant: t3n.updateMemberDelegation(fanOutGrant(
 *   { grantee, contract_id, scopes: [], allowed_hosts: [] }, ["check"] )).
 * - Check (as agent): invoke({ baseUrl, apiKey: AGENT_API_KEY, request:
 *   { contract_id, contract_version, function_name: "check",
 *   pii_did, input } }).
 * - Usage: createUsageReportClientFromSession(t3n, baseUrl)
 *   .getOrgActivityCountForWindow / getOrgWorkflowExecutionsForWindow.
 *
 * Every function throws a plain Error naming what is missing when the
 * environment is not set up — the server catches that and stays in LOCAL
 * mode instead of crashing.
 */

import { readFile } from "node:fs/promises";
import {
  createEthAuthInput,
  createUsageReportClientFromSession,
  eth_get_address,
  fanOutGrant,
  getContractVersion,
  getNodeUrl,
  invoke,
  loadWasmComponent,
  metamask_sign,
  resolveTrustAnchor,
  setEnvironment,
  T3nClient,
  TenantClient,
  toBaseUnits,
  type BoundGrant,
} from "@terminal3/t3n-sdk";
import { CONTRACT_TAIL, USAGE_TAIL, type AppConfig } from "./config.js";
import type { CheckAnswers, CheckRules } from "./risk.js";
import type { RiskProfile } from "./config.js";

export interface LiveSession {
  t3n: T3nClient;
  tenant: TenantClient;
  tenantDid: string;
  contractName: string; // canonical z:<tid>:risk-vault
  contractVersion: string;
  nodeUrl: string;
}

/** Connect + authenticate. Throws when T3N_API_KEY is absent. */
export async function connectLive(cfg: AppConfig): Promise<LiveSession> {
  if (!cfg.t3nApiKey) throw new Error("T3N_API_KEY is not set — live mode unavailable");
  setEnvironment(cfg.t3nEnv);

  const wasmComponent = await loadWasmComponent();
  const address = eth_get_address(cfg.t3nApiKey);
  const t3n = new T3nClient({
    trustAnchor: await resolveTrustAnchor(cfg.t3nEnv),
    wasmComponent,
    handlers: { EthSign: metamask_sign(address, undefined, cfg.t3nApiKey) },
  });
  await t3n.handshake();
  const did = await t3n.authenticate(createEthAuthInput(address));
  const tenantDid = did.value;
  const tenant = new TenantClient({ t3n, tenantDid, baseUrl: getNodeUrl() });

  const tenantId = tenantDid.slice("did:t3n:".length);
  const contractName = cfg.contractName ?? `z:${tenantId}:${CONTRACT_TAIL}`;
  return { t3n, tenant, tenantDid, contractName, contractVersion: cfg.contractVersion, nodeUrl: getNodeUrl() };
}

/**
 * Register the compiled WASM contract (idempotent-ish: re-running the same
 * version is skipped by the node) and create the private map it reads and
 * writes. Returns the numeric contract_id — T3N returns it ONLY here,
 * so the caller must persist it (it is printed, never committed).
 */
export async function registerContract(
  session: LiveSession,
  wasmPath: string,
): Promise<{ contractId: number; contractName: string }> {
  const { tenant, contractName, contractVersion } = session;
  let contractId: number | undefined;
  try {
    const result = await tenant.contracts.register({
      tail: CONTRACT_TAIL,
      version: contractVersion,
      wasm: await readFile(wasmPath),
    });
    contractId = result.contract_id;
    console.log(`registered ${contractName} as contract id ${contractId} — SAVE IT`);
  } catch (err) {
    if (!/not higher than current version/i.test(String((err as Error).message))) throw err;
    console.log(`${contractName} ${contractVersion} is already registered — nothing to do.`);
    throw new Error(
      "contract already registered, but its contract_id is unknown to this run. " +
        "Re-register with a bumped SIGNALVAULT_CONTRACT_VERSION so a fresh contract_id is returned.",
    );
  }

  const acl = { writers: { only: [contractId] }, readers: { only: [contractId] } };
  for (const tail of [CONTRACT_TAIL, USAGE_TAIL]) {
    try {
      await tenant.maps.create({ tail, visibility: "private", ...acl });
      console.log(`created map z:<tid>:${tail} for contract id ${contractId}`);
    } catch (err) {
      if (!/already.?exists/i.test(String((err as Error).message))) throw err;
      await tenant.maps.update(tail, acl);
      console.log(`map ${tail} already existed — now granted to contract id ${contractId}`);
    }
  }
  return { contractId, contractName };
}

/** Store the caller's own risk profile (self call — needs no grant). */
export async function storeProfile(
  session: LiveSession,
  profile: RiskProfile,
): Promise<{ stored: boolean }> {
  const contractVersion = await getContractVersion(session.nodeUrl, session.contractName);
  return session.t3n.executeAndDecode({
    contract_id: session.contractName,
    contract_version: contractVersion,
    function_name: "store",
    input: profile,
  });
}

/** Grant the agent exactly `check` on this contract — nothing else. */
export async function grantAgentCheck(
  session: LiveSession,
  agentDid: string,
): Promise<void> {
  await session.t3n.updateMemberDelegation(
    fanOutGrant<BoundGrant>(
      {
        grantee: agentDid,
        contract_id: session.contractName,
        scopes: [],
        allowed_hosts: [],
      },
      ["check"],
    ),
  );
  console.log(`granted ${agentDid} → ${session.contractName}:check`);
}

/** The agent asks the enclave: does this candidate trade pass the user's
 *  sealed profile? The agent pays for the call out of its own credits.
 *  Pass `day` (YYYY-MM-DD, UTC) when the rules commit risk, so the
 *  booking lands in the right daily bucket. */
export async function agentCheck(
  session: LiveSession,
  agentApiKey: string,
  piiDid: string,
  rules: CheckRules,
  day?: string,
): Promise<CheckAnswers> {
  const contractVersion = await getContractVersion(session.nodeUrl, session.contractName);
  const result = (await invoke({
    baseUrl: session.nodeUrl,
    apiKey: agentApiKey,
    request: {
      contract_id: session.contractName,
      contract_version: contractVersion,
      function_name: "check",
      pii_did: piiDid,
      input: day ? { rules, day } : { rules },
    },
  })) as { answers?: Record<string, boolean>; all_passed?: boolean; committed?: boolean };
  const answers = result.answers ?? {};
  return {
    answers,
    allPassed: result.all_passed ?? Object.values(answers).every(Boolean),
    committed: result.committed ?? false,
  };
}

/** Create an organisation (once) and an agent in it, then fund the agent
 *  with 5 credits from the caller's own balance. Prints the values the
 *  operator must save (the agent API key is shown ONCE). */
export async function setupOrganisationAndAgent(
  session: LiveSession,
  orgName: string,
  agentName: string,
): Promise<{ orgDid: string; agentDid: string; agentApiKey: string }> {
  const orgDid = (await session.t3n.createOrganisation(orgName)).value;
  console.log(`Created organisation ${orgDid}`);
  const agent = await session.t3n.createAgent(orgDid, agentName);
  const agentDid = agent.agentDid.value;
  const agentApiKey = (agent as { apiKey?: string }).apiKey ?? "";
  console.log(`Created agent ${agentDid}`);
  await session.t3n.fundAgent(agentDid, toBaseUnits(5));
  console.log(`Funded ${agentDid} with 5 credits`);
  return { orgDid, agentDid, agentApiKey };
}

/** T3N-reported traction for the last 30 days (org scope). */
export async function fetchT3nUsage(
  session: LiveSession,
  orgDid: string,
): Promise<{ activityCount30d: number | null; workflowExecutions30d: number | null }> {
  try {
    const client = createUsageReportClientFromSession(session.t3n, session.nodeUrl);
    const now = Date.now();
    const fromMs = now - 30 * 24 * 60 * 60 * 1000;
    const [activityCount30d, workflowExecutions30d] = await Promise.all([
      client.getOrgActivityCountForWindow(orgDid, fromMs, now),
      client.getOrgWorkflowExecutionsForWindow(orgDid, fromMs, now),
    ]);
    return { activityCount30d, workflowExecutions30d };
  } catch (err) {
    console.warn("T3N usage report unavailable:", String((err as Error).message));
    return { activityCount30d: null, workflowExecutions30d: null };
  }
}
