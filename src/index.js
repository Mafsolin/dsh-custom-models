import { settingsNamespace } from "@deepseek-ai/dsh-settings";
import z from "@deepseek-ai/schemastery";

const NS = settingsNamespace("llm-pi-ai");
const ROUTE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const APIS = ["openai-completions", "openai-responses", "azure-openai-responses", "openai-codex-responses", "anthropic-messages", "bedrock-converse-stream"];
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

const ProfileSchema = z.object({
  displayName: z.string(),
  baseURL: z.string(),
  api: z.string(),
  models: z.array(z.object({
    id: z.string(),
    name: z.string(),
    contextWindow: z.number(),
    maxTokens: z.number(),
    input: z.array(z.string()),
    reasoningEfforts: z.union([z.boolean(), z.object({})]),
  })),
});

function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (value !== null && typeof value === "object") {
    const out = Object.create(null);
    for (const [key, item] of Object.entries(value)) if (item !== undefined) out[key] = clone(item);
    return out;
  }
  return value;
}

function descriptor(settings) {
  const item = settings.describe({ redactSecrets: true }).find((entry) => entry.ns === "llm-pi-ai");
  if (item === undefined) throw new Error("llm-pi-ai settings namespace is not mounted");
  return item;
}

function users(item) {
  const value = item?.user;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return Object.create(null);
  const providers = value.providers;
  return providers !== null && typeof providers === "object" && !Array.isArray(providers) ? providers : Object.create(null);
}

function route(value) {
  if (typeof value !== "string" || !ROUTE.test(value)) throw new Error("provider must use lowercase letters, numbers, and hyphens");
  return value;
}

function cleanModel(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("each model must be an object");
  if (typeof raw.id !== "string" || raw.id.trim() === "") throw new Error("model id is required");
  const input = Array.isArray(raw.input) ? raw.input.filter((item) => item === "text" || item === "image") : ["text"];
  const efforts = raw.reasoningEfforts === false ? false : clone(raw.reasoningEfforts ?? {});
  return {
    id: raw.id.trim(),
    name: typeof raw.name === "string" && raw.name.trim() !== "" ? raw.name.trim() : raw.id.trim(),
    contextWindow: Number.isSafeInteger(Number(raw.contextWindow)) && Number(raw.contextWindow) > 0 ? Number(raw.contextWindow) : (() => { throw new Error(`${raw.id} contextWindow must be a positive integer`); })(),
    maxTokens: Number.isSafeInteger(Number(raw.maxTokens)) && Number(raw.maxTokens) > 0 ? Number(raw.maxTokens) : (() => { throw new Error(`${raw.id} maxTokens must be a positive integer`); })(),
    input: input.length > 0 ? [...new Set(input)] : ["text"],
    reasoningEfforts: efforts,
  };
}

function cleanProfile(raw, previous) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("profile must be an object");
  const before = previous !== null && typeof previous === "object" && !Array.isArray(previous) ? previous : {};
  const api = typeof raw.api === "string" ? raw.api.trim() : "";
  if (!APIS.includes(api)) throw new Error(`api must be one of: ${APIS.join(", ")}`);
  const baseURL = typeof raw.baseURL === "string" ? raw.baseURL.trim() : "";
  if (baseURL === "") throw new Error("baseURL is required");
  if (!Array.isArray(raw.models) || raw.models.length === 0) throw new Error("at least one model is required");
  const models = raw.models.map(cleanModel);
  const ids = new Set();
  for (const model of models) {
    if (ids.has(model.id)) throw new Error(`model ${model.id} is listed more than once`);
    ids.add(model.id);
  }
  const next = clone(before);
  next.api = api;
  next.baseURL = baseURL;
  next.models = models;
  if (typeof raw.displayName === "string" && raw.displayName.trim() !== "") next.displayName = raw.displayName.trim();
  else delete next.displayName;
  return next;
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

function view(provider, raw, active, declared, configured) {
  const profile = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    provider,
    displayName: typeof profile.displayName === "string" && profile.displayName !== "" ? profile.displayName : provider,
    baseURL: typeof profile.baseURL === "string" ? profile.baseURL : "",
    api: typeof profile.api === "string" ? profile.api : "",
    models: Array.isArray(profile.models) ? profile.models.map(modelView).filter(Boolean) : [],
    active: active === true,
    editable: true,
    declared: declared === true,
    credentialConfigured: configured === true,
  };
}

async function hasCredential(credentials, profile) {
  const ref = typeof profile?.apiKeyEnv === "string" && profile.apiKeyEnv !== "" ? profile.apiKeyEnv : undefined;
  if (credentials === undefined || ref === undefined) return false;
  try { return (await credentials.describe(ref)).configured === true; } catch { return false; }
}

async function listProfiles(settings, llm, credentials) {
  const ns = descriptor(settings);
  const active = new Set(llm.listProviders().map((item) => item.id));
  const result = [];
  const seen = new Set();
  for (const entry of llm.listConfigurableProviders()) {
    const owner = settings.describe({ redactSecrets: true }).find((item) => item.ns === entry.settingsNs);
    if (owner === undefined) continue;
    let raw = owner.value;
    for (const part of entry.settingsPath) raw = raw?.[part];
    if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw) || seen.has(entry.provider)) continue;
    seen.add(entry.provider);
    result.push(view(entry.provider, raw, active.has(entry.provider), entry.settingsNs === "llm-pi-ai", await hasCredential(credentials, raw)));
  }
  for (const [provider, raw] of Object.entries(users(ns))) {
    if (seen.has(provider)) continue;
    result.push(view(provider, raw, active.has(provider), true, await hasCredential(credentials, raw)));
  }
  return { revision: ns.revision, providers: result };
}

async function saveProfile(settings, credentials, args) {
  const ns = descriptor(settings);
  const provider = route(args.provider);
  const current = users(ns)[provider];
  const profile = cleanProfile(args.profile, current);
  const apiKey = typeof args.apiKey === "string" ? args.apiKey.trim() : "";
  if (apiKey !== "") {
    if (credentials === undefined) throw new Error("credentials service is not mounted");
    profile.apiKeyEnv = `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
  }
  const patch = Object.create(null);
  patch.providers = Object.create(null);
  patch.providers[provider] = profile;
  await settings.update("llm-pi-ai", patch, args.revision);
  if (apiKey !== "") await credentials.set(profile.apiKeyEnv, apiKey);
  return { status: "saved", provider };
}

async function removeProfile(settings, credentials, args) {
  const ns = descriptor(settings);
  const provider = route(args.provider);
  const current = users(ns)[provider];
  if (current === undefined) throw new Error(`provider ${provider} has no user profile`);
  const remaining = Object.create(null);
  for (const [key, value] of Object.entries(users(ns))) if (key !== provider) remaining[key] = clone(value);
  const replacement = Object.create(null);
  replacement.providers = remaining;
  await settings.replace("llm-pi-ai", replacement, args.revision);
  const ref = typeof current.apiKeyEnv === "string" ? current.apiKeyEnv : undefined;
  if (credentials !== undefined && ref !== undefined) await credentials.unset(ref);
  return { status: "removed", provider };
}

function render(_args, value) {
  return [{ type: "text", text: `custom_model_profile ${value.status}${value.provider ? `: ${value.provider}` : ""}` }];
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

