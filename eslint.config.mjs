// The same rules the Obsidian community directory checks plugins with.
// Run with: npx eslint .
import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
	globalIgnores(['node_modules', 'main.js', 'esbuild.config.mjs']),
	...obsidianmd.configs.recommended,
	{
		languageOptions: {
			parserOptions: {
				projectService: { allowDefaultProject: ['eslint.config.*'] },
			},
		},
	},
]);
