import { DEFAULT_GROQ_ENDPOINT } from "./defaults";

export type ModelProvider = "groq" | "openai-compatible" | "azure-openai";

export type ProviderSettings = {
  endpoint: string;
  apiKey: string;
  apiVersion: string;
  deploymentName: string;
};

export type ProviderSettingsByModel = Record<ModelProvider, ProviderSettings>;

export type ProviderRuntimeDefaults = {
  groq: { endpoint: string };
  openaiCompatible: { endpoint: string; configured: boolean };
  azureOpenAI: {
    endpoint: string;
    deploymentName: string;
    apiVersion: string;
    configured: boolean;
  };
};

export const DEFAULT_PROVIDER_SETTINGS: ProviderSettingsByModel = {
  groq: {
    endpoint: DEFAULT_GROQ_ENDPOINT,
    apiKey: "",
    apiVersion: "",
    deploymentName: "",
  },
  "openai-compatible": {
    endpoint: "https://api.openai.com/v1",
    apiKey: "",
    apiVersion: "",
    deploymentName: "",
  },
  "azure-openai": {
    endpoint: "",
    apiKey: "",
    apiVersion: "2024-10-21",
    deploymentName: "",
  },
};

export function parseAgentModel(raw: string): {
  provider: ModelProvider;
  modelId: string;
} {
  const model = raw.trim();
  const separator = model.indexOf(":");
  if (separator <= 0) return { provider: "openai-compatible", modelId: model };

  const prefix = model.slice(0, separator).toLowerCase();
  const modelId = model.slice(separator + 1).trim();
  if (prefix === "groq") return { provider: "groq", modelId };
  if (prefix === "azure" || prefix === "azure-openai") {
    return { provider: "azure-openai", modelId };
  }
  return { provider: "openai-compatible", modelId };
}

export function formatAgentModel(provider: ModelProvider, modelId: string): string {
  const prefix =
    provider === "groq" ? "groq" : provider === "azure-openai" ? "azure" : "openai";
  return `${prefix}:${modelId}`;
}
