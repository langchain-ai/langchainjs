---
"langchain": patch
---

fix(langchain): re-throw a `ParentCommand` from the agent's `ToolNode`

A tool that hands control to the parent graph, for example by running a nested graph that returns `new Command({ graph: Command.PARENT })`, now propagates the `ParentCommand` to LangGraph, as interrupts and drains already did, instead of coming back as an error `ToolMessage` that makes the agent call the model again.
