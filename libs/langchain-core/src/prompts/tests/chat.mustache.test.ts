import { test, expect } from "vitest";
import { AIMessage } from "../../messages/ai.js";
import { HumanMessage } from "../../messages/human.js";
import { SystemMessage } from "../../messages/system.js";
import { ChatPromptTemplate, HumanMessagePromptTemplate } from "../chat.js";

test("Test creating a chat prompt template from role string messages", async () => {
  const template = ChatPromptTemplate.fromMessages(
    [
      ["system", "You are a helpful AI bot. Your name is {{name}}."],
      ["human", "Hello, how are you doing?"],
      ["ai", "I'm doing well, thanks!"],
      ["human", "{{userInput}}"],
    ],
    {
      templateFormat: "mustache",
    }
  );

  const messages = await template.formatMessages({
    name: "Bob",
    userInput: "What is your name?",
  });

  expect(messages).toEqual([
    new SystemMessage({
      content: "You are a helpful AI bot. Your name is Bob.",
    }),
    new HumanMessage({
      content: "Hello, how are you doing?",
    }),
    new AIMessage({
      content: "I'm doing well, thanks!",
    }),
    new HumanMessage({
      content: "What is your name?",
    }),
  ]);
});

test("Multiple input variables with repeats.", async () => {
  const template = "This {{bar}} is a {{foo}} test {{foo}}.";
  const prompt = ChatPromptTemplate.fromTemplate(template, {
    templateFormat: "mustache",
  });
  expect(prompt.inputVariables).toEqual(["bar", "foo"]);
  const formattedPrompt = await prompt.formatPromptValue({
    bar: "baz",
    foo: "bar",
  });
  expect(formattedPrompt.toChatMessages()).toEqual([
    new HumanMessage("This baz is a bar test bar."),
  ]);
});

test("Ignores f-string inputs input variables with repeats.", async () => {
  const template = "This {bar} is a {foo} test {foo}.";
  const prompt = ChatPromptTemplate.fromTemplate(template, {
    templateFormat: "mustache",
  });
  expect(prompt.inputVariables).toEqual([]);
  const formattedPrompt = await prompt.formatPromptValue({
    bar: "baz",
    foo: "bar",
  });
  expect(formattedPrompt.toChatMessages()).toEqual([
    new HumanMessage("This {bar} is a {foo} test {foo}."),
  ]);
});

test("Mustache template with image and chat prompts inside one template (fromMessages)", async () => {
  const template = ChatPromptTemplate.fromMessages(
    [
      [
        "human",
        [
          {
            type: "image_url",
            image_url: "{{image_url}}",
          },
          {
            type: "text",
            text: "{{other_var}}",
          },
        ],
      ],
      ["human", "hello {{name}}"],
    ],
    {
      templateFormat: "mustache",
    }
  );

  const messages = await template.formatMessages({
    name: "Bob",
    image_url: "https://foo.com/bar.png",
    other_var: "bar",
  });

  expect(messages).toEqual([
    new HumanMessage({
      content: [
        { type: "image_url", image_url: { url: "https://foo.com/bar.png" } },
        { type: "text", text: "bar" },
      ],
    }),
    new HumanMessage({
      content: "hello Bob",
    }),
  ]);

  expect(template.inputVariables.sort()).toEqual([
    "image_url",
    "name",
    "other_var",
  ]);
});

test("Mustache image template with nested URL and chat prompts HumanMessagePromptTemplate.fromTemplate", async () => {
  const template = HumanMessagePromptTemplate.fromTemplate(
    [
      {
        text: "{{name}}",
      },
      {
        image_url: {
          url: "{{image_url}}",
        },
      },
    ],
    {
      templateFormat: "mustache",
    }
  );

  const messages = await template.formatMessages({
    name: "Bob",
    image_url: "https://foo.com/bar.png",
  });

  expect(messages).toEqual([
    new HumanMessage({
      content: [
        { type: "text", text: "Bob" },
        { type: "image_url", image_url: { url: "https://foo.com/bar.png" } },
      ],
    }),
  ]);

  expect(template.inputVariables.sort()).toEqual(["image_url", "name"]);
});

test("Mustache image template with nested props", async () => {
  const template = ChatPromptTemplate.fromMessages(
    [
      ["human", "{{agent.name}}"],
      ["placeholder", "{{messages}}"],
    ],
    {
      templateFormat: "mustache",
    }
  );

  const messages = await template.formatMessages({
    agent: { name: "testing" },
    messages: [
      {
        role: "assistant",
        content: "hi there!",
      },
    ],
  });

  expect(messages).toEqual([
    new HumanMessage({
      content: "testing",
    }),
    new AIMessage("hi there!"),
  ]);

  expect(template.inputVariables.sort()).toEqual(["agent", "messages"]);
});

test("with ChatPromptTemplate", async () => {
  const samplePrompt = "Hey {{name}}, {{#isTrue}}how are {{myvar}}?{{/isTrue}}";

  const sampleVariables = {
    name: "John",
    isTrue: true,
    myvar: "you", // <-- this is not included in the inputVariables
  };

  const expectedResult = "Hey John, how are you?";
  const prompt = ChatPromptTemplate.fromMessages([["system", samplePrompt]], {
    templateFormat: "mustache",
  });
  expect(prompt.inputVariables).toEqual(["name", "isTrue", "myvar"]);
  expect(await prompt.format(sampleVariables)).toBe(
    `System: ${expectedResult}`
  );
});

test("nested object", async () => {
  const samplePrompt =
    "Here are the {{name}}:\n\n{{#locations}}\n- {{name}}\n{{/locations}}\n{{name}} end";

  const sampleVariables = {
    locations: [
      {
        name: "Tokyo",
      },
      {
        name: "Los Angeles",
      },
      {
        name: "Palo Alto",
      },
    ],
    name: "locations",
  };

  const expectedResult =
    "Here are the locations:\n\n- Tokyo\n- Los Angeles\n- Palo Alto\nlocations end";
  const prompt = ChatPromptTemplate.fromMessages([["system", samplePrompt]], {
    templateFormat: "mustache",
  });
  expect(await prompt.format(sampleVariables)).toBe(
    `System: ${expectedResult}`
  );
});

test("with an inverted section, variables inside it are input variables", async () => {
  const samplePrompt = "{{^isHidden}}Hey {{name}}{{/isHidden}}";

  const prompt = ChatPromptTemplate.fromMessages([["system", samplePrompt]], {
    templateFormat: "mustache",
  });

  expect(prompt.inputVariables).toEqual(["isHidden", "name"]);
  expect(await prompt.format({ isHidden: false, name: "John" })).toBe(
    "System: Hey John"
  );
  expect(await prompt.format({ isHidden: true, name: "John" })).toBe(
    "System: "
  );
});

test("with an inverted section, a message keeps the nested value", async () => {
  const prompt = ChatPromptTemplate.fromMessages(
    [
      HumanMessagePromptTemplate.fromTemplate(
        "{{^isHidden}}Hey {{name}}{{/isHidden}}",
        { templateFormat: "mustache" }
      ),
    ],
    { templateFormat: "mustache" }
  );

  const messages = await prompt.formatMessages({
    isHidden: false,
    name: "John",
  });
  expect(messages[0].content).toBe("Hey John");
});
