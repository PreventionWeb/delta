import { defineConfig } from "vitest/config";
import viteConfig from "./vite.config";
import { mergeConfig } from "vite";

export default mergeConfig(
	viteConfig,
	defineConfig({
		test: {
			globalSetup: "./tests/integration-realdb/globalSetup.ts",
			setupFiles: "./tests/integration-realdb/setup.ts",
			// One shared database: serial files avoid cross-file email collisions and deadlocks.
			fileParallelism: false,
			environment: "node",
			globals: true,

			include: ["tests/integration-realdb/**/*.test.{ts,tsx}"],

			exclude: [
				"tests/e2e/**",
				"tests/unit/**",
				"tests/integration/**",
				"**/*.spec.{ts,tsx}",
				"**/node_modules/**",
				"**/build/**",
				"**/dist/**",
			],

			testTimeout: 60000,
			hookTimeout: 60000,
		},
	}),
);
