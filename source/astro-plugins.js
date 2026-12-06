import { URL } from "node:url";
import { precompile } from "@ark/aot/unplugin";
import sitemap from "@astrojs/sitemap";

// Use the Rolldown adapter because the Vite adapter changes SSR dependency bundling globally.
export const clientPrecompilePlugins = [precompile.rolldown({ prune: false })].flat().map((plugin) => {
	return {
		...plugin,
		apply: "build",
		applyToEnvironment(environment) {
			return environment.name === "client";
		}
	};
});

function shouldIncludePageInSitemap(absolutePageUrl) {
	const parsedPageUrl = new URL(absolutePageUrl);
	const pagePathname = parsedPageUrl.pathname;

	return pagePathname !== "/blog/search";
}

export function createBlogSitemap() {
	return sitemap({ filter: shouldIncludePageInSitemap });
}
