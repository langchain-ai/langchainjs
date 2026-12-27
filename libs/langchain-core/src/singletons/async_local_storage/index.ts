/* oxlint-disable @typescript-eslint/no-explicit-any */
import { RunTree } from "langsmith";
import {
  AsyncLocalStorageInterface,
  getGlobalAsyncLocalStorageInstance,
  setGlobalAsyncLocalStorageInstance,
  _CONTEXT_VARIABLES_KEY,
} from "./globals.js";
import { CallbackManager } from "../../callbacks/manager.js";
import { LangChainTracer } from "../../tracers/tracer_langchain.js";

export class MockAsyncLocalStorage implements AsyncLocalStorageInterface {
  getStore(): any {
    return undefined;
  }

  run<T>(_store: any, callback: () => T): T {
    return callback();
  }

  enterWith(_store: any) {
    return undefined;
  }
}

const mockAsyncLocalStorage = new MockAsyncLocalStorage();

const LC_CHILD_KEY = Symbol.for("lc:child_config");
const LC_CHILD_RUN_END_PROMISES_KEY = Symbol.for("lc:child_run_end_promises");

class AsyncLocalStorageProvider {
  getInstance(): AsyncLocalStorageInterface {
    return getGlobalAsyncLocalStorageInstance() ?? mockAsyncLocalStorage;
  }

  getRunnableConfig() {
    const storage = this.getInstance();
    // this has the runnable config
    // which means that we should also have an instance of a LangChainTracer
    // with the run map prepopulated
    return storage.getStore()?.extra?.[LC_CHILD_KEY];
  }

  runWithConfig<T>(
    config: any,
    callback: () => T,
    avoidCreatingRootRunTree?: boolean
  ): T {
    const callbackManager = CallbackManager._configureSync(
      config?.callbacks,
      undefined,
      config?.tags,
      undefined,
      config?.metadata
    );
    const storage = this.getInstance();
    const previousValue = storage.getStore();
    const parentRunId = callbackManager?.getParentRunId();

    const langChainTracer = callbackManager?.handlers?.find(
      (handler) => handler?.name === "langchain_tracer"
    ) as LangChainTracer | undefined;

    let runTree: RunTree | Record<PropertyKey, any> | undefined;
    if (langChainTracer && parentRunId) {
      runTree = langChainTracer.getRunTreeWithTracingConfig(parentRunId);
    } else if (!avoidCreatingRootRunTree) {
      runTree = new RunTree({
        name: "<runnable_lambda>",
        tracingEnabled: false,
      });
    }

    const hadPrevChildConfig =
      runTree?.extra != null &&
      Object.prototype.hasOwnProperty.call(runTree.extra, LC_CHILD_KEY);
    const prevChildConfig = hadPrevChildConfig
      ? runTree?.extra?.[LC_CHILD_KEY]
      : undefined;

    if (runTree) {
      runTree.extra = { ...runTree.extra, [LC_CHILD_KEY]: config };
    }

    if (
      previousValue !== undefined &&
      previousValue[_CONTEXT_VARIABLES_KEY] !== undefined
    ) {
      if (runTree === undefined) {
        runTree = {};
      }
      (runTree as any)[_CONTEXT_VARIABLES_KEY] =
        previousValue[_CONTEXT_VARIABLES_KEY];
    }

    let cleanedUp = false;
    const clearStoreEntry = (store: any) => {
      if (!store || typeof store !== "object") {
        return;
      }
      if (store.extra && store.extra[LC_CHILD_KEY] === config) {
        if (store === runTree && hadPrevChildConfig) {
          store.extra[LC_CHILD_KEY] = prevChildConfig;
        } else {
          delete store.extra[LC_CHILD_KEY];
        }
      }
      delete store[LC_CHILD_RUN_END_PROMISES_KEY];
      if (store.tracingEnabled === false && Array.isArray(store.child_runs)) {
        store.child_runs.length = 0;
      }
    };

    const cleanup = (activeStore?: any) => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      clearStoreEntry(runTree);
      if (
        activeStore &&
        activeStore !== runTree &&
        activeStore !== previousValue
      ) {
        clearStoreEntry(activeStore);
      }
    };

    let isAsyncResult = false;
    let activeStoreAtExit: any;
    try {
      return storage.run(runTree, () => {
        const result = callback();
        const maybeThenable = result as unknown as
          | Promise<unknown>
          | undefined
          | null;
        if (
          maybeThenable != null &&
          (typeof maybeThenable === "object" ||
            typeof maybeThenable === "function") &&
          typeof maybeThenable.then === "function"
        ) {
          isAsyncResult = true;
          return maybeThenable.then(
            (value) => {
              cleanup(storage.getStore());
              return value;
            },
            (error) => {
              cleanup(storage.getStore());
              throw error;
            }
          ) as unknown as T;
        }
        activeStoreAtExit = storage.getStore();
        return result;
      });
    } finally {
      if (!isAsyncResult) {
        cleanup(activeStoreAtExit);
      }
    }
  }

  initializeGlobalInstance(instance: AsyncLocalStorageInterface) {
    if (getGlobalAsyncLocalStorageInstance() === undefined) {
      setGlobalAsyncLocalStorageInstance(instance);
    }
  }
}

const AsyncLocalStorageProviderSingleton = new AsyncLocalStorageProvider();

export { AsyncLocalStorageProviderSingleton, type AsyncLocalStorageInterface };
