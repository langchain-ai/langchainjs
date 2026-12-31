import { expect, test } from "vitest";
import type {
  AgentAction,
  AgentFinish,
  AgentStep,
} from "@langchain/core/agents";
import { RunnableLambda } from "@langchain/core/runnables";
import { DynamicTool } from "@langchain/core/tools";
import { RunnableSingleActionAgent } from "../agent.js";
import { AgentExecutor } from "../executor.js";

const action: AgentAction = { tool: "lookup", toolInput: "query", log: "" };

const createExecutor = (fields: {
  returnDirect: boolean;
  returnIntermediateSteps?: boolean;
}) => {
  const { returnDirect, returnIntermediateSteps } = fields;
  return new AgentExecutor({
    agent: new RunnableSingleActionAgent({
      runnable: RunnableLambda.from(
        async (input: {
          steps?: AgentStep[];
        }): Promise<AgentAction | AgentFinish> =>
          input.steps?.length
            ? { returnValues: { output: "agent answer" }, log: "" }
            : action
      ),
    }),
    tools: [
      new DynamicTool({
        name: "lookup",
        description: "Looks something up",
        returnDirect,
        func: async () => "direct answer",
      }),
    ],
    returnIntermediateSteps,
  });
};

const collect = async (executor: AgentExecutor) => {
  const chunks = [];
  for await (const chunk of await executor.stream({ input: "hi" })) {
    chunks.push(chunk);
  }
  return chunks;
};

const step = { action, observation: "direct answer" };

test("stream yields the final output of a returnDirect tool", async () => {
  const executor = createExecutor({ returnDirect: true });

  expect(await collect(executor)).toEqual([
    { intermediateSteps: [step], output: "direct answer" },
  ]);
  expect(await executor.invoke({ input: "hi" })).toMatchObject({
    output: "direct answer",
  });
});

test("stream yields the final output of a returnDirect tool with returnIntermediateSteps", async () => {
  const executor = createExecutor({
    returnDirect: true,
    returnIntermediateSteps: true,
  });

  expect(await collect(executor)).toEqual([
    { intermediateSteps: [step], output: "direct answer" },
  ]);
});

test("stream yields steps and then the agent answer when the tool is not returnDirect", async () => {
  const executor = createExecutor({ returnDirect: false });

  expect(await collect(executor)).toEqual([
    { intermediateSteps: [step] },
    { output: "agent answer" },
  ]);
});
