import { LangSmithParams } from "@langchain/core/language_models/chat_models";
import type { ModelProfile } from "@langchain/core/language_models/profile";
import { Serialized } from "@langchain/core/load/serializable";
import {
  ChatOpenAIResponsesCallOptions,
  ChatOpenAIResponses,
  ChatResponsesInvocationParams,
} from "../../chat_models/responses.js";
import { AzureOpenAIChatInput, OpenAICoreRequestOptions } from "../../types.js";
import {
  _constructAzureFields,
  _serializeAzureChat,
  AZURE_ALIASES,
  AZURE_SECRETS,
  AZURE_SERIALIZABLE_KEYS,
  AzureChatOpenAIFields,
  getAzureChatOpenAIParams,
} from "./common.js";
import {
  AzureOpenAI as AzureOpenAIClient,
  OpenAI as OpenAIClient,
} from "openai";
import { getHeadersWithUserAgent } from "../../utils/azure.js";

export class AzureChatOpenAIResponses<
  CallOptions extends ChatOpenAIResponsesCallOptions =
    ChatOpenAIResponsesCallOptions,
>
  extends ChatOpenAIResponses<CallOptions>
  implements Partial<AzureOpenAIChatInput>
{
  azureOpenAIApiVersion?: string;

  azureOpenAIApiKey?: string;

  azureADTokenProvider?: () => Promise<string>;

  azureOpenAIApiInstanceName?: string;

  azureOpenAIApiDeploymentName?: string;

  azureOpenAIBasePath?: string;

  azureOpenAIEndpoint?: string;

  _llmType(): string {
    return "azure_openai";
  }

  override get profile(): ModelProfile {
    const profile = { ...super.profile };
    // The data describes OpenAI's API; `additional_tools` is unverified on
    // Azure's, so make no claim either way.
    delete profile.midConversationTools;
    return profile;
  }

  get lc_aliases(): Record<string, string> {
    return {
      ...super.lc_aliases,
      ...AZURE_ALIASES,
    };
  }

  get lc_secrets(): { [key: string]: string } | undefined {
    return {
      ...super.lc_secrets,
      ...AZURE_SECRETS,
    };
  }

  get lc_serializable_keys(): string[] {
    return [...super.lc_serializable_keys, ...AZURE_SERIALIZABLE_KEYS];
  }

  getLsParams(options: this["ParsedCallOptions"]): LangSmithParams {
    const params = super.getLsParams(options);
    params.ls_provider = "azure";
    return params;
  }

  constructor(
    deploymentName: string,
    fields?: Omit<
      AzureChatOpenAIFields,
      "deploymentName" | "azureOpenAIApiDeploymentName" | "model"
    >
  );
  constructor(fields?: AzureChatOpenAIFields);
  constructor(
    deploymentOrFields?: string | AzureChatOpenAIFields,
    fieldsArg?: Omit<
      AzureChatOpenAIFields,
      "deploymentName" | "azureOpenAIApiDeploymentName" | "model"
    >
  ) {
    const fields = getAzureChatOpenAIParams(deploymentOrFields, fieldsArg);
    super(fields);
    _constructAzureFields.call(this, fields);
    // Azure is not OpenAI's own API, so leave the finish-signal check off.
    this.openAIApiDefault = false;
  }

  override _getClientOptions(
    options: OpenAICoreRequestOptions | undefined
  ): OpenAICoreRequestOptions {
    if (!this.client) {
      let baseURL = this.clientConfig.baseURL;

      if (!baseURL) {
        if (this.azureOpenAIEndpoint) {
          // Strip trailing slash if present, then append /openai/v1
          const cleanEndpoint = this.azureOpenAIEndpoint.replace(/\/+$/, "");
          baseURL = `${cleanEndpoint}/openai/v1`;
        } else if (this.azureOpenAIApiInstanceName) {
          baseURL = `https://${this.azureOpenAIApiInstanceName}.openai.azure.com/openai/v1`;
        } else if (this.azureOpenAIBasePath) {
          // If user passed a full basePath, strip /deployments/... if present
          const cleanBase = this.azureOpenAIBasePath.replace(/\/+$/, "");
          baseURL = cleanBase.includes("/openai/deployments")
            ? `${cleanBase.split("/openai/deployments")[0]}/openai/v1`
            : `${cleanBase}/openai/v1`;
        }
      }

      const {
        apiKey: _apiKey,
        baseURL: _configBaseURL,
        ...clientConfigRest
      } = this.clientConfig;

      this.client = new AzureOpenAIClient({
        ...(clientConfigRest as Record<string, unknown>),
        baseURL,
        apiVersion: this.azureOpenAIApiVersion,
        azureADTokenProvider: this.azureADTokenProvider,
        apiKey:
          this.azureOpenAIApiKey ??
          (typeof this.apiKey === "string" ? this.apiKey : undefined),
        timeout: this.timeout,
        maxRetries: 0,
        defaultHeaders: getHeadersWithUserAgent(
          this.clientConfig.defaultHeaders,
          true,
          "2.0.0"
        ),
      }) as unknown as OpenAIClient;
    }

    const requestOptions = {
      ...this.clientConfig,
      ...options,
    } as OpenAICoreRequestOptions;

    if (this.azureOpenAIApiKey) {
      requestOptions.headers = {
        "api-key": this.azureOpenAIApiKey,
        ...requestOptions.headers,
      };
      requestOptions.query = {
        "api-version": this.azureOpenAIApiVersion,
        ...requestOptions.query,
      };
    }

    return requestOptions;
  }

  override invocationParams(
    options?: this["ParsedCallOptions"]
  ): ChatResponsesInvocationParams {
    const params = super.invocationParams(options);
    if (this.azureOpenAIApiDeploymentName) {
      params.model = this.azureOpenAIApiDeploymentName;
    }
    return params;
  }

  override toJSON(): Serialized {
    return _serializeAzureChat.call(this, super.toJSON());
  }
}
