const NS = "llm-pi-ai";
const ROUTE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const APIS = ["openai-completions", "openai-responses", "azure-openai-responses", "openai-codex-responses", "anthropic-messages", "bedrock-converse-stream"];

function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (value !== null && typeof value === "object") {
    const output = Object.create(null);
    for (const [key, item] of Object.entries(value)) if (item !== undefined) output[key] = clone(item);
    return output;
  }
  return value;
}

function descriptor(settings) {
  const item = settings.describe({ redactSecrets: true }).find((entry) => entry.ns === NS);
  if (item === undefined) throw new Error(`${NS} settings namespace is not mounted`);
  return item;
}

function users(item) {
  const value = item?.user;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return Object.create(null);
  const source = value.providers;
  if (source === null || typeof source !== "object" || Array.isArray(source)) return Object.create(null);
  return source;
}

function route(value) {
  if (typeof value !== "string" || !ROUTE.test(value)) throw new Error("Provider ID must use lowercase letters, numbers, and hyphens.");
  return value;
}

function positive(value, field) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${field} must be a positive integer.`);
  return number;
}

function model(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Each model must be an object.");
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (id === "") throw new Error("Model ID is required.");
  const values = Array.isArray(raw.input) ? raw.input.filter((item) => item === "text" || item === "image") : ["text"];
  return {
    id,
    name: typeof raw.name === "string" && raw.name.trim() !== "" ? raw.name.trim() : id,
    contextWindow: positive(raw.contextWindow, `${id} context window`),
    maxTokens: positive(raw.maxTokens, `${id} max output tokens`),
    input: values.length > 0 ? [...new Set(values)] : ["text"],
    reasoningEfforts: raw.reasoningEfforts === false ? false : clone(raw.reasoningEfforts || {}),
  };
}

function profile(raw, previous) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Profile must be an object.");
  const api = typeof raw.api === "string" ? raw.api.trim() : "";
  if (!APIS.includes(api)) throw new Error(`API protocol must be one of: ${APIS.join(", ")}.`);
  const baseURL = typeof raw.baseURL === "string" ? raw.baseURL.trim() : "";
  if (baseURL === "") throw new Error("Base URL is required.");
  if (!Array.isArray(raw.models) || raw.models.length === 0) throw new Error("At least one model is required.");
  const models = raw.models.map(model);
  const ids = new Set();
  for (const item of models) {
    if (ids.has(item.id)) throw new Error(`Model ID ${item.id} is duplicated.`);
    ids.add(item.id);
  }
  const output = clone(previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {});
  output.api = api;
  output.baseURL = baseURL;
  output.models = models;
  if (typeof raw.displayName === "string" && raw.displayName.trim() !== "") output.displayName = raw.displayName.trim();
  else delete output.displayName;
  return output;
}

function modelView(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || typeof raw.id !== "string" || raw.id === "") return null;
  const input = Array.isArray(raw.input) ? raw.input.filter((item) => item === "text" || item === "image") : ["text"];
  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name : raw.id,
    contextWindow: typeof raw.contextWindow === "number" ? raw.contextWindow : null,
    maxTokens: typeof raw.maxTokens === "number" ? raw.maxTokens : null,
    input: input.length > 0 ? input : ["text"],
    reasoningEfforts: raw.reasoningEfforts === false ? false : raw.reasoningEfforts && typeof raw.reasoningEfforts === "object" ? clone(raw.reasoningEfforts) : false,
  };
}

async function credentialState(credentials, raw) {
  const ref = typeof raw?.apiKeyEnv === "string" && raw.apiKeyEnv !== "" ? raw.apiKeyEnv : undefined;
  if (credentials === undefined || ref === undefined) return false;
  try { return (await credentials.describe(ref)).configured === true; } catch { return false; }
}

function view(provider, raw, active, configured) {
  const item = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    provider,
    displayName: typeof item.displayName === "string" && item.displayName !== "" ? item.displayName : provider,
    baseURL: typeof item.baseURL === "string" ? item.baseURL : "",
    api: typeof item.api === "string" ? item.api : "",
    models: Array.isArray(item.models) ? item.models.map(modelView).filter(Boolean) : [],
    active: active === true,
    editable: true,
    declared: true,
    credentialConfigured: configured === true,
  };
}

async function listProfiles(settings, llm, credentials) {
  const ns = descriptor(settings);
  const active = new Set(llm.listProviders().map((item) => item.id));
  const entries = [];
  const seen = new Set();
  for (const item of llm.listConfigurableProviders()) {
    const owner = settings.describe({ redactSecrets: true }).find((entry) => entry.ns === item.settingsNs);
    if (owner === undefined) continue;
    let raw = owner.value;
    for (const part of item.settingsPath) raw = raw?.[part];
    if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw) || seen.has(item.provider)) continue;
    seen.add(item.provider);
    entries.push(view(item.provider, raw, active.has(item.provider), await credentialState(credentials, raw)));
  }
  for (const [provider, raw] of Object.entries(users(ns))) {
    if (!seen.has(provider)) entries.push(view(provider, raw, active.has(provider), await credentialState(credentials, raw)));
  }
  return { revision: ns.revision, providers: entries };
}

async function saveProfile(settings, credentials, args) {
  const ns = descriptor(settings);
  const provider = route(args.provider);
  const next = profile(args.profile, users(ns)[provider]);
  const apiKey = typeof args.apiKey === "string" ? args.apiKey.trim() : "";
  if (apiKey !== "") {
    if (credentials === undefined) throw new Error("Credentials service is not mounted.");
    next.apiKeyEnv = `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
  }
  const patch = Object.create(null);
  patch.providers = Object.create(null);
  patch.providers[provider] = next;
  await settings.update(NS, patch, args.revision);
  if (apiKey !== "") await credentials.set(next.apiKeyEnv, apiKey);
  return { status: "saved", provider };
}

async function removeProfile(settings, credentials, args) {
  const ns = descriptor(settings);
  const provider = route(args.provider);
  const current = users(ns)[provider];
  if (current === undefined) throw new Error(`Provider ${provider} has no user profile.`);
  const replacement = Object.create(null);
  replacement.providers = Object.create(null);
  for (const [key, value] of Object.entries(users(ns))) if (key !== provider) replacement.providers[key] = clone(value);
  await settings.replace(NS, replacement, args.revision);
  if (credentials !== undefined && typeof current.apiKeyEnv === "string") await credentials.unset(current.apiKeyEnv);
  return { status: "removed", provider };
}

export function apply(ctx) {
  ctx.inject(["settings", "llm"], (scope) => {
    const settings = scope.settings;
    const llm = scope.llm;
    const credentials = ctx.get("credentials");
    ctx.provide("customModelProfiles", {
      list: () => listProfiles(settings, llm, credentials),
      save: (args) => saveProfile(settings, credentials, args),
      remove: (args) => removeProfile(settings, credentials, args),
    });
  });
}
