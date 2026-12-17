import { Document, BaseDocumentTransformer } from "@langchain/core/documents";

export type MarkdownHeader = [separator: string, metadataKey: string];

export interface MarkdownHeaderTextSplitterParams {
  /**
   * Headers to split on, given as `[separator, metadataKey]` pairs, e.g.
   * `[["#", "Header 1"], ["##", "Header 2"]]`.
   */
  headersToSplitOn: MarkdownHeader[];
  /**
   * Return one document per line instead of aggregating consecutive lines that
   * share the same headers.
   */
  returnEachLine?: boolean;
  /**
   * Remove the header lines from the returned document content. Defaults to
   * `true`.
   */
  stripHeaders?: boolean;
  /**
   * Optional map from a custom header pattern to its header level, e.g.
   * `{ "**": 1, "***": 2 }` to treat `**Header**` as a level 1 header.
   */
  customHeaderPatterns?: Record<string, number>;
}

interface LineWithMetadata {
  content: string;
  metadata: Record<string, string>;
}

interface Header {
  level: number;
  name: string;
  data: string;
}

function isPrintable(char: string): boolean {
  // Python's str.isprintable keeps the ASCII space and drops characters in the
  // Unicode "Other" and "Separator" categories.
  return char === " " || !/[\p{C}\p{Z}]/u.test(char);
}

function stripNonPrintable(text: string): string {
  return Array.from(text).filter(isPrintable).join("");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function metadataEqual(
  left: Record<string, string>,
  right: Record<string, string>
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      left[key] === right[key]
  );
}

/**
 * Split Markdown documents on configured headers and attach the header
 * hierarchy to each chunk as metadata, matching the Python
 * `MarkdownHeaderTextSplitter` behavior.
 */
export class MarkdownHeaderTextSplitter extends BaseDocumentTransformer<
  Document[],
  Document[]
