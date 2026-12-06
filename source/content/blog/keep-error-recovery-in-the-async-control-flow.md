---
title: "Keep error recovery in the async control flow"
description: "Mixing await with detached promise chains in catch blocks can break execution order, error propagation and resource cleanup."
publishedAt: "2026-12-06T12:54:00+01:00"
topic: "TypeScript"
---

When I write an asynchronous function using `await`, I keep using `await` for asynchronous work in its `catch` and `finally` blocks. Switching to `.then()` in the error path makes it surprisingly easy to change the behavior of the function without changing its return type.

Consider an operation that initializes a product catalog. If the remote source is unavailable, the application can use a previously cached catalog instead. Other errors should propagate to the caller.

```ts
async function initializeCatalog(operations: CatalogOperations): Promise<void> {
  let catalog: Catalog;

  try {
    catalog = await operations.downloadCatalog();
  } catch (error: unknown) {
    if (!isSourceUnavailable(error)) {
      throw error;
    }

    operations.readCachedCatalog().then((cachedCatalog): Promise<void> => {
      return operations.replaceCatalog(cachedCatalog);
    });

    return;
  }

  await operations.replaceCatalog(catalog);
}
```

The normal path waits until the catalog has been replaced. The recovery path starts reading the cached catalog and returns immediately, without waiting for the replacement.

The function has the return type `Promise<void>` regardless of which path it takes, but the two paths provide different guarantees to the caller.

## Awaiting the function is no longer sufficient

A caller should be able to initialize the catalog and then build a search index from it:

```ts
await initializeCatalog(operations);
await buildSearchIndex();
```

If downloading the catalog succeeds, this works as expected. If the application falls back to the cached catalog, building the search index can begin before the replacement has finished.

The index might be built from an outdated catalog or fail because no catalog is available yet. The outcome depends on the relative timing of the two operations. JavaScript does not need multiple threads for this kind of race condition to occur.

The caller has done nothing wrong. It awaits the operation before starting the next one. It should not need to know that the implementation behaves differently when an error occurs.

There is no reason to introduce this concurrency in the first place. The error path can use the same control flow as the normal path:

```ts
async function initializeCatalog(operations: CatalogOperations): Promise<void> {
  let catalog: Catalog;

  try {
    catalog = await operations.downloadCatalog();
  } catch (error: unknown) {
    if (!isSourceUnavailable(error)) {
      throw error;
    }

    catalog = await operations.readCachedCatalog();
  }

  await operations.replaceCatalog(catalog);
}
```

The decision about where the catalog comes from is separate from what happens to it afterward. There is now only one place where the catalog is replaced and the function cannot fulfill its promise until that operation succeeds. A test can await `initializeCatalog()` and inspect the installed catalog without having to wait separately for the recovery path.

## Failures must reach the caller

In the original implementation, reading the cached catalog or replacing the existing catalog can fail after `initializeCatalog()` has already fulfilled its promise. Neither failure reaches the caller through that promise. Without a rejection handler elsewhere the detached promise chain can produce an unhandled rejection.

A `catch` block does not automatically handle asynchronous failures originating from code inside it. It handles failures from the preceding `try` block. If an awaited operation inside `catch` rejects, that rejection propagates out of the block unless another error handler handles it.

The same problem occurs when asynchronous cleanup is followed by a rethrow:

```ts
try {
  await writeReport();
} catch (error: unknown) {
  removePartialReport().then((): never => {
    throw error;
  });
}
```

Assuming this is the end of the enclosing async function, its promise fulfills successfully even though writing the report failed. Throwing inside the callback rejects the promise returned by `.then()`, which the function has discarded.

Await the cleanup before rethrowing instead:

```ts
try {
  await writeReport();
} catch (error: unknown) {
  await removePartialReport();
  throw error;
}
```

The caller now receives the original failure once cleanup succeeds. If cleanup itself fails, its failure propagates instead. Whether both errors need to be preserved is a separate error-handling decision but neither should disappear because a promise was accidentally detached.

## Returning a promise is not always enough

Returning the promise chain from the original catalog example would also make the caller wait for the replacement and receive its failure. There is nothing inherently unsafe about `.then()` when the resulting promise is correctly returned or awaited.

However returning a promise and awaiting it before returning are not interchangeable in every context. Consider a configuration storage session that must remain open until the configuration has been read, including when the application falls back to its stored defaults:

```ts
async function loadConfiguration(
  session: ConfigurationSession
): Promise<Configuration> {
  try {
    return await session.readCurrent();
  } catch (error: unknown) {
    if (!isConfigurationMissing(error)) {
      throw error;
    }

    return session.readDefaults();
  } finally {
    await session.close();
  }
}
```

The caller still waits for the promise returned by `readDefaults()`, but the `finally` block starts closing the session without waiting for that read to finish. Closing the session can interfere with an operation that still needs it.

The recovery path needs to await the result before leaving the `catch` block:

```ts
return await session.readDefaults();
```

The `finally` block then runs after the read has settled, whether it succeeds or fails.

For the same reason the `return await` in the `try` block is necessary here. Without `await` a rejection from `readCurrent()` would not reach the local `catch` block and the session could be closed prematurely.

## Make accidental detachment a lint error

I would not rely on code reviews alone to find these problems. With type-aware linting, [typescript-eslint](https://typescript-eslint.io) provides [`no-floating-promises`](https://typescript-eslint.io/rules/no-floating-promises/) to detect many promise chains whose results are discarded and [`return-await`](https://typescript-eslint.io/rules/return-await/) to enforce awaiting returned promises where error handling or cleanup requires it.

```js
rules: {
  "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: false }],
  "@typescript-eslint/return-await": ["error", "always"],
}
```

I prefer `always` because it establishes a consistent convention instead of requiring developers to distinguish between contexts where `return await` affects behavior and contexts where it does not. Disabling `ignoreVoid` also prevents a bare `void` expression from being used to silence the floating-promise rule.

Linting cannot determine which operations must finish before a workflow continues. That remains an application design decision. If work really can run independently it should have an explicit owner, as described in [Fire and forget still needs an owner](/blog/fire-and-forget-still-needs-an-owner).

When recovery is part of the operation, however, I expect the promise returned by the function to represent its outcome. A caller should be able to await the function and continue without having to know how it handles failure internally.
