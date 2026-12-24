import type { BaseMessage } from "../messages/index.js";
import { BaseTransformOutputParser } from "./transform.js";

/**
 * OutputParser that parses LLMResult into the top likely string and
 * encodes it into bytes.
 */
export class BytesOutputParser extends BaseTransformOutputParser<Uint8Array> {
  static lc_name() {
    return "BytesOutputParser";
  }

  lc_namespace = ["langchain_core", "output_parsers", "bytes"];

  lc_serializable = true;

  protected textEncoder: InstanceType<typeof TextEncoder> = new TextEncoder();

  /**
   * Encode the message text, including content-block arrays.
   * The default parser conversion JSON-stringifies block arrays, which
   * would stream the serialized blocks instead of the model text.
   */
  protected override _baseMessageToString(message: BaseMessage): string {
    return message.text;
  }

  parse(text: string): Promise<Uint8Array> {
    return Promise.resolve(this.textEncoder.encode(text));
  }

  getFormatInstructions(): string {
    return "";
  }
}