> {
  static lc_name() {
    return "MarkdownHeaderTextSplitter";
  }

  lc_namespace = ["langchain", "document_transformers", "text_splitters"];

  returnEachLine: boolean;

  headersToSplitOn: MarkdownHeader[];

  stripHeaders: boolean;

  customHeaderPatterns: Record<string, number>;

  constructor(fields: MarkdownHeaderTextSplitterParams) {
    super();
    this.returnEachLine = fields.returnEachLine ?? false;
    this.headersToSplitOn = [...fields.headersToSplitOn].sort(
      (a, b) => b[0].length - a[0].length
    );
    this.stripHeaders = fields.stripHeaders ?? true;
    this.customHeaderPatterns = fields.customHeaderPatterns ?? {};
  }

  private isCustomHeader(line: string, separator: string): boolean {
    if (!(separator in this.customHeaderPatterns)) return false;
    const escaped = escapeRegExp(separator);
    const pattern = new RegExp(
      `^${escaped}(?!${escaped})(.+?)(?<!${escaped})${escaped}$`
    );
    const match = pattern.exec(line);
    if (!match) return false;
    const content = match[1].trim();
    return (
      content.length > 0 &&
      !Array.from(content.replace(/ /g, "")).every((char) =>
        separator.includes(char)
      )
    );
  }

  aggregateLinesToChunks(lines: LineWithMetadata[]): Document[] {
    const aggregated: LineWithMetadata[] = [];
    for (const line of lines) {
      const last = aggregated[aggregated.length - 1];
      if (last && metadataEqual(last.metadata, line.metadata)) {
        last.content += `  \n${line.content}`;
      } else if (
        last &&
        !metadataEqual(last.metadata, line.metadata) &&
        Object.keys(last.metadata).length < Object.keys(line.metadata).length &&
        (last.content.split("\n").pop() ?? "").startsWith("#") &&
        !this.stripHeaders
      ) {
        last.content += `  \n${line.content}`;
        last.metadata = { ...line.metadata };
      } else {
        aggregated.push({
          content: line.content,
          metadata: { ...line.metadata },
        });
      }
    }
    return aggregated.map(
      (chunk) =>
        new Document({
          pageContent: chunk.content,
          metadata: chunk.metadata,
        })
    );
  }

  async splitText(text: string): Promise<Document[]> {
    const lines = text.split("\n");
    const linesWithMetadata: LineWithMetadata[] = [];
    let currentContent: string[] = [];
    let currentMetadata: Record<string, string> = {};
    const headerStack: Header[] = [];
    const initialMetadata: Record<string, string> = {};
    let inCodeBlock = false;
    let openingFence = "";

    for (const rawLine of lines) {
      const strippedLine = stripNonPrintable(rawLine.trim());

      if (!inCodeBlock) {
        if (
          strippedLine.startsWith("```") &&
          strippedLine.split("```").length === 2
        ) {
          inCodeBlock = true;
          openingFence = "```";
        } else if (strippedLine.startsWith("~~~")) {
          inCodeBlock = true;
          openingFence = "~~~";
        }
      } else if (strippedLine.startsWith(openingFence)) {
        inCodeBlock = false;
        openingFence = "";
      }

      if (inCodeBlock) {
        currentContent.push(strippedLine);
        continue;
      }

      let matchedHeader = false;
      for (const [separator, name] of this.headersToSplitOn) {
        const isStandardHeader =
          strippedLine.startsWith(separator) &&
          (strippedLine.length === separator.length ||
            strippedLine[separator.length] === " ");
        const isCustomHeader = this.isCustomHeader(strippedLine, separator);

        if (isStandardHeader || isCustomHeader) {
          if (name !== null && name !== undefined) {
            const currentHeaderLevel =
              this.customHeaderPatterns[separator] ??
              separator.split("#").length - 1;
            while (
              headerStack.length > 0 &&
              headerStack[headerStack.length - 1].level >= currentHeaderLevel
            ) {
              const popped = headerStack.pop();
              if (popped && popped.name in initialMetadata) {
                delete initialMetadata[popped.name];
              }
            }
            const headerText = isCustomHeader
              ? strippedLine
                  .slice(
                    separator.length,
                    strippedLine.length - separator.length
                  )
                  .trim()
              : strippedLine.slice(separator.length).trim();
            headerStack.push({
              level: currentHeaderLevel,
              name,
              data: headerText,
            });
            initialMetadata[name] = headerText;
          }

          if (currentContent.length > 0) {
            linesWithMetadata.push({
              content: currentContent.join("\n"),
              metadata: { ...currentMetadata },
            });
            currentContent = [];
          }
          if (!this.stripHeaders) {
            currentContent.push(strippedLine);
          }
          matchedHeader = true;
          break;
        }
      }

      if (!matchedHeader) {
        if (strippedLine) {
          currentContent.push(strippedLine);
        } else if (currentContent.length > 0) {
          linesWithMetadata.push({
            content: currentContent.join("\n"),
            metadata: { ...currentMetadata },
          });
          currentContent = [];
        }
      }

      currentMetadata = { ...initialMetadata };
    }

    if (currentContent.length > 0) {
      linesWithMetadata.push({
        content: currentContent.join("\n"),
        metadata: { ...currentMetadata },
      });
    }

    if (!this.returnEachLine) {
      return this.aggregateLinesToChunks(linesWithMetadata);
    }
    return linesWithMetadata.map(
      (chunk) =>
        new Document({
          pageContent: chunk.content,
          metadata: chunk.metadata,
        })
    );
  }

  async transformDocuments(documents: Document[]): Promise<Document[]> {
    const splitDocuments: Document[] = [];
    for (const document of documents) {
      const chunks = await this.splitText(document.pageContent);
      for (const chunk of chunks) {
        splitDocuments.push(
          new Document({
            pageContent: chunk.pageContent,
            metadata: { ...document.metadata, ...chunk.metadata },
          })
        );
      }
    }
    return splitDocuments;
  }
}
