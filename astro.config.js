import process from "node:process";
import { defineConfig } from "astro/config";
import { rehypeHeadingIds, unified } from "@astrojs/markdown-remark";
import node from "@astrojs/node";
import preact from "@astrojs/preact";
import { Maybe } from "true-myth/maybe";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import { clientPrecompilePlugins, createBlogSitemap } from "./source/astro-plugins.js";
import { buildHeadingAnchorLinkContent } from "./source/blog/heading-anchor-link-content.js";
import { createDevelopmentServerProxy } from "./source/development-proxy.js";

const developmentServerProxy = createDevelopmentServerProxy({
	deterministicServerUrl: Maybe.of(process.env.DETERMINISTIC_SERVER_URL)
});

export default defineConfig({
	srcDir: "source",
	output: "static",
	outDir: "./target",
	trailingSlash: "never",
	adapter: node({
		mode: "standalone"
	}),
	security: {
		checkOrigin: true,
		allowedDomains: [
			{
				hostname: "www.echooff.dev",
				protocol: "https"
			}
		]
	},
	integrations: [
		preact(),
		createBlogSitemap()
	],
	vite: {
		server: {
			proxy: developmentServerProxy.unwrapOr(undefined),
			watch: {
				ignored: ["**/target/**"]
			}
		},
		plugins: clientPrecompilePlugins,
		dev: {
			sourcemap: {
				css: true
			}
		},
		build: {
			manifest: true
		},
		esbuild: {
			legalComments: "none"
		}
	},
	markdown: {
		processor: unified({
			rehypePlugins: [
				rehypeHeadingIds,
				[
					rehypeAutolinkHeadings,
					{
						behavior: "append",
						content: buildHeadingAnchorLinkContent,
						properties: {
							ariaLabel: "Copy link to this section",
							className: ["blog-heading-anchor-link"],
							dataPagefindIgnore: "all",
							title: "Copy link to this section"
						}
					}
				]
			]
		}),
		shikiConfig: {
			theme: "dracula"
		}
	},
	server: {
		port: 4321
	},
	site: "https://www.echooff.dev"
});
